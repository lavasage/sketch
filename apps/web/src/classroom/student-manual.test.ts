import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { MANUAL_FILENAME, organizeStudentManual } from "./student-manual";

const file = readFileSync(new URL(`../../public/downloads/${MANUAL_FILENAME}`, import.meta.url));
const source = file.toString("utf8");

it("校验本版手册的文件字节，并将全文无损分成四个阅读分区", () => {
  expect(createHash("sha256").update(file).digest("hex")).toBe(
    "0e12de846cd37e0f8d230d3cc22330311d6e272d32cf5f1195d9fda661d17036",
  );
  const { prepare, shortcuts, units, album } = organizeStudentManual(source);

  expect(prepare).toContain("## 二、课前准备");
  expect(prepare).toContain("安装并启动助手.exe");
  expect(prepare).toContain("助手会安装或更新课堂插件");
  expect(prepare).toContain("### 1. 网页和 Blender 各看哪里");
  expect(shortcuts).toContain("没有小键盘的替代方式");
  expect(album).toContain("## 五、怎样翻阅我的画册");
  expect(album.match(/^\d+\. \*\*.*？\*\*/gm)).toHaveLength(10);
  expect(
    [
      prepare,
      shortcuts,
      units.intro,
      ...units.chapters.map(({ markdown }) => markdown),
      album,
    ].join(""),
  ).toBe(source);
});

it("八单元按原顺序索引，31 步实练与独立创作", () => {
  const { chapters } = organizeStudentManual(source).units;
  expect(chapters.map(({ label }) => label)).toEqual([
    "单元 01｜走进画室",
    "单元 02｜构图",
    "单元 03｜透视",
    "单元 04｜结构",
    "单元 05｜光影",
    "单元 06｜材质",
    "单元 07｜空间",
    "单元 08｜创作",
  ]);
  expect(chapters.map(({ markdown }) => markdown.match(/^\d+\. \*\*/gm)?.length ?? 0)).toEqual([
    4, 3, 4, 4, 6, 5, 5, 0,
  ]);
});

it("手册缺失分区或单元时给出读取失败路径", () => {
  expect(() => organizeStudentManual("<!doctype html>")).toThrow();
  expect(() => organizeStudentManual(source.replace("### 单元 08｜", "### 单元 09｜"))).toThrow();
});
