export const MANUAL_FILENAME = "3D 光影画室-学生自学使用手册.md";
export const MANUAL_URL = `${import.meta.env.BASE_URL}downloads/${encodeURIComponent(MANUAL_FILENAME)}`;

export function organizeStudentManual(markdown: string) {
  const sections = [...markdown.matchAll(/^## ([一二三四五六])、/gm)];
  const shortcutsStart = /^### 2\. 零基础必背/m.exec(markdown)?.index;
  const interfaceStart = sections[2]?.index;
  const unitsStart = sections[3]?.index;
  const albumStart = sections[4]?.index;
  if (
    sections.map((section) => section[1]).join("") !== "一二三四五六" ||
    shortcutsStart === undefined ||
    interfaceStart === undefined ||
    unitsStart === undefined ||
    albumStart === undefined ||
    shortcutsStart <= interfaceStart ||
    shortcutsStart >= unitsStart
  ) {
    throw new Error("手册分区不完整");
  }

  const units = markdown.slice(unitsStart, albumStart);
  const chapters = [...units.matchAll(/^### (单元 (0[1-8])｜[^（\r\n]+)/gm)];
  if (chapters.map((chapter) => chapter[2]).join(" ") !== "01 02 03 04 05 06 07 08") {
    throw new Error("手册单元目录不完整");
  }

  return {
    prepare: markdown.slice(0, shortcutsStart),
    shortcuts: markdown.slice(shortcutsStart, unitsStart),
    units: {
      intro: units.slice(0, chapters[0]!.index),
      chapters: chapters.map((chapter, index) => ({
        id: `manual-unit-${chapter[2]}`,
        label: chapter[1]!,
        markdown: units.slice(chapter.index, chapters[index + 1]?.index),
      })),
    },
    album: markdown.slice(albumStart),
  };
}
