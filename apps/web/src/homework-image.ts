/**
 * P0-51 作业图三态。连接器先回分数，图异步渲染：
 * - `ready`：正式渲染图；
 * - `preview`：20 秒内没渲完或渲染失败，退回视口图，成绩照存；
 * - `rendering`：还在渲，画面稍后自动出现，页面先占位并轮询；
 * - `missing`：预览与渲染都没留下（旧作业被清理，或两条路都失败），成绩仍有效。
 *
 * 旧连接器只给 `ready` / `missing`，更早的作业条目可能没有 `imageState`：
 * 有图就当可用，不因缺字段把旧作业说成「画面缺失」。
 * 只依赖普通对象，便于单测。
 */

export type HomeworkImageState = "ready" | "preview" | "rendering" | "missing";

/** 渲染通常 5 秒内出图，连接器最多等 20 秒；页面按 2 秒一次、25 秒封顶轮询。 */
export const RENDER_POLL_MS = 2_000;
export const RENDER_POLL_LIMIT_MS = 25_000;

type ImageEntry = {
  imageState?: string | null;
  image?: { url?: string | null } | null;
};

function isState(value: unknown): value is HomeworkImageState {
  return value === "ready" || value === "preview" || value === "rendering" || value === "missing";
}

/** 统一成四态；缺字段或连接器给了没见过的值时，按「有图就可用」降级。 */
export function imageStateOf(entry: ImageEntry | null | undefined): HomeworkImageState {
  if (isState(entry?.imageState)) return entry.imageState;
  return typeof entry?.image?.url === "string" && entry.image.url ? "ready" : "missing";
}

/** 能直接显示的图：正式图与预览图都算；渲染中与缺失没有地址。 */
export function imageUrlOf(entry: ImageEntry | null | undefined): string | undefined {
  const state = imageStateOf(entry);
  if (state !== "ready" && state !== "preview") return undefined;
  return typeof entry?.image?.url === "string" && entry.image.url ? entry.image.url : undefined;
}

/** 图位上的短标签；正式图不额外标，避免每张图都挂一个「正式图」。 */
export function imageLabel(state: HomeworkImageState): string | null {
  if (state === "preview") return "预览图";
  if (state === "rendering") return "正在渲染";
  if (state === "missing") return "画面缺失";
  return null;
}

/** 图位下的那句说明：说清成绩还在、下一步会怎样。 */
export function imageDetail(state: HomeworkImageState): string {
  if (state === "preview") return "正式渲染未完成，先用这一张；成绩照存。";
  if (state === "rendering") return "分数已出，画面稍后自动出现。";
  if (state === "missing") return "画面没留下，成绩仍然有效。";
  return "";
}

/** 还有图在渲：调用方据此启动轮询。 */
export function anyRendering(entries: readonly ImageEntry[] | null | undefined): boolean {
  return Boolean(entries?.some((entry) => imageStateOf(entry) === "rendering"));
}

/** 保存作业后的回执说明；渲染中与预览各说各的，不把「稍后出现」说成「已可查看」。 */
export function savedNote(state: HomeworkImageState): string {
  if (state === "rendering") return "本次成绩已存为作业，画面正在渲染，稍后自动出现。";
  if (state === "preview") return "本次成绩已存为作业；正式渲染未完成，先显示视口预览图。";
  if (state === "missing") return "本次成绩已存为作业；画面没取到，成绩仍然有效。";
  return "本次成绩已存为作业，可在下面「我的作业」查看。";
}

/**
 * 0.2.28 起，检查回图与作业归档都会带 `frameUrl`——它永远指向按下检查那一刻的
 * 实机视窗原图；正式渲染图只顶替 `image.url`，顶不掉原图。`available === false`
 * 表示这次没取到图（后台无头、窗口不在前台），要明说原因并让人重拍，不拿空图糊过去。
 */
export type OriginalShot = { url?: string; state: HomeworkImageState; reason?: string };

type ShotEntry = ImageEntry & {
  frameUrl?: string | null;
  available?: boolean;
  source?: string | null;
  status?: string | null;
};

/** 学生自己的画面：原图优先，没有原图才退回渲染图／预览图。 */
export function originalShotOf(entry: ShotEntry | null | undefined): OriginalShot {
  if (!entry) return { state: "missing", reason: "这次没有留下画面。" };
  if (entry.available === false) {
    return {
      state: "missing",
      reason: "这次没取到实机画面：截图没成功，或 Blender 窗口当时不在前台。",
    };
  }
  if (typeof entry.frameUrl === "string" && entry.frameUrl) {
    return { state: "ready", url: entry.frameUrl };
  }
  const url = imageUrlOf(entry);
  if (url) return { state: imageStateOf(entry), url };
  return { state: imageStateOf(entry), reason: imageDetail(imageStateOf(entry)) };
}

/** 截图来源的一句说明；只在能确认来源时说，不猜。 */
export function shotSourceLabel(source: string | null | undefined): string {
  if (source === "viewport_area") return "实机 3D 视窗原图";
  if (source === "viewport_window_crop") return "实机窗口截图裁切";
  return "";
}
