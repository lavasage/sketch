import "reflect-metadata";
import { Logger, Module, type NestApplicationOptions } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { AuthController, MockSession, SceneController } from "./controllers.js";
import { ApiErrorFilter } from "./http.js";
import { SceneStore } from "./scene-store.js";

export async function createApp(options: {
  databaseUrl: string;
  mockSso: boolean;
  logger?: NestApplicationOptions["logger"];
}): Promise<NestExpressApplication> {
  const scenes = new SceneStore(options.databaseUrl);
  try {
    await scenes.initialize();
    @Module({
      controllers: [AuthController, SceneController],
      providers: [
        { provide: MockSession, useValue: new MockSession(options.mockSso) },
        { provide: SceneStore, useValue: scenes },
      ],
    })
    class ApiModule {}

    const app = await NestFactory.create<NestExpressApplication>(ApiModule, {
      abortOnError: false,
      bodyParser: false,
      logger: options.logger ?? new Logger(),
    });
    app.disable("etag");
    app.useBodyParser("json", { limit: "10mb" });
    app.useGlobalFilters(new ApiErrorFilter());
    return app;
  } catch (error) {
    await scenes.onApplicationShutdown();
    throw error;
  }
}
