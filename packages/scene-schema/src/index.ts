import { z } from "zod/v4";

// TODO(CONFIRM): See README.md for the proposed version and wire encodings.
export const CURRENT_SCHEMA_VERSION = 1;

const IdSchema = z.string().min(1);
const ScalarSchema = z.number().finite();
const UnitIntervalSchema = ScalarSchema.min(0).max(1);
const ColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const Vec3Schema = z
  .tuple([ScalarSchema, ScalarSchema, ScalarSchema])
  .meta({ minItems: 3, maxItems: 3 });

// Keep the v3 rule for this own JSON key: validate its value before the record omits it.
function snapshotRecord<ValueSchema extends z.ZodType>(valueSchema: ValueSchema) {
  return z.preprocess(
    (input, context) => {
      if (
        typeof input === "object" &&
        input !== null &&
        Object.prototype.propertyIsEnumerable.call(input, "__proto__")
      ) {
        const result = valueSchema.safeParse(Reflect.get(input, "__proto__"));
        if (!result.success) {
          for (const issue of result.error.issues) {
            context.addIssue({ ...issue, path: ["__proto__", ...issue.path] });
          }
        }
      }
      return input;
    },
    z.record(z.string(), valueSchema),
  );
}

export const PrimitiveTypeSchema = z.enum([
  "box",
  "sphere",
  "cylinder",
  "cone",
  "pyramid",
  "torus",
  "capsule",
  "hemisphere",
  "wedge",
  "plane",
]);

export const TransformSchema = z
  .object({ position: Vec3Schema, rotation: Vec3Schema, scale: Vec3Schema })
  .strict();

const PrimitiveSchema = z
  .object({ type: PrimitiveTypeSchema, params: snapshotRecord(ScalarSchema) })
  .strict();

const SharedObjectFields = {
  id: IdSchema,
  name: z.string(),
  parent: IdSchema.optional(),
  transform: TransformSchema,
  materialId: IdSchema.optional(),
  visible: z.boolean(),
  locked: z.boolean(),
};

export const SceneObjectSchema = z.discriminatedUnion("kind", [
  z
    .object({ ...SharedObjectFields, kind: z.literal("primitive"), primitive: PrimitiveSchema })
    .strict(),
  z.object({ ...SharedObjectFields, kind: z.literal("group") }).strict(),
  z.object({ ...SharedObjectFields, kind: z.literal("imported") }).strict(),
]);

export const LightTypeSchema = z.enum(["directional", "point", "spot", "area"]);

export const LightSchema = z
  .object({
    id: IdSchema,
    name: z.string(),
    type: LightTypeSchema,
    role: z.enum(["key", "fill", "rim"]).optional(),
    intensity: ScalarSchema.nonnegative(),
    temperatureKelvin: ScalarSchema.positive(),
    position: Vec3Schema,
    azimuthDegrees: ScalarSchema.optional(),
    elevationDegrees: ScalarSchema.optional(),
    castShadow: z.boolean(),
  })
  .strict();

export const MaterialSchema = z.discriminatedUnion("mode", [
  z
    .object({
      id: IdSchema,
      name: z.string(),
      mode: z.literal("mono"),
      color: ColorSchema,
      valueStep: z.number().int().min(0).max(10),
    })
    .strict(),
  z
    .object({
      id: IdSchema,
      name: z.string(),
      mode: z.literal("full"),
      baseColor: ColorSchema,
      roughness: UnitIntervalSchema,
      metalness: UnitIntervalSchema,
      emissive: ColorSchema,
      opacity: UnitIntervalSchema,
      textureAssetId: IdSchema.optional(),
    })
    .strict(),
]);

export const CameraPoseSchema = z
  .object({
    position: Vec3Schema,
    target: Vec3Schema,
    focalLengthMm: ScalarSchema.positive(),
  })
  .strict();

export const CameraSchema = CameraPoseSchema.extend({ id: IdSchema, name: z.string() });

export const CameraSetSchema = z
  .object({
    bookmarks: z.array(CameraSchema).max(8),
    activeCameraId: IdSchema.optional(),
  })
  .strict();

const BackgroundSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("solid"), color: ColorSchema }).strict(),
  z
    .object({ kind: z.literal("gradient"), topColor: ColorSchema, bottomColor: ColorSchema })
    .strict(),
]);

export const EnvironmentSchema = z
  .object({
    bg: BackgroundSchema,
    hdri: z.string().min(1).optional(),
    fog: z.object({ color: ColorSchema, density: ScalarSchema.nonnegative() }).strict().optional(),
    ground: z.object({ enabled: z.boolean() }).strict(),
  })
  .strict();

export const RenderSettingsSchema = z
  .object({
    mode: z.enum(["mono", "full"]),
    shadow: z.enum(["soft", "hard"]),
    exposure: ScalarSchema,
  })
  .strict();

export const TimelineSchema = snapshotRecord(z.never());

export const SceneSchema = z
  .object({
    schemaVersion: z.literal(CURRENT_SCHEMA_VERSION),
    meta: z
      .object({
        title: z.string(),
        theme: z
          .object({
            type: z.enum(["adjective", "verb", "zodiac", "mood", "time", "custom"]),
            value: z.string(),
          })
          .strict()
          .optional(),
      })
      .strict(),
    objects: snapshotRecord(SceneObjectSchema),
    rootOrder: z.array(IdSchema),
    lights: snapshotRecord(LightSchema),
    materials: snapshotRecord(MaterialSchema),
    cameras: z.object({ landscape: CameraSetSchema, portrait: CameraSetSchema }).strict(),
    environment: EnvironmentSchema,
    renderSettings: RenderSettingsSchema,
    animation: TimelineSchema.optional(),
  })
  .strict();

/** Generates the JSON encoding of the current scene snapshot draft. */
export function createSceneJsonSchema() {
  return z.toJSONSchema(SceneSchema, { target: "draft-2020-12", io: "output" });
}

export type PrimitiveType = z.infer<typeof PrimitiveTypeSchema>;
export type Transform = z.infer<typeof TransformSchema>;
export type SceneObject = z.infer<typeof SceneObjectSchema>;
export type LightType = z.infer<typeof LightTypeSchema>;
export type Light = z.infer<typeof LightSchema>;
export type Material = z.infer<typeof MaterialSchema>;
export type CameraPose = z.infer<typeof CameraPoseSchema>;
export type Camera = z.infer<typeof CameraSchema>;
export type CameraSet = z.infer<typeof CameraSetSchema>;
export type Environment = z.infer<typeof EnvironmentSchema>;
export type RenderSettings = z.infer<typeof RenderSettingsSchema>;
export type Timeline = z.infer<typeof TimelineSchema>;
export type Scene = z.infer<typeof SceneSchema>;

const VersionEnvelopeSchema = z.object({
  schemaVersion: z.number().positive().refine(Number.isInteger),
});
type Migration = (snapshot: unknown) => unknown;
const migrations = new Map<number, Migration>();

export function migrateScene(snapshot: unknown): Scene {
  let candidate = snapshot;
  let { schemaVersion } = VersionEnvelopeSchema.parse(candidate);

  if (schemaVersion > CURRENT_SCHEMA_VERSION) {
    throw new RangeError(`Unsupported future scene schema version ${schemaVersion}`);
  }

  while (schemaVersion < CURRENT_SCHEMA_VERSION) {
    const migrate = migrations.get(schemaVersion);
    if (!migrate) {
      throw new RangeError(`Missing migration for scene schema version ${schemaVersion}`);
    }

    candidate = migrate(candidate);
    const nextVersion = VersionEnvelopeSchema.parse(candidate).schemaVersion;
    if (nextVersion !== schemaVersion + 1) {
      throw new RangeError(
        `Scene migration from version ${schemaVersion} must advance one version`,
      );
    }
    schemaVersion = nextVersion;
  }

  return SceneSchema.parse(candidate);
}
