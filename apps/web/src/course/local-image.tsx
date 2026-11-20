import { useEffect, useRef, useState } from "react";
import { fetchLocalBlob } from "../blender-classroom-live";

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
  ...rest
}: {
  src: string;
  alt: string;
  /** 重建会话后仍取不到图时回调，页面据此显示「画面缺失」。 */
  onFailed?: () => void;
  className?: string;
  width?: number;
  height?: number;
  loading?: "lazy" | "eager";
}) {
  const [url, setUrl] = useState<string>();
  const notify = useRef(onFailed);
  notify.current = onFailed;

  useEffect(() => {
    let active = true;
    let objectUrl: string | undefined;
    setUrl(undefined);
    void fetchLocalBlob(src)
      .then((blob) => {
        objectUrl = URL.createObjectURL(blob);
        if (active) setUrl(objectUrl);
        else URL.revokeObjectURL(objectUrl);
      })
      .catch(() => {
        if (active) notify.current?.();
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src]);

  if (!url) return null;
  return <img src={url} alt={alt} {...rest} />;
}
