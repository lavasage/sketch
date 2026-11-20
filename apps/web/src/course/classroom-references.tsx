import assets from "./reference-materials.json";
import "./classroom-references.css";

type ReferenceGroup = {
  title: string;
  ids: ReadonlyArray<keyof typeof assets>;
  note?: string;
  expandable?: boolean;
};

const groupsByStep: Partial<Record<string, readonly ReferenceGroup[]>> = {
  "studio:read": [{ title: "在画室里选一个位置", ids: ["VIEW-01"] }],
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
      note: "历史教材标注为顺光窗光和逆光窗光。机位与曝光未记录。",
      expandable: true,
    },
    {
      title: "比较窗光与直射日光的边缘",
      ids: ["LGT-08", "LGT-09"],
      note: "两张图的来光方向相近。光源和环境反射都有变化。",
      expandable: true,
    },
  ],
  "space:look": [{ title: "用遮挡与边缘读出前后关系", ids: ["SPC-01", "SPC-02"] }],
  "creation:look": [{ title: "从起稿到成画", ids: ["PRC-01"] }],
};

export type { ReferenceGroup };

export function referenceImage(id: keyof typeof assets) {
  return `/blender-lessons/references/${assets[id].image}`;
}

export function referenceCaption(id: keyof typeof assets) {
  const asset = assets[id];
  return `${asset.title} · ${asset.creator} · ${asset.license}`;
}

export function classroomReferenceGroups(unitId: string, step: "read" | "look") {
  return groupsByStep[`${unitId}:${step}`] ?? [];
}

function ReferenceFigures({ group }: { group: ReferenceGroup }) {
  return (
    <>
      {group.note && <p className="course-note">{group.note}</p>}
      <div className="classroom-reference-figures">
        {group.ids.map((id) => {
          const asset = assets[id];
          const src = `/blender-lessons/references/${asset.image}`;
          return (
            <figure key={id} data-reference-id={id}>
              <a
                href={src}
                target="_blank"
                rel="noreferrer"
                aria-label={`打开大图 · ${asset.title}`}
              >
                <img src={src} alt={asset.title} loading="lazy" />
              </a>
              <figcaption>
                <p className="classroom-reference-observation">{asset.observation}</p>
                <p className="course-note">
                  {asset.title} · {asset.creator} · {asset.workDate}
                </p>
                <details>
                  <summary>来源与授权</summary>
                  <p>
                    <a href={asset.sourceUrl} target="_blank" rel="noreferrer">
                      {asset.source}
                    </a>
                  </p>
                  <p>
                    <a href={asset.licenseUrl} target="_blank" rel="noreferrer">
                      {asset.license}
                    </a>
                  </p>
                  <p>采集于 {asset.collectedOn}</p>
                </details>
              </figcaption>
            </figure>
          );
        })}
      </div>
    </>
  );
}

export function ClassroomReferences({ groups }: { groups: readonly ReferenceGroup[] }) {
  if (groups.length === 0) return null;
  return (
    <div className="classroom-references">
      {groups.map((group) =>
        group.expandable ? (
          <details className="classroom-reference-group" key={group.title}>
            <summary>{group.title}</summary>
            <ReferenceFigures group={group} />
          </details>
        ) : (
          <section className="classroom-reference-group" key={group.title}>
            <h3>{group.title}</h3>
            <ReferenceFigures group={group} />
          </section>
        ),
      )}
    </div>
  );
}
