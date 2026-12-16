import {
  azimuthElevation, clipToRect, litRatio, polygonArea, projectToPlane, shadowPolygon, tileCoverage,
} from "./score-geometry.mjs";

/** ---------- 自检 ---------- */

const BASE = {
  objects: {
    "camera-main": {
      location: [1.3, -9.4, 4.3],
      rotationQuaternion: [0.82169, 0.56479, 0.0433, 0.063],
      scale: [1, 1, 1],
    },
    "shape-cube": {
      location: [-2, 0.7, 0.8],
      rotationQuaternion: [1, 0, 0, 0],
      scale: [0.8, 0.8, 0.8],
    },
    "shape-sphere": {
      location: [0.55, 0.15, 1.0],
      rotationQuaternion: [1, 0, 0, 0],
      scale: [1, 1, 1],
    },
    "key-light": {
      location: [-3, -3.2, 4.9],
      rotationQuaternion: [0.85942, 0.3552, -0.14046, -0.33986],
      scale: [1, 1, 1],
      light: { energy: 1320, size: 1.2 },
    },
    "fill-light": {
      location: [2, -2, 4.8],
      rotationQuaternion: [0.89133, 0.24308, 0.10069, 0.3692],
      scale: [1, 1, 1],
      light: { energy: 130, size: 4 },
    },
  },
};

export function selfTest() {
  const failures = [];
  const check = (name, cond, detail) => {
    if (!cond) failures.push(`${name} → ${detail}`);
  };

  // 投影：立方体底面角点投影后不动；顶面角点按 t 放大
  const p0 = projectToPlane([-2.8, -0.1, 0], [-3, -3.2, 4.9]);
  check(
    "底面角点不动",
    Math.abs(p0[0] + 2.8) < 1e-9 && Math.abs(p0[1] + 0.1) < 1e-9,
    JSON.stringify(p0),
  );
  const p1 = projectToPlane([-2.8, -0.1, 1.6], [-3, -3.2, 4.9]);
  const t = 4.9 / (4.9 - 1.6);
  check(
    "顶面角点按 t 投影",
    Math.abs(p1[0] - (-3 + t * 0.2)) < 1e-9 && Math.abs(p1[1] - (-3.2 + t * 3.1)) < 1e-9,
    JSON.stringify(p1),
  );

  // 影子多边形面积应大于等于底面投影面积
  const poly = shadowPolygon(
    BASE.objects["shape-cube"],
    { halfExtents: [1, 1, 1] },
    [-3, -3.2, 4.9],
  );
  check("影子多边形顶点数 ≥ 4", poly.length >= 4, String(poly.length));
  check("影子面积 > 底面", polygonArea(poly) > 1.6 * 1.6, String(polygonArea(poly)));

  // 覆盖率：整块影子里的格子应满分，远处格子应 0
  const inside = tileCoverage(
    BASE.objects["shape-cube"],
    { halfExtents: [1, 1, 1] },
    [-3, -3.2, 4.9],
    {
      center: [-1.0, 2.4],
      size: [1.0, 0.9],
    },
  );
  check("格子在影子内 cover=1", Math.abs(inside - 1) < 1e-9, String(inside));
  const outside = tileCoverage(
    BASE.objects["shape-cube"],
    { halfExtents: [1, 1, 1] },
    [-3, -3.2, 4.9],
    {
      center: [3.0, -1.0],
      size: [1.0, 1.0],
    },
  );
  check("格子在影子外 cover=0", outside === 0, String(outside));

  // 方位角：出厂状态主光在画面左侧
  const base = { ...BASE, objects: { ...BASE.objects } };
  const az = azimuthElevation(
    base.objects["key-light"].location,
    base.objects["shape-cube"].location,
    base.objects["camera-main"],
  );
  check("出厂方位角为负（画面左）", az.azimuth < 0 && az.azimuth > -30, JSON.stringify(az));
  check("出厂仰角约 45°", Math.abs(az.elevation - 45.5) < 1, JSON.stringify(az));

  // 受光比例：灯与相机同向时为 1
  const front = litRatio([0, 0, 1], [0.01, 0.01, 30], [0, 0, 10]);
  check("正面受光接近 1", front > 0.99, String(front));
  const back = litRatio([0, 0, 1], [0, 0, -30], [0, 0, 10]);
  check("背面受光接近 0", back < 0.01, String(back));

  // 归一化与裁剪：影子裁到格子后面积不超过格子
  const clipped = clipToRect(poly, { center: [-1.0, 2.4], size: [1.0, 0.9] });
  check(
    "裁剪面积 ≤ 格子面积",
    polygonArea(clipped) <= 1.0 * 0.9 + 1e-9,
    String(polygonArea(clipped)),
  );

  if (failures.length > 0) {
    console.error(`自检失败 ${failures.length} 项：`);
    for (const f of failures) console.error("  -", f);
    process.exitCode = 1;
  } else {
    console.log("自检通过：8 项几何与判分断言");
  }
}

