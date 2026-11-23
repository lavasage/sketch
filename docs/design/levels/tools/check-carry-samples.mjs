/**
 * 承接样例的判分口径核对（P0-56）。
 *
 * 同一份快照跑两遍：参考判分 `docs/design/levels/tools/score.mjs`（含 shadowOffset 平移）
 * 与网页判分内核 `apps/web/src/light-scoring.mjs`。输出逐项对照。
 *
 * **范围**：这里比的是「参考实现」与「网页判分内核」，不是课堂口径。课堂真正调用的是
 * `apps/web/src/blender-classroom-live.ts` 的 `gradeShadow`（入口会做位移归一化与前置校验），
 * 它由 Dev-Web 的 `blender-classroom-live.test.ts` 负责。读到 diverged 时先看内核有没有
 * 消费 `shadowOffset`，不要把内核级差异当成课堂判分失败（11-23 评审已指出这处误读风险）。
 *
 *   node docs/design/levels/tools/check-carry-samples.mjs [--out 结果文件]
 */

import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const here = dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const repo = resolve(here, "..", "..", "..", "..");

const { scoreLevel: referenceScore, resolveLevel } = await import(
  pathToFileURL(join(here, "score.mjs")).href
);
const { scoreLevel: webScore } = await import(
  pathToFileURL(join(repo, "apps", "web", "src", "light-scoring.mjs")).href
);

function argument(name) {
  const index = process.argv.indexOf(`--${name}`);
  if (index < 0) return null;
  const value = process.argv[index + 1];
  return value && !value.startsWith("--") ? value : null;
}

const samplesPath = join(repo, "docs", "local-blender", "carry-samples-v0.3.json");
const levelsPath = join(repo, "docs", "design", "levels", "light-unit.levels.json");

const samples = JSON.parse(await readFile(samplesPath, "utf8"));
const levels = JSON.parse(await readFile(levelsPath, "utf8"));
const rawLevel = levels.levels.find((item) => item.id === "light-01-shadow-tile");
// 配置里的 scene 只是覆盖项，判分要的是解析后的场景（含各角色 bounds）。
const level = resolveLevel(levels, rawLevel);

const summary = [];
for (const sample of samples.cases.filter((item) => item.layer === "scoring")) {
  const snapshot = sample.input.snapshot;
  const reference = referenceScore(level, snapshot);
  const web = webScore(level, snapshot);

  const termView = (result) =>
    result.terms.map((term) => ({
      id: term.id,
      value: term.value,
      distance: term.distance,
      hit: term.hit,
    }));

  const same = reference.passed === web.passed && Math.abs(reference.score - web.score) < 5e-4;
  summary.push({
    case: sample.id,
    offset: sample.input.offset,
    reference: { score: reference.score, passed: reference.passed, terms: termView(reference) },
    web: { score: web.score, passed: web.passed, terms: termView(web) },
    sameScoring: same,
    expected: sample.expect,
  });
}

const report = {
  task: "SKETCH-P0-56",
  checkedAt: new Date().toISOString(),
  samples: samplesPath.replace(repo, ".").replaceAll("\\", "/"),
  cases: summary,
  // scope 写明这一份能证明什么、不能证明什么。
  scope: "reference-vs-web-kernel; 课堂入口 gradeShadow 由 apps/web 的测试负责",
  verdict: summary.every((item) => item.sameScoring) ? "same" : "diverged",
};
const out = argument("out");
if (out) await writeFile(out, `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify(report, null, 2));
