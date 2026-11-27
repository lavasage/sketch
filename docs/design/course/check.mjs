/**
 * 课程清单一致性检查（零依赖）。
 *
 *   node docs/design/course/check.mjs [课件图片目录]
 *
 * 检查单元 id 与序号、每个单元的学／练／得、实练引用的关卡；
 * gain 与关卡 skills 里的能力 ID 都在 skills.json；看图题答案在选项范围内；
 * 检查课件图与关卡图。可指定课件图目录替代清单中声明的目录。
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (p) => JSON.parse(readFileSync(p, "utf8"));
const manifest = read(join(HERE, "course.manifest.json"));
const skills = new Set(read(join(HERE, "skills.json")).skills.map((s) => s.id));
const imageDir = process.argv[2]
  ? resolve(process.argv[2])
  : resolve(HERE, "../../..", manifest.source.images);
const levelImages = resolve(HERE, "../../../apps/web/public/blender-lessons/levels");

const problems = [];
const levelCache = new Map();
const actualLevels = new Map();
const levelsOf = (rel) => {
  const path = resolve(HERE, rel);
  if (!levelCache.has(path)) levelCache.set(path, existsSync(path) ? read(path) : null);
  return levelCache.get(path);
};
const needSkill = (id, at) => skills.has(id) || problems.push(`${at}：能力 ${id} 不在 skills.json`);
const needImage = (name, at) => {
  if (!name) return;
  if (![imageDir, levelImages].some((directory) => existsSync(join(directory, name))))
    problems.push(`${at}：课程图 ${name} 不存在`);
};

const stages = new Set(manifest.drawingStages.map((s) => s.id));
for (const stage of manifest.drawingStages) needImage(stage.image, `绘画阶段 ${stage.id}`);
if (manifest.units.length !== 8 || new Set(manifest.units.map((unit) => unit.id)).size !== 8) {
  problems.push("课程必须包含八个不同单元");
}
if (manifest.units.at(-1)?.id !== "creation") {
  problems.push("第 08 单元缺少结业创作");
}
manifest.units.forEach((unit, i) => {
  const at = `单元 ${unit.id}`;
  needImage(unit.image, at);
  if (unit.index !== i) problems.push(`${at}：index 应为 ${i}`);
  if (unit.advancesTo && !stages.has(unit.advancesTo))
    problems.push(`${at}：未知作画阶段 ${unit.advancesTo}`);
  for (const id of unit.plannedSkills ?? []) needSkill(id, at);
  const s = unit.steps;
  if (!s) {
    problems.push(`${at}：缺少 steps`);
    return;
  }
  if (Object.keys(s).length !== 3 || !s.learn?.readings?.length ||
      !s.learn.question || !s.practice?.length || !s.gain?.skills || !s.gain.takeaway?.trim()) {
    problems.push(`${at}：学、练、得内容不完整或包含多余环节`);
    return;
  }
  for (const reading of s.learn.readings) {
    needImage(reading.image, `${at}.learn 第 ${reading.slide} 页`);
    for (const example of reading.examples ?? []) needImage(example.image, `${at}.learn`);
  }
  const question = s.learn.question;
  needImage(question.image, `${at}.learn.question`);
  for (const img of question.images ?? []) needImage(img, `${at}.learn.question`);
  if (!Number.isInteger(question.answer) || question.answer < 0 || question.answer >= question.options.length)
    problems.push(`${at}.learn.question：答案越界`);
  needImage(s.learn.predict?.image, `${at}.learn.predict`);
  for (const id of [...s.gain.skills, ...(s.gain.optionalSkills ?? [])])
    needSkill(id, `${at}.gain`);
  for (const ex of s.practice) {
    const doc = levelsOf(ex.levels);
    const level = doc?.levels.find((l) => l.id === ex.level);
    if (!level) {
      problems.push(`${at}.practice：找不到关卡 ${ex.level}（${ex.levels}）`);
      continue;
    }
    if (actualLevels.has(level.id)) problems.push(`${at}.practice：关卡 ${level.id} 重复`);
    actualLevels.set(level.id, level);
    for (const id of level.skills ?? []) needSkill(id, `${at}.practice ${ex.level}`);
  }
});

const knowledgeUnits = read(join(HERE, "knowledge-tree.json")).units;
const webCourse = resolve(HERE, "../../../apps/web/src/course");
const references = read(join(webCourse, "reference-materials.json"));
for (const unit of manifest.units) {
  const summary = knowledgeUnits.find((entry) => entry.unitId === unit.id);
  if (!summary?.points.length || !summary.example?.image || !summary.example.caption?.trim()) {
    problems.push(`${unit.id}：收获页缺少知识点、示例图或图注`);
    continue;
  }
  const image = summary.example.image;
  if (Object.hasOwn(references, image)) {
    if (!existsSync(resolve(levelImages, "../references", references[image].image)))
      problems.push(`${unit.id}：收获页参考图 ${image} 不存在`);
  } else {
    needImage(image, `${unit.id}.gain`);
  }
  for (const point of summary.points) {
    if (!point.method?.trim()) problems.push(`${point.id}：缺少可在画面上复用的观察方法`);
    for (const source of point.evidenceSources) {
      if (source.kind !== "exerciseCriterion") continue;
      // Earlier editions can still contribute evidence from lessons in the same catalogs.
      const level = [...levelCache.values()].flatMap((doc) => doc?.levels ?? [])
        .find((item) => item.id === source.levelId);
      const criteria = new Set([
        ...(level?.scoring?.terms ?? []).map((term) => term.id),
        ...(level?.steps ?? []).flatMap((step) => step.terms ?? []),
      ]);
      for (const id of source.criteria ?? []) {
        if (!criteria.has(id)) problems.push(`${point.id}：找不到判分项 ${source.levelId} / ${id}`);
      }
    }
  }
}
const writtenUnits = manifest.units.filter((u) => u.steps);
const exercises = writtenUnits.reduce((n, u) => n + (u.steps.practice?.length ?? 0), 0);
console.log(
  `课程清单：${manifest.units.length} 个单元，已编写 ${writtenUnits.length} 个、实练 ${exercises} 个；能力 ${skills.size} 项`,
);
if (problems.length) {
  console.error("不通过：\n- " + problems.join("\n- "));
  process.exit(1);
}
console.log("全部通过");
