import { randomUUID } from "node:crypto";
import { migrateScene, type Scene } from "@sketch/scene-schema";
import { Pool } from "pg";

type SceneRow = { id: string; ownerId: string; data: unknown; revision: string };
export type StoredScene = { id: string; scene: Scene; etag: string };

export class SceneStore {
  readonly pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString, connectionTimeoutMillis: 5000 });
    this.pool.on("error", (error) => {
      console.error("Idle PostgreSQL connection failed.", error.name);
    });
  }

  async initialize(): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(79167, 1)");
      await client.query(`
        CREATE TABLE IF NOT EXISTS scenes (
          id text PRIMARY KEY,
          owner_id text NOT NULL,
          data jsonb NOT NULL,
          revision text NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now()
        )
      `);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }

  async create(ownerId: string, scene: Scene): Promise<StoredScene> {
    const id = randomUUID();
    const revision = randomUUID();
    await this.pool.query(
      "INSERT INTO scenes (id, owner_id, data, revision) VALUES ($1, $2, $3::jsonb, $4)",
      [id, ownerId, JSON.stringify(scene), revision],
    );
    return { id, scene, etag: `"${revision}"` };
  }

  async find(id: string): Promise<SceneRow | undefined> {
    const result = await this.pool.query<SceneRow>(
      'SELECT id, owner_id AS "ownerId", data, revision FROM scenes WHERE id = $1',
      [id],
    );
    return result.rows[0];
  }

  load(row: SceneRow): StoredScene {
    return { id: row.id, scene: migrateScene(row.data), etag: `"${row.revision}"` };
  }

  async save(
    id: string,
    ownerId: string,
    previousRevision: string,
    scene: Scene,
  ): Promise<StoredScene | undefined> {
    const revision = randomUUID();
    const result = await this.pool.query(
      `UPDATE scenes
       SET data = $4::jsonb, revision = $5, updated_at = now()
       WHERE id = $1 AND owner_id = $2 AND revision = $3
       RETURNING id`,
      [id, ownerId, previousRevision, JSON.stringify(scene), revision],
    );
    if (result.rowCount === 1) return { id, scene, etag: `"${revision}"` };
  }
}
