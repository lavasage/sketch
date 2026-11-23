/**
 * 结构三练的正反样例核对（P0-55）。
 *
 * 用参考判分 `docs/design/levels/tools/score.mjs` 逐条跑 structure-samples-v0.3.json：
 * pass 必须通过、fail 必须不通过，并核对最差项。样例会随正式关卡配置替换，
 * 在 Leader 定字段之前，这里的 terms 就是「可测数据」的临时口径。
 *
 *   node docs/design/levels/tools/check-structure-samples.mjs [--out 结果文件]
 */

import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const here = dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const repo = resolve(here, "..", "..", "..", "..");

const { scoreLevel } = await import(pathToFileURL(join(here, "score.mjs")).href);

function argument(name) {
  const index = process.argv.indexOf(`--${name}`);
  if (index < 0) return null;
  const value = process.argv[index + 1];
  return value && !value.startsWith("--") ? value : null;
}

const samplesPath = join(repo, "docs", "local-blender", "structure-samples-v0.3.json");
const samples = JSON.parse(await readFile(samplesPath, "utf8"));

const results = [];
for (const sample of samples.cases) {
  // 装配一份最小关卡：bounds 来自样例，评分项就是样例里的临时口径。
  const level = {
    id: sample.id,
    scene: {
      groundPlaneZ: 0,
      objects: sample.bounds,
      overrides: {},
      overlays: [],
    },
    scoring: {
      terms: sample.terms,
      passScore: 0.75,
      hardFloor: 0.6,
      stars: [{ stars: 1, minScore: 0.75, title: "做出来了" }],
    },
  };
  const snapshot = {
    templateId: "studio",
    templateVersion: 1,
    sessionId: "00000000-0000-4000-8000-000000000001",
    attemptId: "00000000-0000-4000-8000-000000000002",
    capturedAt: "2026-11-23T02:00:00Z",
    objects: sample.snapshot.objects ?? {},
    ...(sample.snapshot.added === undefined ? {} : { added: sample.snapshot.added }),
  };

  const score = scoreLevel(level, snapshot);
  const worst = [...score.terms].sort((a, b) => a.hit - b.hit)[0];
  const passedOk = score.passed === sample.expect.passed;
  const worstOk = sample.expect.worstTerm === undefined || worst?.id === sample.expect.worstTerm;
  results.push({
    case: sample.id,
    exercise: sample.exercise,
    variant: sample.variant,
    expected: sample.expect,
    actual: { passed: score.passed, score: score.score, worstTerm: worst?.id, terms: score.terms },
    ok: passedOk && worstOk,
  });
}

const report = {
  task: "SKETCH-P0-55",
  checkedAt: new Date().toISOString(),
  samples: samplesPath.replace(repo, ".").replaceAll("\\", "/"),
  cases: results,
  verdict: results.every((item) => item.ok) ? "ok" : "mismatch",
};
const out = argument("out");
if (out) await writeFile(out, `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(
  JSON.stringify(
    {
      verdict: report.verdict,
      cases: results.map((item) => ({
        case: item.case,
        expected: item.expected.passed,
        actual: item.actual.passed,
        score: item.actual.score,
        worst: item.actual.worstTerm,
        ok: item.ok,
      })),
    },
    null,
    1,
  ),
);
process.exitCode = report.verdict === "ok" ? 0 : 1;
