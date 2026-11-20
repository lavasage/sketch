import { randomBytes, timingSafeEqual } from "node:crypto";
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Res,
} from "@nestjs/common";
import { SceneSchema } from "@sketch/scene-schema";
import type { Response } from "express";
import { z } from "zod";
import { failure } from "./http.js";
import { SceneStore, type StoredScene } from "./scene-store.js";

const ssoRequest = z.object({ mode: z.literal("mock") }).strict();
const sceneWrite = z.object({ scene: z.unknown() }).strict();

export class MockSession {
  private readonly token: string | undefined;

  constructor(enabled: boolean) {
    this.token = enabled ? randomBytes(32).toString("base64url") : undefined;
  }

  exchange() {
    if (!this.token) throw failure(503);
    return { accessToken: this.token, tokenType: "Bearer" as const };
  }

  authenticate(authorization: string | undefined): string {
    const token = authorization?.match(/^Bearer ([A-Za-z0-9_-]+)$/i)?.[1];
    if (!token || !this.token || token.length !== this.token.length) throw failure(401);
    if (!timingSafeEqual(Buffer.from(token), Buffer.from(this.token))) throw failure(401);
    return "sketch-mock-student";
  }
}

function parseScene(body: unknown) {
  const envelope = sceneWrite.safeParse(body);
  if (!envelope.success || !Object.hasOwn(envelope.data, "scene")) throw failure(400);
  const snapshot = SceneSchema.safeParse(envelope.data.scene);
  if (!snapshot.success) throw failure(422);
  return snapshot.data;
}

function parseId(id: string): string {
  if (id.length === 0 || id.includes("\u0000")) throw failure(400);
  return id;
}

function parseRevision(ifMatch: string | undefined): string {
  if (ifMatch === undefined) throw failure(428);
  if (/^W\/"[^"]*"$/u.test(ifMatch)) throw failure(412);
  const strongTag = /^"([^"]*)"$/u.exec(ifMatch);
  if (!strongTag || strongTag[1] === undefined) throw failure(400);
  return strongTag[1];
}

function withSceneHeaders(response: Response, result: StoredScene) {
  response.set("ETag", result.etag).set("Cache-Control", "no-store");
  return { id: result.id, scene: result.scene };
}

@Controller("auth")
export class AuthController {
  constructor(@Inject(MockSession) private readonly session: MockSession) {}

  @Post("sso")
  @HttpCode(200)
  exchange(@Body() body: unknown, @Res({ passthrough: true }) response: Response) {
    if (!ssoRequest.safeParse(body).success) throw failure(400);
    response.set("Cache-Control", "no-store");
    return this.session.exchange();
  }
}

@Controller("scenes")
export class SceneController {
  constructor(
    @Inject(MockSession) private readonly session: MockSession,
    @Inject(SceneStore) private readonly scenes: SceneStore,
  ) {}

  @Post()
  async create(
    @Headers("authorization") authorization: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    const owner = this.session.authenticate(authorization);
    return withSceneHeaders(response, await this.scenes.create(owner, parseScene(body)));
  }

  @Get(":id")
  async read(
    @Headers("authorization") authorization: string | undefined,
    @Param("id") id: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const owner = this.session.authenticate(authorization);
    const row = await this.findOwnedScene(parseId(id), owner);
    return withSceneHeaders(response, this.scenes.load(row));
  }

  @Patch(":id")
  async save(
    @Headers("authorization") authorization: string | undefined,
    @Headers("if-match") ifMatch: string | undefined,
    @Param("id") id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ) {
    const owner = this.session.authenticate(authorization);
    const sceneId = parseId(id);
    const ownedScene = await this.findOwnedScene(sceneId, owner);
    const revision = parseRevision(ifMatch);
    if (revision !== ownedScene.revision) throw failure(412);
    const result = await this.scenes.save(sceneId, owner, revision, parseScene(body));
    if (!result) throw failure(412);
    return withSceneHeaders(response, result);
  }

  private async findOwnedScene(id: string, owner: string) {
    const row = await this.scenes.find(id);
    if (!row) throw failure(404);
    if (row.ownerId !== owner) throw failure(403);
    return row;
  }
}
