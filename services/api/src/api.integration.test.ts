import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import process from "node:process";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { SceneSchema } from "@sketch/scene-schema";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./app.js";

const fixture = SceneSchema.parse(
  JSON.parse(
    readFileSync(
      new URL("../../../packages/scene-schema/examples/dual-camera.scene.json", import.meta.url),
      "utf8",
    ),
  ),
);

const databaseUrl = process.env.SKETCH_TEST_DATABASE_URL;
describe.skipIf(!databaseUrl)("scene HTTP routes on PostgreSQL", () => {
  let app: NestExpressApplication;
  let pool: Pool;
  let baseUrl: string;
  let token: string;
  const ids = new Set<string>();

  async function start(mockSso: boolean) {
    if (!databaseUrl) throw new Error("SKETCH_TEST_DATABASE_URL is required");
    const instance = await createApp({ databaseUrl, mockSso, logger: false });
    await instance.listen(0, "127.0.0.1");
    return instance;
  }

  function postSso(url = baseUrl) {
    return fetch(`${url}/auth/sso`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "mock" }),
    });
  }

  async function signIn(url = baseUrl): Promise<string> {
    const response = await postSso(url);
    expect(response.status).toBe(200);
    const json: { accessToken: string; tokenType: string } = await response.json();
    expect(json.tokenType).toBe("Bearer");
    expect(json.accessToken).not.toHaveLength(0);
    return json.accessToken;
  }

  function request(path: string, init: RequestInit = {}, accessToken = token, url = baseUrl) {
    const headers = new Headers(init.headers);
    if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
    if (init.body !== undefined) headers.set("Content-Type", "application/json");
    return fetch(url + path, { ...init, headers });
  }

  async function createScene() {
    const response = await request("/scenes", {
      method: "POST",
      body: JSON.stringify({ scene: fixture }),
    });
    expect(response.status).toBe(201);
    const json: { id: string; scene: unknown } = await response.json();
    ids.add(json.id);
    expect(json.scene).toEqual(fixture);
    const etag = response.headers.get("ETag");
    expect(etag).toMatch(/^"[^"]+"$/u);
    return { id: json.id, etag: etag ?? "" };
  }

  function patchScene(id: string, title: string, revision?: string) {
    const headers = new Headers();
    if (revision !== undefined) headers.set("If-Match", revision);
    return request(`/scenes/${id}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ scene: { ...fixture, meta: { ...fixture.meta, title } } }),
    });
  }

  beforeAll(async () => {
    if (!databaseUrl) throw new Error("SKETCH_TEST_DATABASE_URL is required");
    pool = new Pool({ connectionString: databaseUrl });
    app = await start(true);
    baseUrl = await app.getUrl();
    token = await signIn();
  });

  afterAll(async () => {
    try {
      await pool.query("DELETE FROM scenes WHERE id = ANY($1::text[])", [[...ids]]);
    } finally {
      await app?.close();
      await pool?.end();
    }
  });

  it("uses authenticated snapshots and validates the JSON envelope separately", async () => {
    const unauthenticated = await request("/scenes", { method: "POST" }, "");
    expect(unauthenticated.status).toBe(401);
    expect(await unauthenticated.json()).toMatchObject({ code: "UNAUTHENTICATED" });

    const missingBody = await request("/scenes", { method: "POST", body: "{}" });
    expect(missingBody.status).toBe(400);
    expect(await missingBody.json()).toMatchObject({ code: "INVALID_REQUEST" });

    const malformed = await request("/scenes", { method: "POST", body: "{" });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ code: "INVALID_REQUEST" });

    const invalidScene = await request("/scenes", {
      method: "POST",
      body: '{"scene":{}}',
    });
    expect(invalidScene.status).toBe(422);
    expect(await invalidScene.json()).toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("reads a persisted snapshot with a new service instance and token", async () => {
    const { id, etag } = await createScene();
    const reloaded = await start(true);
    try {
      const newBaseUrl = await reloaded.getUrl();
      expect((await request(`/scenes/${id}`, {}, token, newBaseUrl)).status).toBe(401);
      const newToken = await signIn(newBaseUrl);
      const response = await request(`/scenes/${id}`, {}, newToken, newBaseUrl);
      expect(response.status).toBe(200);
      expect(response.headers.get("ETag")).toBe(etag);
      expect(await response.json()).toEqual({ id, scene: fixture });
      const row = await pool.query(
        "SELECT pg_typeof(data)::text AS type FROM scenes WHERE id = $1",
        [id],
      );
      expect(row.rows[0]).toEqual({ type: "jsonb" });
    } finally {
      await reloaded.close();
    }
  });

  it("denies access to other owners and returns not found for missing scenes", async () => {
    const id = randomUUID();
    ids.add(id);
    const revision = randomUUID();
    await pool.query(
      "INSERT INTO scenes (id, owner_id, data, revision) VALUES ($1, $2, $3::jsonb, $4)",
      [id, "another-student", JSON.stringify(fixture), revision],
    );
    const denied = await request(`/scenes/${id}`);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ code: "FORBIDDEN" });
    expect((await patchScene(id, "unauthorized", `"${revision}"`)).status).toBe(403);
    expect((await request(`/scenes/${randomUUID()}`)).status).toBe(404);
  });

  it("requires a strong revision and accepts only one writer for a concurrent save", async () => {
    const { id, etag } = await createScene();
    const missingRevision = await patchScene(id, "missing");
    expect(missingRevision.status).toBe(428);
    expect(await missingRevision.json()).toMatchObject({ code: "REVISION_REQUIRED" });
    expect((await patchScene(id, "weak", `W/${etag}`)).status).toBe(412);
    expect((await patchScene(id, "wildcard", "*")).status).toBe(400);

    const responses = await Promise.all([
      patchScene(id, "left", etag),
      patchScene(id, "right", etag),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 412]);
    const [accepted] = responses.filter((response) => response.ok);
    if (!accepted) throw new Error("Expected an accepted write");
    const acceptedBody: unknown = await accepted.json();
    const newEtag = accepted.headers.get("ETag");
    expect(newEtag).toMatch(/^"[^"]+"$/u);
    expect(newEtag).not.toBe(etag);
    const stale = await patchScene(id, "stale", etag);
    expect(stale.status).toBe(412);
    expect(await stale.json()).toMatchObject({ code: "REVISION_MISMATCH" });

    const current = await request(`/scenes/${id}`);
    expect(current.headers.get("ETag")).toBe(newEtag);
    expect(await current.json()).toEqual(acceptedBody);
  });

  it("does not mint tokens when mock SSO is disabled", async () => {
    const disabled = await start(false);
    try {
      const response = await postSso(await disabled.getUrl());
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    } finally {
      await disabled.close();
    }
  });
});
