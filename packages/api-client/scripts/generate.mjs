import console from "node:console";
import { readFile, writeFile } from "node:fs/promises";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";
import openapiTS, { astToString } from "openapi-typescript";
import { format, resolveConfig } from "prettier";

const input = new URL("../../../contracts/openapi.json", import.meta.url);
const output = fileURLToPath(new URL("../src/generated.ts", import.meta.url));
const ast = await openapiTS(input, { arrayLength: true });
const source = "// Generated from contracts/openapi.json. Do not edit.\n" + astToString(ast);
const generated = await format(source, { ...(await resolveConfig(output)), filepath: output });

if (process.argv.includes("--check")) {
  if ((await readFile(output, "utf8")) !== generated) {
    console.error("HTTP types are out of date. Run pnpm --filter @sketch/api-client generate.");
    process.exitCode = 1;
  }
} else {
  await writeFile(output, generated);
}
