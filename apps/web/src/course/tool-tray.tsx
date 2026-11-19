import { useEffect, useRef, useState } from "react";
import { skills, type Skill } from "./course-data";
import { skillStatus, type LedgerEntry } from "./progress";

/** 工具卡：第一次需要某项能力时弹出，快捷键、菜单路径与 3 秒笔迹动画都来自 skills.json。 */ export function ToolCard({
  skill,
  onClose,
}: {
  skill: Skill;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const panel = dialog.current;
    if (!panel) return;
    // 非模态：工具卡只是浮在纸面上的一张卡片，不能拿遮罩拦住整页点击。
    panel.show();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && panel?.open) {
        event.preventDefault();
        panel.close();
      }
    }
    function onOutsideClick(event: MouseEvent) {
      if (panel?.open && event.target instanceof Node && !panel.contains(event.target))
        panel.close();
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onOutsideClick);
    function onDialogClose() {
      closeRef.current();
    }
    panel.addEventListener("close", onDialogClose, { once: true });
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onOutsideClick);
      panel.removeEventListener("close", onDialogClose);
      if (panel.open) panel.close();
    };
  }, []);

  return (
    <dialog className="tool-card" ref={dialog} aria-labelledby="tool-card-title">
      <div className="tool-card-paper">
        <header>
          <span className="tool-card-kicker">工具卡 · Blender</span>
          <h2 id="tool-card-title">{skill.name}</h2>
          <button type="button" className="game-text-button" onClick={onClose}>
            合上
          </button>
        </header>
        <svg
          className="tool-card-demo"
          data-paused={paused || undefined}
          viewBox="0 0 320 120"
          aria-hidden="true"
        >
          <path className="tool-card-demo-base" d="M28 86 118 62l70 26-92 28z" />
          <path className="tool-card-demo-draw" d="M28 86 118 62l70 26-92 28z" />
          <path
            className="tool-card-demo-draw tool-card-demo-draw-late"
            d="M188 88c22-30 58-30 80 0-22 20-58 20-80 0Z"
          />
        </svg>
        <button type="button" className="tool-card-motion" onClick={() => setPaused((p) => !p)}>
          {paused ? "播放示意动画" : "暂停示意动画"}
        </button>
        <p className="tool-card-note">{skill.card}</p>
        <dl className="tool-card-facts">
          <div>
            <dt>快捷键</dt>
            <dd>{skill.keys}</dd>
          </div>
          <div>
            <dt>菜单路径</dt>
            <dd>{skill.menu}</dd>
          </div>
        </dl>
      </div>
    </dialog>
  );
}

const hintKey = (skillId: string) => `sketch.toolhint.${skillId}`;

function readHintOpen(skillId: string) {
  try {
    return window.localStorage.getItem(hintKey(skillId)) === "1";
  } catch {
    return false;
  }
}

/**
 * 「怎么操作」小卡：贴在需要它的那条指令旁边，展开后才有内容，状态记在本机。
 * 取代原先一进「做」就自动弹、还会跨步骤悬浮的工具卡。
 */
export function ToolHint({ skill }: { skill: Skill }) {
  const [open, setOpen] = useState(() => readHintOpen(skill.id));

  function toggle() {
    const next = !open;
    setOpen(next);
    try {
      window.localStorage.setItem(hintKey(skill.id), next ? "1" : "0");
    } catch {
      // 存不了就只在本次展开，不影响操作。
    }
  }

  return (
    <div className="tool-hint" data-open={open}>
      <button type="button" className="tool-hint-toggle" aria-expanded={open} onClick={toggle}>
        怎么操作：{skill.name}
        <span aria-hidden="true">{open ? "收起" : "展开"}</span>
      </button>
      {open && (
        <div className="tool-hint-body">
          <p>{skill.card}</p>
          <dl>
            <div>
              <dt>快捷键</dt>
              <dd>{skill.keys}</dd>
            </div>
            <div>
              <dt>菜单路径</dt>
              <dd>{skill.menu}</dd>
            </div>
          </dl>
        </div>
      )}
    </div>
  );
}

/** 主页画纸下沿的画具托盘。状态来自连接器账本，不在前端写死掌握情况。 */
export function ToolTray({ ledger }: { ledger: readonly LedgerEntry[] }) {
  const [open, setOpen] = useState<Skill>();
  const known = skills.filter((skill) => skillStatus(ledger, skill.id) !== "unseen");

  return (
    <section className="tool-tray" aria-labelledby="tool-tray-title">
      <header>
        <h2 id="tool-tray-title">工具托盘</h2>
        <p>
          已会用 {known.length} / {skills.length} 项。点开可复习；淡线轮廓是还没用过的画具。
        </p>
      </header>
      <ul className="tool-tray-list">
        {skills.map((skill) => {
          const status = skillStatus(ledger, skill.id);
          const usable = status !== "unseen";
          return (
            <li key={skill.id} data-status={status}>
              <button
                type="button"
                className="tool-tray-item"
                disabled={!usable}
                aria-label={`${skill.name}${usable ? `，${status === "proficient" ? "熟练" : status === "mastered" ? "掌握" : "见过"}` : "，未掌握"}`}
                onClick={() => setOpen(skill)}
              >
                <span className="tool-tray-glyph" aria-hidden="true" />
                <span className="tool-tray-name">{skill.name}</span>
                {status === "proficient" && <span className="tool-tray-mark">熟练</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {open && <ToolCard skill={open} onClose={() => setOpen(undefined)} />}
    </section>
  );
}
