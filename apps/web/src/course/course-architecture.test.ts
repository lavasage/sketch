import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("课程源码不再包含已撤下的比较页、反思页或离散页码刻度", () => {
  const root = fileURLToPath(new URL("../../../../", import.meta.url));
  const removed = /(?:Compare|Reflect)Step\b|slide-tick(?:s|-)\b/;
  const sources = globSync("**/*.{ts,tsx,js,jsx,mjs,css}", {
    cwd: root,
    exclude: ["**/node_modules/**", "**/dist/**", "**/build/**", "**/coverage/**", "**/test-results/**", "**/.git/**"],
  });
  const matches = sources.filter((path) => {
    const source = readFileSync(resolve(root, path), "utf8");
    return removed.test(source);
  });
  expect(matches).toEqual([]);
});
