import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test } from "vitest";

const root = resolve(import.meta.dirname, "../../..");
const retiredScripts = new Set([
  "docs/design/course/check.mjs",
  "docs/design/levels/tools/score-structure-snapshots.mjs",
  "extensions/sketch_classroom/tools/build_structure_samples.py",
  "extensions/sketch_classroom/tools/check_studio_room.py",
  "services/local-connector/scripts/check-studio-room.mjs",
]);
const retiredPath = /(?:^|[/\\])(?:packages[/\\]|services[/\\]api(?:[/\\]|$))|(?:^|[/\\])validate-protocol\.[cm]?[jt]s$/;
const retiredReference =
  /(?:^|[\s'"\x60/\\])(?:packages[/\\]|services[/\\]api(?=[/\\\s'"\x60]|$))|(?:^|[/'"\x60\s])validate-protocol(?:\.[cm]?[jt]s)?(?=[\s'"\x60]|$)|@sketch\/(?:api(?:-client)?|editor-core|exporters|rules|scene-schema|ui|viewport)(?![\w-])/;

test("retired workspace packages and protocol validator stay removed", () => {
  const paths = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: root,
    encoding: "utf8",
  }).split("\0");
  const violations: string[] = [];

  for (const file of new Set(paths)) {
    const absolute = join(root, file);
    if (!file || !existsSync(absolute)) continue;
    if (retiredPath.test(file) || retiredScripts.has(file)) {
      violations.push(file);
      continue;
    }
    if (!/\.(?:[cm]?[jt]sx?|json|ya?ml|py|ps1|cmd|sh)$/.test(file)) continue;

    const lines = readFileSync(absolute, "utf8").split(/\r?\n/);
    lines.forEach((line, index) => {
      if (retiredReference.test(line)) violations.push(file + ":" + (index + 1));
    });
  }

  expect(violations).toEqual([]);
});

