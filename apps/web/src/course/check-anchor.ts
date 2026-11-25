/**
 * 本次检查的同次锚点：把一次检查的 attemptId 与检查指令 commandId 记下来，
 * 供「比」页按 commandId 定位与这次评分同源的画面。
 *
 * 只存内存、不落浏览器存储：切单元步骤会重挂载页面，模块级变量仍在；
 * 刷新页面即清空，此时「比」页退回到按最新一张显示，不冒充同次结果。
 */

export type CheckAnchor = {
  attemptId: string;
  commandId: string;
  lessonId?: string;
  passed: boolean;
};

let current: CheckAnchor | undefined;

export function setCheckAnchor(anchor: CheckAnchor): void {
  current = anchor;
}

export function getCheckAnchor(): CheckAnchor | undefined {
  return current;
}

export function clearCheckAnchor(): void {
  current = undefined;
}
