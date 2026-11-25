import type { Diagnosis } from "../connection-diagnosis";
import type { StageTab } from "./blender-viewport";
import { MAX_CAPTURES } from "./studio-level-helpers";

export function StudioActionSteps({
  levelId,
  attemptReady,
  walkAround,
  guided,
  stageTab,
  pending,
  gate,
  openGate,
  captureCount,
  identifyFeedback,
  onIdentify,
  onCapture,
  onCheckAndCompare,
  onCheck,
  onOpenExercise,
  onShowMine,
}: {
  levelId: string;
  attemptReady: boolean;
  walkAround: boolean;
  guided: boolean;
  stageTab: StageTab;
  pending: "opening" | "capturing" | undefined;
  gate: Diagnosis | undefined;
  openGate: Diagnosis | undefined;
  captureCount: number;
  identifyFeedback: string;
  onIdentify: () => void;
  onCapture: () => void;
  onCheckAndCompare: () => void;
  onCheck: () => void;
  onOpenExercise: (restart?: boolean) => void;
  onShowMine: () => void;
}) {
  return (
    <div className="studio-views">
      {attemptReady ? (
        <>
          {walkAround && (
            <>
              <div className="studio-inline-step">
                <span className="studio-inline-step-no">1</span>
                <p>在右侧点选一件静物（小键盘 1／3／7 换视角），核对你选中了哪件。</p>
                <button
                  type="button"
                  className="course-secondary"
                  disabled={pending !== undefined || gate !== undefined}
                  onClick={onIdentify}
                >
                  认一认
                </button>
              </div>
              {identifyFeedback && (
                <p className="course-note" role="status">
                  {identifyFeedback}
                </p>
              )}
              <div className="studio-inline-step">
                <span className="studio-inline-step-no">2</span>
                <p>
                  绕静物拍三张：已拍下 {captureCount}/3
                  {captureCount === 0 && " · 中键拖动环绕后点「拍一张」"}
                </p>
                <button
                  type="button"
                  className="course-secondary"
                  disabled={
                    pending !== undefined || captureCount >= MAX_CAPTURES || gate !== undefined
                  }
                  onClick={onCapture}
                >
                  {captureCount >= MAX_CAPTURES ? "已拍满" : "拍一张"}
                </button>
              </div>
              <div className="studio-inline-step">
                <span className="studio-inline-step-no">3</span>
                <p>对着右侧三张实机图，点选哪个形体在前、凭什么判断。</p>
                <button
                  type="button"
                  className="course-primary"
                  disabled={pending !== undefined || captureCount === 0 || gate !== undefined}
                  onClick={onCheckAndCompare}
                >
                  检查并对比
                </button>
              </div>
            </>
          )}
          {!walkAround && !guided && (
            <div className="studio-inline-step">
              <p>调好取景后点检查。</p>
              <button
                type="button"
                className="course-primary"
                disabled={pending !== undefined || gate !== undefined}
                onClick={onCheck}
              >
                检查取景
              </button>
            </div>
          )}
          <div className="studio-actions-row">
            <button
              type="button"
              className="course-secondary"
              disabled={pending !== undefined}
              onClick={() => onOpenExercise(true)}
            >
              重新开始这个练习
            </button>
            {guided && (
              <button type="button" className="course-secondary" onClick={onShowMine}>
                看我的实机画面
              </button>
            )}
          </div>
        </>
      ) : (
        <div className="studio-inline-step">
          <p>
            {levelId === "composition-00-place"
              ? "Blender 会在独立窗口打开。"
              : walkAround
                ? "本关三步同页完成：认静物、绕静物拍三张、对着三张图点选判断。"
                : "打开练习后，Blender 会用独立窗口开在桌面上，右边留着示范图和你的实机画面。"}
          </p>
          <button
            type="button"
            className={stageTab === "live" ? "course-secondary" : "course-primary"}
            disabled={pending !== undefined}
            title={openGate?.title}
            onClick={() => onOpenExercise()}
          >
            {pending === "opening"
              ? "正在打开……"
              : gate === undefined
                ? "打开这一练"
                : "启动并连接 Blender"}
          </button>
        </div>
      )}
    </div>
  );
}
