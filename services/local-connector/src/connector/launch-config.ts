import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseRemoteOrigins } from "./http.ts";

function readOriginFile(path: string) {
  let config: { allowedOrigins?: unknown; allowPrivateNetwork?: unknown } | unknown[] | null;
  try {
    config = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return { allowedOrigins: [] };
  }
  const origins = Array.isArray(config) ? config : config?.allowedOrigins;
  return {
    allowedOrigins: Array.isArray(origins)
      ? parseRemoteOrigins(origins.filter((value): value is string => typeof value === "string").join(","))
      : [],
    allowPrivateNetwork: !Array.isArray(config) && typeof config?.allowPrivateNetwork === "boolean"
      ? config.allowPrivateNetwork
      : undefined,
  };
}

export function readRemoteConfig(
  cwd: string,
  connectorDir: string,
  cliOrigins: string | null,
  envOrigins: string | undefined,
) {
  const packageRoot = resolve(connectorDir, "..", "..");
  const roots = [...new Set([cwd, packageRoot])];
  const rootConfigs = roots.map((root) => readOriginFile(join(root, "allowed-origins.json")));
  const rootConfig = rootConfigs.find((config) => config.allowedOrigins.length > 0);
  const companion = readOriginFile(join(connectorDir, "companion-config.json"));
  const allowedOrigins = [
    parseRemoteOrigins(cliOrigins ?? ""),
    parseRemoteOrigins(envOrigins ?? ""),
    rootConfig?.allowedOrigins ?? [],
    companion.allowedOrigins,
  ].find((origins) => origins.length > 0) ?? [];
  const allowPrivateNetwork =
    (rootConfig ?? rootConfigs.find((config) => config.allowPrivateNetwork !== undefined))?.allowPrivateNetwork
    ?? companion.allowPrivateNetwork
    ?? false;
  return { allowedOrigins, allowPrivateNetwork };
}
