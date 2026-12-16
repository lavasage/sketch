import { useEffect, useState } from "react";
import { courseTitle, units } from "./course-data";
import { CourseTopbarUnit } from "./topbar";
import { Masterpiece } from "./masterpiece";
import { coverOf, creditOf, useCollection } from "./collection";
import { loadProgress } from "./progress";
const seal = new URL("./completion-seal.svg", import.meta.url).href;

export function AlbumTabs({ collection = false }) {
  return (
    <nav className="album-tabs" aria-label="画册分类">
      <a href="#/portfolio" aria-current={!collection ? "page" : undefined}>
        我的作品
      </a>
      <a href="#/portfolio/collection" aria-current={collection ? "page" : undefined}>
        名画收藏
      </a>
    </nav>
  );
}

async function keepsake() {
  const canvas = document.createElement("canvas");
  canvas.width = 3200;
  canvas.height = 2200;
  const ctx = canvas.getContext("2d")!;
  const images = await Promise.all(
    [...units.map(coverOf), seal].map(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      return img;
    }),
  );
  ctx.fillStyle = "#f3eee2";
  ctx.fillRect(0, 0, 3200, 2200);
  ctx.fillStyle = "#312920";
  ctx.font = 'bold 92px "SimSun", serif';
  ctx.fillText(courseTitle + "　·　名画鉴赏纪念藏页", 140, 190);
  ctx.drawImage(images[units.length]!, 2870, 80, 145, 145);
  ctx.fillRect(140, 262, 2920, 3);
  units.forEach((unit, i) => {
    const img = images[i]!;
    const x = 140 + (i % 4) * 742,
      y = 350 + Math.floor(i / 4) * 890;
    const ratio = Math.min(690 / img.width, 640 / img.height);
    const w = img.width * ratio,
      h = img.height * ratio;
    ctx.fillStyle = "#fffdf8";
    ctx.fillRect(x, y, 690, 640);
    ctx.drawImage(img, x + (690 - w) / 2, y + (640 - h) / 2, w, h);
    ctx.fillStyle = "#34291e";
    ctx.font = 'bold 44px "SimSun", serif';
    ctx.fillText("0" + (i + 1) + "　" + unit.title, x, y + 713);
    ctx.font = '36px "SimSun", serif';
    ctx.fillText(creditOf(unit), x, y + 773, 690);
  });
  ctx.font = '28px "SimSun", serif';
  ctx.fillText("克利夫兰艺术博物馆　·　大都会艺术博物馆　　 Open Access / CC0", 140, 2140);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
  if (!blob) throw Error();
  const a = document.createElement("a");
  a.download = "3D光影画室-名画鉴赏纪念藏页.png";
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

export function CollectionPage() {
  const owned = useCollection();
  const [completed, setCompleted] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    document.title = "名画收藏 · " + courseTitle;
    if (owned.size === units.length) return;
    let active = true;
    void loadProgress().then((progress) => {
      if (active) setCompleted(progress.completedUnits);
    });
    return () => {
      active = false;
    };
  }, [owned.size]);
  return (
    <main className="blender-course album">
      <CourseTopbarUnit />
      <div className="album-spread">
        <header className="album-header">
          <div className="album-header-title">
            <h1>我的画册</h1>
            <AlbumTabs collection />
          </div>
          <div className="album-header-actions">
            <span>
              已收藏 {owned.size} / {units.length}
            </span>
            {owned.size === units.length && (
              <button
                type="button"
                className="course-primary"
                disabled={saving}
                onClick={() => {
                  setSaving(true);
                  void keepsake()
                    .catch(() => setFailed(true))
                    .finally(() => setSaving(false));
                }}
              >
                {saving ? "正在制作…" : failed ? "重试保存纪念藏页" : "保存纪念藏页"}
              </button>
            )}
          </div>
        </header>
        <div className="collection-grid">
          {units.map((unit) =>
            owned.has(unit.id) ? (
              <Masterpiece key={unit.id} album unit={unit} />
            ) : (
              <a key={unit.id} href={"#/unit/" + unit.id + "/gain"} className="empty-print">
                <i>0{unit.index + 1}</i>
                <strong>{unit.title}</strong>
                {completed.includes(unit.id) && <span>待收藏 →</span>}
              </a>
            ),
          )}
        </div>
      </div>
    </main>
  );
}
