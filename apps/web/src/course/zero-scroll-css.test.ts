import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const stageCss = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "slide-stage.css"),
  "utf8",
);

function block(source: string, selector: string): string {
  const start = source.indexOf(`${selector} {`);
  expect(start).toBeGreaterThan(-1);
  return source.slice(start, source.indexOf("}", start));
}

describe("固定课件画布", () => {
  it("画布尺寸固定在 1920×1080，交互不改舞台尺寸", () => {
    const stage = block(stageCss, ".slide-stage");
    expect(stage).toContain("width: 1920px");
    expect(stage).toContain("height: 1080px");
    expect(stage).toContain("overflow: hidden");
  });
});
