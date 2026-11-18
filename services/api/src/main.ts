import process from "node:process";
import { createApp } from "./app.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required.");

const port = Number(process.env.PORT ?? "4000");
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT.");

const mockSso = process.env.SKETCH_ENABLE_MOCK_SSO === "1" && process.env.NODE_ENV !== "production";

try {
  const app = await createApp({ databaseUrl, mockSso });
  try {
    app.enableShutdownHooks();
    await app.listen(port, "127.0.0.1");
  } catch (error) {
    await app.close();
    throw error;
  }
} catch (error) {
  console.error("Sketch API could not start.", error instanceof Error ? error.name : "");
  process.exitCode = 1;
}
