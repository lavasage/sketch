/**
 * 用真实样件的读数核对结构判分（P0-55）。
 *
 * 输入是 build_structure_samples.py 产出的 `snapshots.json`（每份 .blend 的 added 读数），
 * 判分项与容差取自 structure-samples-v0.3.json 的同一套口径，按用例名对齐。
 *
 *   node docs/design/levels/tools/score-structure-snapshots.mjs <snapshots.json> [--out 结果]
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

const snapshotsPath = process.argv[2];
if (!snapshotsPath) throw new Error("需要 snapshots.json 路径");
const snapshots = JSON.parse(await readFile(snapshotsPath, "utf8"));
const samples = JSON.parse(
  await readFile(join(repo, "docs", "local-blender", "structure-samples-v0.3.json"), "utf8"),
);

// 样例 id（lamp-pass）对样件名（structure-01-lamp-pass）：按结尾匹配。
function sampleFor(caseName) {
  return samples.cases.find((sample) => caseName.endsWith(sample.id));
}

const results = [];
for (const [caseName, payload] of Object.entries(snapshots.cases)) {
  const sample = sampleFor(caseName);
  if (!sample) {
    results.push({ case: caseName, ok: false, reason: "找不到对应的样例口径" });
    continue;
  }
  const level = {
    id: caseName,
    scene: { groundPlaneZ: 0, objects: sample.bounds, overrides: {}, overlays: [] },
    scoring: {
      terms: sample.terms,
      passScore: 0.75,
      hardFloor: 0.6,
      stars: [{ stars: 1, minScore: 0.75, title: "做出来了" }],
    },
  };
  const snapshot = {
    templateId: "structure",
    templateVersion: 1,
    sessionId: "00000000-0000-4000-8000-000000000001",
    attemptId: "00000000-0000-4000-8000-000000000002",
    capturedAt: "2026-11-23T03:00:00Z",
    objects: {},
    added: payload.added,
  };
  const score = scoreLevel(level, snapshot);
  const worst = [...score.terms].sort((a, b) => a.hit - b.hit)[0];
  const passedOk = score.passed === sample.expect.passed;
  const worstOk = sample.expect.worstTerm === undefined || worst?.id === sample.expect.worstTerm;
  results.push({
    case: caseName,
    variant: sample.variant,
    expected: sample.expect,
    actual: { passed: score.passed, score: score.score, worstTerm: worst?.id, terms: score.terms },
    ok: passedOk && worstOk,
  });
}

const report = {
  task: "SKETCH-P0-55",
  checkedAt: new Date().toISOString(),
  snapshots: snapshotsPath,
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
        expected: item.expected?.passed,
        actual: item.actual?.passed,
        score: item.actual?.score,
        worst: item.actual?.worstTerm,
        ok: item.ok,
      })),
    },
    null,
    1,
  ),
);
process.exitCode = report.verdict === "ok" ? 0 : 1;
