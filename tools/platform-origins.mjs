export const platformOrigins = [
  "https://test.sheencity.com.cn",
  "https://sheencity.com.cn",
  "https://www.sheencity.com.cn",
];

export function checkPlatformOrigins(origins, pna) {
  const missing = platformOrigins.filter(origin => !origins.includes(origin));
  if (missing.length) throw new Error("发布包缺少课堂来源 " + missing.join(", "));
  if (origins.some(origin => !platformOrigins.includes(origin))) throw new Error("发布包含有未经配置的来源");
  if (pna !== true) throw new Error("发布包必须启用 allowPrivateNetwork");
}
