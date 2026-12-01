import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { MANUAL_FILENAME, organizeStudentManual } from "./student-manual";

const file = readFileSync(new URL(`../../public/downloads/${MANUAL_FILENAME}`, import.meta.url));
const source = file.toString("utf8");

it("保留 Sage 审阅的原文件字节，并将全文无损分成四个阅读分区", () => {
  expect(createHash("sha256").update(file).digest("hex")).toBe(
    "8d0bb834e4a425b7c3da882ff8832b1b65e2b45f5e94e33ae6884795279b4fac",
  );
  const { prepare, shortcuts, units, album } = organizeStudentManual(source);

  expect(prepare).toContain("## 二、课前 5 分钟准备");
  expect(prepare).toContain("### 1. 网页课堂界面分工");
  expect(shortcuts).toContain("没有小键盘的替代方式");
  expect(album).toContain("## 五、「得」页凭据");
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

it("八单元按原顺序索引，合计 37 个编号实操步骤", () => {
  const { chapters } = organizeStudentManual(source).units;
  expect(chapters.map(({ label }) => label)).toEqual([
    "单元 01｜走进画室",
    "单元 02｜构图",
    "单元 03｜透视",
    "单元 04｜结构",
    "单元 05｜光影",
    "单元 06｜材质",
    "单元 07｜空间",
    "单元 08｜赏析与创作",
  ]);
  expect(chapters.map(({ markdown }) => markdown.match(/^ {2}\d+\. \*\*/gm)?.length)).toEqual([
    4, 3, 6, 4, 6, 5, 5, 4,
  ]);
});

it("手册缺失分区或单元时给出读取失败路径", () => {
  expect(() => organizeStudentManual("<!doctype html>")).toThrow();
  expect(() => organizeStudentManual(source.replace("### 单元 08｜", "### 单元 09｜"))).toThrow();
});
