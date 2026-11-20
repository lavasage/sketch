import { SceneSchema, type Scene } from "@sketch/scene-schema";
import type { components, operations, paths } from "./generated.js";

export type { components, operations, paths } from "./generated.js";

type ErrorResponse = components["schemas"]["Error"];
type SsoInput = operations["exchangeSso"]["requestBody"]["content"]["application/json"];
type SsoSession = operations["exchangeSso"]["responses"][200]["content"]["application/json"];
type SceneWrite = Omit<
  operations["createScene"]["requestBody"]["content"]["application/json"],
  "scene"
> & { scene: Scene };
type SceneRecord = operations["getScene"]["responses"][200]["content"]["application/json"];

export type SceneResult = Omit<SceneRecord, "scene"> & { scene: Scene; etag: string };

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ErrorResponse["code"],
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const authPath = "/auth/sso" satisfies keyof paths;
const scenesPath = "/scenes" satisfies keyof paths;
const scenePath = "/scenes/{id}" satisfies keyof paths;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function encodeScene(scene: Scene): Pick<RequestInit, "body"> {
  const payload: SceneWrite = { scene };
  return { body: JSON.stringify(payload) };
}

function readScene(body: unknown, response: Response): SceneResult {
  const etag = response.headers.get("ETag");
  if (!isRecord(body) || typeof body.id !== "string" || !etag || !/^"[^"]+"$/u.test(etag)) {
    throw new Error("The scene response is missing a valid id or strong ETag.");
  }
  return { id: body.id, scene: SceneSchema.parse(body.scene), etag };
}

export function createApiClient(options: { baseUrl?: string; fetch?: typeof fetch } = {}) {
  const baseUrl = options.baseUrl?.replace(/\/+$/u, "") ?? "";
  const fetcher = options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  async function request(
    path: string,
    init: RequestInit,
  ): Promise<{ body: unknown; response: Response }> {
    const response = await fetcher(baseUrl + path, { ...init, cache: "no-store" });
    const body: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const code = isRecord(body) && typeof body.code === "string" ? body.code : "HTTP_ERROR";
      const message =
        isRecord(body) && typeof body.message === "string"
          ? body.message
          : `Request failed with HTTP ${response.status}.`;
      throw new ApiError(response.status, code, message);
    }
    return { body, response };
  }

  return {
    async exchangeSso(): Promise<SsoSession> {
      const payload: SsoInput = { mode: "mock" };
      const { body } = await request(authPath, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (
        !isRecord(body) ||
        body.tokenType !== "Bearer" ||
        typeof body.accessToken !== "string" ||
        !body.accessToken
      ) {
        throw new Error("The mock SSO response does not contain a bearer token.");
      }
      return { accessToken: body.accessToken, tokenType: body.tokenType };
    },

    async createScene(accessToken: string, scene: Scene): Promise<SceneResult> {
      const { body, response } = await request(scenesPath, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        ...encodeScene(scene),
      });
      return readScene(body, response);
    },

    async getScene(accessToken: string, id: string): Promise<SceneResult> {
      const { body, response } = await request(scenePath.replace("{id}", encodeURIComponent(id)), {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      return readScene(body, response);
    },

    async saveScene(
      accessToken: string,
      id: string,
      etag: string,
      scene: Scene,
    ): Promise<SceneResult> {
      const { body, response } = await request(scenePath.replace("{id}", encodeURIComponent(id)), {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          "If-Match": etag,
        },
        ...encodeScene(scene),
      });
      return readScene(body, response);
    },
  };
}
