import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkSetup, resolveLevel, scoreLevel } from "./score.mjs";

const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const { initial, oversized, resized, placed, size, position } = read(process.argv[2]);
const modeling = read(new URL("../modeling.levels.json", import.meta.url));
const frame = read(new URL("../studio-frame.levels.json", import.meta.url));
const place = modeling.levels.find((level) => level.id === "composition-00-place");
const cube = { roles: ["subject-cube"] };
assert.equal(checkSetup(place.setup, oversized, { ...cube, fields: ["dimensions"] }).passed, false);
assert.equal(checkSetup(place.setup, resized, { ...cube, fields: ["dimensions"] }).passed, true);
assert.equal(checkSetup(place.setup, resized, { ...cube, fields: ["location"] }).passed, false);
const outcomes = [
  scoreLevel(place, initial),
  scoreLevel(place, placed),
  ...Object.entries(size).map(([intentId, snapshot]) =>
    scoreLevel(
      resolveLevel(
        frame,
        frame.levels.find((level) => level.id === "composition-01-how-big"),
      ),
      snapshot,
      { initialSnapshot: initial, intentId },
    ),
  ),
  scoreLevel(
    resolveLevel(
      frame,
      frame.levels.find((level) => level.id === "composition-02-where"),
    ),
    position,
    { initialSnapshot: initial, intentId: ["left", "top-loose"] },
  ),
];
console.log(JSON.stringify(outcomes, null, 2));
assert.equal(outcomes[0].passed, false);
assert.ok(outcomes.slice(1).every((outcome) => outcome.passed));
