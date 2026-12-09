/**
 * 结构三练的正反样例核对（P0-55）。
 *
 * 用参考判分 `docs/design/levels/tools/score.mjs` 逐条跑 structure-samples-v0.3.json：
 * pass 必须通过、fail 必须不通过，并核对最差项。样例会随正式关卡配置替换，
 * 在 Leader 定字段之前，这里的 terms 就是「可测数据」的临时口径。
 *
 *   node docs/design/levels/tools/check-structure-samples.mjs [--out 结果文件]
 */

import {
  argument,
  levelForSample,
  readJson,
  sampleResult,
  samplesPath,
  samplesRelativePath,
  scoreLevel,
  writeReport,
} from "./structure-samples-support.mjs";

const samples = await readJson(samplesPath);

const results = [];
for (const sample of samples.cases) {
  const snapshot = {
    templateId: "studio",
    templateVersion: 1,
    sessionId: "00000000-0000-4000-8000-000000000001",
    attemptId: "00000000-0000-4000-8000-000000000002",
    capturedAt: "2026-11-23T02:00:00Z",
    objects: sample.snapshot.objects ?? {},
    ...(sample.snapshot.added === undefined ? {} : { added: sample.snapshot.added }),
  };

  const score = scoreLevel(levelForSample(sample), snapshot);
  results.push(
    sampleResult(sample, score, {
      case: sample.id,
      exercise: sample.exercise,
      variant: sample.variant,
    }),
  );
}

const report = {
  task: "SKETCH-P0-55",
  checkedAt: new Date().toISOString(),
  samples: samplesRelativePath,
  cases: results,
  verdict: results.every((item) => item.ok) ? "ok" : "mismatch",
};
await writeReport(report, argument("out"), (item) => ({
  case: item.case,
  expected: item.expected.passed,
  actual: item.actual.passed,
  score: item.actual.score,
  worst: item.actual.worstTerm,
  ok: item.ok,
}));
