import { PaperPages } from "./paper-pages";
import { useState } from "react";
import { LocalImage } from "./local-image";
import themes from "../../../../curriculum/course/style-themes.json";

export type CreationDraft = { theme: string; title: string; notes: string; reflection: string };

export function creationSubmission(draft: CreationDraft) {
  const theme = draft.theme.trim();
  const title = draft.title.trim();
  const reflection = draft.reflection.trim();
  if (!theme) throw new Error("请先选择作品主题。");
  if (!title) throw new Error("请为作品命名。");
  if (!reflection) throw new Error("请写一句作品自评。");
  return { theme, title, reflection };
}

export function restoreDraft(attemptId: string, theme = "", title = "", reflection = ""): CreationDraft {
  try {
    const raw = localStorage.getItem("sketch.do.creation." + attemptId);
    if (raw) {
      const draft = JSON.parse(raw);
      if (draft && [draft.theme, draft.title, draft.notes, draft.reflection].every(value => typeof value === "string")) return draft;
    }
  } catch { /* 未保存草稿时使用最近一次入册的题目与自评。 */ }
  return { theme, title, notes: "", reflection };
}

const references = [
  ["观察", "从静物柜挑一件主角，换个角度看它的轮廓。", "Shift + D 复制 · G 移动 · 中键环绕"],
  ["构图", "主角在哪里？试着让画框的一侧多留一点空白。", "小键盘 0 看取景 · 选主相机后 G、Z、Z 推拉"],
  ["透视", "从正面转到侧面，比较两组边的收拢方向。", "R、Z 绕竖轴旋转 · 小键盘 5 切换正交与透视"],
  ["结构", "把复杂形体拆成大块，从侧面检查接合处。", "Shift + A 添加 · S、Z 调高度 · 小键盘 3 看侧面"],
  ["光影", "光从哪边来？看看投影能否把视线引向主角。", "选主光，G、X 左右移 · G、Z 调高度 · Z 选渲染"],
  ["材质", "比较高光的大小与边缘，区分光滑和粗糙。", "材质属性 → 表(曲)面 → 糙度、金属度"],
  ["空间", "让前景稍微遮住中景，看看远近感怎样变化。", "选主相机 → 相机属性 → 景深 → 聚焦到物体"],
] as const;

export function StudioReference() {
  const [current, setCurrent] = useState(0);
  const [, observation, keys] = references[current]!;
  return <section className="studio-reference" aria-label="知识与指令回顾">
    <nav>{references.map(([name], index) =>
      <button key={name} type="button" aria-pressed={index === current} onClick={() => setCurrent(index)}>{name}</button>)}</nav>
    <div><p>{observation}</p><p>{keys}</p></div>
  </section>;
}

type SheetProps = { draft: CreationDraft; onEdit: (draft: CreationDraft) => void; disabled: boolean };

export function CreationSheet({ draft, onEdit, disabled }: SheetProps) {
  const [page, setPage] = useState(0);
  const [mode, setMode] = useState<"words" | "custom" | "closed">(draft.theme ? "closed" : "words");
  const [custom, setCustom] = useState("");
  const words = themes.themes.slice(page * 5, page * 5 + 5);
  function choose(theme: string) {
    if (!theme.trim()) return;
    onEdit({ ...draft, theme: theme.trim() });
    setMode("closed");
    setCustom("");
  }
  return <aside className="udo-left studio-notebook">
    <h1>创作手记</h1>
    <section aria-label="作品主题">
      <div className="studio-theme">
        <strong>作品主题</strong>
        {draft.theme && <span title={draft.theme}>{draft.theme}</span>}
        {mode === "closed" ? <button type="button" onClick={() => setMode("words")}>更换</button>
          : draft.theme && <button type="button" onClick={() => setMode("closed")}>收起</button>}
      </div>
      {mode === "words" && <>
        <div id="work-theme" tabIndex={-1} className="studio-words" role="group" aria-label="可选主题">
          {words.map(word => <button key={word.id} type="button" title={word.hint} disabled={disabled}
            aria-pressed={draft.theme === word.name} onClick={() => choose(word.name)}>{word.name}</button>)}
        </div>
        <div className="studio-options">
          <button type="button" onClick={() => setPage((page + 1) % Math.ceil(themes.themes.length / 5))}>换一组</button>
          <button type="button" onClick={() => setMode("custom")}>自拟主题</button>
        </div>
      </>}
      {mode === "custom" && <>
        <form onSubmit={event => { event.preventDefault(); choose(custom); }}>
          <input autoFocus id="work-theme" aria-label="自拟主题" placeholder="写下你想表达的感受" maxLength={120} disabled={disabled}
            value={custom} onChange={event => setCustom(event.target.value)} />
          <button type="submit" disabled={disabled || !custom.trim()}>选用</button>
        </form>
        <div className="studio-options"><button type="button" onClick={() => setMode("words")}>← 从主题词中选</button></div>
      </>}
    </section>
    <textarea aria-label="我的构思" placeholder="想让人先看到什么？"
      value={draft.notes} onChange={event => onEdit({ ...draft, notes: event.target.value })} />
    <small>手记仅保存在本机</small>
  </aside>;
}

export function AlbumSpread({ draft, onEdit, disabled, saved, image, onBack, onSave, message }: SheetProps & {
  saved: boolean; image: string | undefined; onBack: () => void; onSave: () => void; message: string;
}) {
  return <section className="studio-album" aria-label="作品入册">
    <figure>
      {image && <LocalImage src={image} alt={saved ? draft.title : "作品预览"} />}
      <figcaption data-long={draft.theme.length > 48}>创作主题　{draft.theme}</figcaption>
      {saved && <span className="print-seal" aria-hidden="true" />}
    </figure>
    <div className="studio-sign">
      {saved ? <>
        <strong role="status">已收入我的画册</strong>
        <h1 data-long={draft.title.length > 28}>《{draft.title}》</h1>
        <PaperPages><p>{draft.reflection}</p></PaperPages>
        <a className="course-primary" href="#/unit/creation/gain">查看本课收获 →</a>
      </> : <>
        <h1>为作品落款</h1>
        <label>作品名<input autoFocus placeholder="给这幅作品起个名字" maxLength={120} disabled={disabled}
          value={draft.title} onChange={e => onEdit({ ...draft, title: e.target.value })}/></label>
        <label>我的自评<textarea placeholder="第一眼看到了什么？它怎样呼应你的主题？" maxLength={600} disabled={disabled}
          value={draft.reflection} onChange={e => onEdit({ ...draft, reflection: e.target.value })}/></label>
        <div role="status">{message}</div>
        <footer><button type="button" className="udo-link" disabled={disabled} onClick={onBack}>← 继续创作</button>
          <button type="button" className="course-primary" disabled={disabled} onClick={onSave}>确认入册</button></footer>
      </>}
    </div>
  </section>;
}
