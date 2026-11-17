import console from "node:console";
import { readFile, writeFile } from "node:fs/promises";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";
import { format, resolveConfig } from "prettier";
import { createSceneJsonSchema } from "../packages/scene-schema/src/index.ts";

const outputPath = fileURLToPath(new URL("./scene.schema.json", import.meta.url));
const generated = await format(JSON.stringify(createSceneJsonSchema()), {
  ...(await resolveConfig(outputPath)),
  filepath: outputPath,
});

if (process.argv.includes("--check")) {
  const current = await readFile(outputPath, "utf8");
  if (current !== generated) {
    console.error("Scene JSON Schema is out of date. Run pnpm generate:scene-schema.");
    process.exitCode = 1;
  }
} else {
  await writeFile(outputPath, generated);
}
