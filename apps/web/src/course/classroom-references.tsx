import assets from "./reference-materials.json";
import "./classroom-references.css";

type ReferenceGroup = {
  title: string;
  ids: ReadonlyArray<keyof typeof assets>;
  prompt?: string;
  expandable?: boolean;
};

const groupsByStep: Partial<Record<string, readonly ReferenceGroup[]>> = {
  "studio:read": [
    {
      title: "在画室里选一个位置",
      prompt: "想象你换到邻座。同一组静物，哪些轮廓会露出来，哪些会被挡住？",
      ids: ["VIEW-01"],
    },
  ],
  "composition:look": [
    { title: "观察留白与视觉落点", ids: ["CMP-01", "CMP-02"] },
    { title: "再看一个靠近画框的构图", ids: ["CMP-03"], expandable: true },
  ],
  "perspective:look": [
    { title: "找画面中的消失方向", ids: ["PER-01", "PER-02"] },
    { title: "斜置方体的三组方向", ids: ["PER-03"], expandable: true },
  ],
  "structure:look": [{ title: "从轴线和基本形看结构", ids: ["STR-01"] }],
  "light:look": [
    { title: "白球和方体的明暗", ids: ["LGT-03", "LGT-04"] },
    { title: "近侧灯下的投影", ids: ["LGT-13"], expandable: true },
    {
      title: "同一组模型的顺光与逆光",
      ids: ["LGT-10", "LGT-11"],
      prompt: "先找最亮的面，再看这个亮面朝向哪里。",
      expandable: true,
    },
    {
      title: "比较窗光与直射日光的边缘",
      ids: ["LGT-08", "LGT-09"],
      prompt: "沿着投影外缘看一圈。哪些地方过渡得更柔和？",
      expandable: true,
    },
  ],
  "space:look": [{ title: "用遮挡与边缘读出前后关系", ids: ["SPC-01", "SPC-02"] }],
  "creation:look": [{ title: "从起稿到成画", ids: ["PRC-01"] }],
};

export type { ReferenceGroup };

export function classroomReferenceGroups(unitId: string, step: "read" | "look") {
  return groupsByStep[`${unitId}:${step}`] ?? [];
}

export function referenceImage(id: keyof typeof assets) {
  return `/blender-lessons/references/${assets[id].image}`;
}

function ReferenceFigures({ group }: { group: ReferenceGroup }) {
  return (
    <div className="classroom-reference-figures">
      {group.ids.map((id, index) => {
        const asset = assets[id];
        const src = `/blender-lessons/references/${asset.image}`;
        const label = group.ids.length === 1 ? group.title : `${group.title} · 图 ${index + 1}`;
        return (
          <figure key={id} data-reference-id={id}>
            <a href={src} target="_blank" rel="noreferrer" aria-label={`打开大图 · ${label}`}>
              <img src={src} alt={label} />
            </a>
          </figure>
        );
      })}
    </div>
  );
}

export function ClassroomReferences({
  groups,
  expanded = false,
}: {
  groups: readonly ReferenceGroup[];
  expanded?: boolean;
}) {
  if (groups.length === 0) return null;
  return (
    <div className="classroom-references">
      {groups.map((group) =>
        group.expandable && !expanded ? (
          <details className="classroom-reference-group" key={group.title}>
            <summary>{group.title}</summary>
            {group.prompt && <p>{group.prompt}</p>}
            <ReferenceFigures group={group} />
          </details>
        ) : (
          <section className="classroom-reference-group" key={group.title}>
            <ReferenceFigures group={group} />
            <header>
              <h1>{group.title}</h1>
              {group.prompt && <p>{group.prompt}</p>}
            </header>
          </section>
        ),
      )}
    </div>
  );
}
