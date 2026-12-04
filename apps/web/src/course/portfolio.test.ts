import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Portfolio } from "./portfolio";

it("画册从 01 到 08 按课程目录排列", () => {
  const html = renderToStaticMarkup(createElement(Portfolio));
  const index = html.match(/<nav[^>]*aria-label="作品集单元"[^>]*>(.*?)<\/nav>/)?.[1] ?? "";
  expect(Array.from(index.matchAll(/<small>(\d{2})<\/small>/g), ([, number]) => number)).toEqual(
    ["01", "02", "03", "04", "05", "06", "07", "08"],
  );
});
