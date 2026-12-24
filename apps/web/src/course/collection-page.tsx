import { useEffect, useState } from "react";
import { courseTitle, units } from "./course-data";
import { CourseTopbarUnit } from "./topbar";
import { Masterpiece } from "./masterpiece";
import { coverOf, creditOf, useCollection } from "./collection";
import { loadProgress } from "./progress";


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
    units.map(coverOf).map(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      return img;
    }),
  );
  const font = '"SimSun", "Songti SC", serif';
  const ink = "#30281f";
  const vermilion = "#a33926";
  ctx.fillStyle = "#f3eee3";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = ink;
  ctx.font = "bold 86px " + font;
  ctx.fillText("名画鉴赏纪念藏页", 132, 173);
  ctx.font = "44px " + font;
  ctx.fillStyle = "#715c47";
  ctx.fillText(courseTitle, 885, 170);
  ctx.fillStyle = "#968269";
  ctx.fillRect(136, 239, 2928, 3);
  ctx.fillRect(136, 2064, 2928, 2);
  // Draw the seal at export resolution so the fine edges stay sharp.
  ctx.save();
  ctx.translate(2990, 128);
  ctx.rotate(-0.055);
  ctx.strokeStyle = ctx.fillStyle = vermilion;
  ctx.lineWidth = 8;
  ctx.strokeRect(-67, -67, 134, 134);
  ctx.fillRect(-56, -56, 112, 112);
  ctx.strokeStyle = "#fff8e9";
  ctx.lineJoin = "round";
  ctx.stroke(new Path2D("M-44 35 L-16 -23 L10 20 L26 -8 L45 35 Z"));
  ctx.beginPath();
  ctx.arc(22, -31, 10, 0, Math.PI * 2);
  ctx.fillStyle = "#fff8e9";
  ctx.fill();
  ctx.restore();
  units.forEach((unit, i) => {
    const img = images[i]!;
    const x = 136 + (i % 4) * 744;
    const y = 306 + Math.floor(i / 4) * 890;
    ctx.save();
    ctx.shadowColor = "rgba(64,43,21,.18)";
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 9;
    ctx.fillStyle = "#fffdf7";
    ctx.fillRect(x, y, 696, 804);
    ctx.restore();
    ctx.fillStyle = "#ece6d9";
    ctx.fillRect(x + 30, y + 30, 636, 590);
    const scale = Math.min(636 / img.width, 590 / img.height);
    const w = img.width * scale, h = img.height * scale;
    ctx.drawImage(img, x + (696 - w) / 2, y + 30 + (590 - h) / 2, w, h);
    ctx.strokeStyle = "#d7ccba";
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 30, y + 30, 636, 590);
    ctx.fillStyle = vermilion;
    ctx.font = "italic 40px Georgia, serif";
    ctx.fillText(String(i + 1).padStart(2, "0"), x + 32, y + 695);
    ctx.fillStyle = ink;
    ctx.font = "bold 46px " + font;
    ctx.fillText(unit.title, x + 108, y + 695);
    ctx.fillStyle = "#635441";
    ctx.font = "36px " + font;
    ctx.fillText(creditOf(unit), x + 32, y + 758, 632);
  });
  ctx.font = "32px " + font;
  ctx.fillText("克利夫兰艺术博物馆　·　大都会艺术博物馆", 136, 2144);
  ctx.textAlign = "right";
  ctx.font = "30px Georgia, serif";
  ctx.fillText("Open Access  /  CC0", 3064, 2144);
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
                className="save-keepsake"
                disabled={saving}
                onClick={() => {
                  setSaving(true);
                  void keepsake()
                    .catch(() => setFailed(true))
                    .finally(() => setSaving(false));
                }}
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                  <path d="M12 2v13m-5-5 5 5 5-5M3 15v6h18v-6" />
                </svg>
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
                {completed.includes(unit.id) && <span>待收藏</span>}
              </a>
            ),
          )}
        </div>
      </div>
    </main>
  );
}
