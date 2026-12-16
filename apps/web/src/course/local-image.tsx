import { useEffect, useRef, useState } from "react";
import { fetchLocalBlob } from "../blender-classroom-live";

// Simultaneously mounted cover, main frame and zoom can share a read. Never cache
// a resolved image across a later refresh, project change or progress reset.
const pendingImages = new Map<string, Promise<Blob>>();
function readImage(src: string) {
  const pending = pendingImages.get(src);
  if (pending) return pending;
  const request = fetchLocalBlob(src).finally(() => pendingImages.delete(src));
  pendingImages.set(src, request);
  return request;
}

/**
 * 本机连接器里的图（检查图、作业图）。
 *
 * 列表接口走 fetch，会在 401 后重建会话；<img> 不会。刷新后图片因此 401，
 * 页面把还在的文件说成「画面缺失」。这里用同一次会话把图取成 blob 再显示。
 */
export function LocalImage({
  src,
  alt,
  onFailed,
  onLoaded,
  ...rest
}: {
  src: string;
  alt: string;
  /** 重建会话后仍取不到图时回调，页面据此显示「画面缺失」。 */
  onFailed?: () => void;
  onLoaded?: (image: HTMLImageElement) => void;
  className?: string;
  width?: number;
  height?: number;
  loading?: "lazy" | "eager";
}) {
  const [resource, setResource] = useState<{ src: string; url: string }>();
  const notify = useRef(onFailed);
  notify.current = onFailed;

  useEffect(() => {
    let active = true;
    let objectUrl: string | undefined;
    let timer: number | undefined;
    let tries = 0;
    const load = () => {
      void readImage(src)
        .then((blob) => {
          objectUrl = URL.createObjectURL(blob);
          if (active) setResource({ src, url: objectUrl });
          else URL.revokeObjectURL(objectUrl);
        })
        .catch(() => {
          if (!active) return;
          tries += 1;
          // 拍下后 PNG 可能还没写完。失败后退避再取，避免停在空图。
          if (tries <= 4) timer = window.setTimeout(load, 700 * tries);
          else notify.current?.();
        });
    };
    load();
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src]);

  if (resource?.src !== src) return null;
  return (
    <img
      src={resource.url}
      alt={alt}
      onLoad={(event) => onLoaded?.(event.currentTarget)}
      onError={() => notify.current?.()}
      {...rest}
    />
  );
}
