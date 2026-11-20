import { useEffect, useRef, useState } from "react";
import { ensureSession } from "../blender-classroom-live";

/**
 * 本机连接器里的图（检查图、作业图）。
 *
 * 刷新页面后 cookie 常已失效：列表接口 200，图片却 401，页面就误报「画面缺失」。
 * 这里先正常渲染原图，出错时重建一次会话、带一次重试参数再取；
 * 第二次仍失败才回落到页面的「画面缺失」，会话失效不让学生看到报错。
 */
export function LocalImage({
  src,
  alt,
  onFailed,
  ...rest
}: {
  src: string;
  alt: string;
  /** 真的取不到图（重建会话后仍失败）时回调，页面据此显示「画面缺失」。 */
  onFailed?: () => void;
  className?: string;
  width?: number;
  height?: number;
  loading?: "lazy" | "eager";
}) {
  const [attempt, setAttempt] = useState(0);
  const failed = useRef(false);
  const notify = useRef(onFailed);
  notify.current = onFailed;

  useEffect(() => {
    setAttempt(0);
    failed.current = false;
  }, [src]);

  const url = attempt === 0 ? src : `${src}${src.includes("?") ? "&" : "?"}renew=${attempt}`;

  return (
    <img
      src={url}
      alt={alt}
      onError={() => {
        if (failed.current) return;
        if (attempt === 0) {
          // 多半是会话失效：重建会话后用新地址重取一次。
          void ensureSession().then(() => setAttempt((value) => value + 1));
          return;
        }
        failed.current = true;
        notify.current?.();
      }}
      {...rest}
    />
  );
}
