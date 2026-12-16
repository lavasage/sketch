/**
 * 结构样例核对的输入装载、关卡构造与结果比对。
 */

import { readFile, writeFile } from "node:fs/promises";
import process from "node:process";
export { scoreLevel } from "./score.mjs";

export const samplesRelativePath = "./curriculum/levels/tools/fixtures/structure-samples-v0.3.json";
export const samplesPath = new URL(`../../../${samplesRelativePath}`, import.meta.url);

export function argument(name) {
  const index = process.argv.indexOf(`--${name}`);
  if (index < 0) return null;
  const value = process.argv[index + 1];
  return value && !value.startsWith("--") ? value : null;
}

export const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));

/** 装配一份最小关卡：bounds 来自样例，评分项就是样例里的临时口径。 */
export function levelForSample(sample) {
  return {
    id: sample.id,
    scene: { groundPlaneZ: 0, objects: sample.bounds, overrides: {}, overlays: [] },
    scoring: {
      terms: sample.terms,
      passScore: 0.75,
      hardFloor: 0.6,
      stars: [{ stars: 1, minScore: 0.75, title: "做出来了" }],
    },
  };
}

/** 比对一次判分与样例期望，保留最差项。 */
export function sampleResult(sample, score, extra = {}) {
  const worst = [...score.terms].sort((a, b) => a.hit - b.hit)[0];
  const passedOk = score.passed === sample.expect.passed;
  const worstOk = sample.expect.worstTerm === undefined || worst?.id === sample.expect.worstTerm;
  return {
    ...extra,
    expected: sample.expect,
    actual: { passed: score.passed, score: score.score, worstTerm: worst?.id, terms: score.terms },
    ok: passedOk && worstOk,
  };
}

/** 写可选结果文件、打印摘要并设置退出码。 */
export async function writeReport(report, out, summarize) {
  if (out) await writeFile(out, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(
    JSON.stringify({ verdict: report.verdict, cases: report.cases.map(summarize) }, null, 1),
  );
  process.exitCode = report.verdict === "ok" ? 0 : 1;
}
