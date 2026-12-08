import { describe, expect, it } from "vitest";
import { parseSnapshot } from "./protocol.ts";

describe("protocol v0.3 snapshot passthrough", () => {
  it("preserves visibility, projection, light direction and material parameters", () => {
    const parsed = parseSnapshot({
      sessionId: "11111111-1111-4111-8111-111111111111",
      attemptId: "22222222-2222-4222-8222-222222222222",
      templateId: "light",
      templateVersion: 1,
      capturedAt: "2026-11-24T02:30:00Z",
      objects: {
        "key-light": { location: [-1, -1, 2], rotationQuaternion: [1, 0, 0, 0], scale: [1, 1, 1] },
        "camera-main": { location: [0, -2, 1], rotationQuaternion: [1, 0, 0, 0], scale: [1, 1, 1] },
      },
      cameras: {
        "camera-main": {
          lens: 50,
          sensorWidth: 36,
          aspect: 1.5,
          projection: { type: "PERSP", min: [-0.36, -0.24], max: [0.36, 0.24] },
          dof: { enabled: true, focus: "middle", aperture: 2.8 },
        },
      },
      lights: {
        "key-light": {
          type: "AREA",
          energy: 40,
          color: [1, 0.9, 0.8],
          size: 0.6,
          location: [-1, -1, 2],
          direction: [0.4, 0.4, -0.82],
        },
        "fill-light": { type: "POINT", energy: 20, color: [1, 1, 1], size: 0.2 },
      },
      viewport: "ORTHO",
      viewportRotation: [1, 0, 0, 0],
      viewportCardinal: "front",
      orthographicSubjectVisible: false,
      cameraAlignDeg: 2.5,
      studioObservation: {
        objects: [{ role: "shape-cone", name: "圆锥" }],
        selectedRole: "shape-cone",
        wallRightVisible: false,
      },
      outside: [{
        name: "方块",
        location: [0, -0.36, 0.275],
        dimensions: [0.50, 0.12, 0.55],
        bounds: { min: [-0.25, -0.42, 0], max: [0.25, -0.30, 0.55] },
        renderVisible: true,
      }],
      added: [
        {
          name: "LampRod",
          primitive: "cylinder",
          role: "lamp-rod",
          parent: "lamp-base",
          renderVisible: false,
          location: [0, -0.12, 0.13],
          tableLocation: [0, -0.12, 0.13],
          rotationDeg: [0, 0, 0],
          dimensions: [0.03, 0.03, 0.2],
          bounds: { min: [-0.015, -0.135, 0.03], max: [0.015, -0.105, 0.23] },
          tableBounds: { min: [-0.015, -0.135, 0.03], max: [0.015, -0.105, 0.23] },
          mesh: {
            vertexCount: 64,
            faceCount: 34,
            profile: Array(17).fill(0.015),
            bevelled: false,
            leftSpine: false,
            recessedRim: true,
            smooth: true,
          },
          material: { value: 0.25, roughness: 0.7, metallic: 0.9, transmission: 0.85 },
          edges: [
            [
              [0, 0, 0],
              [1, 0, 0],
            ],
          ],
        },
      ],
    });

    expect(parsed.lights?.["key-light"]?.type).toBe("AREA");
    expect(parsed.lights?.["key-light"]?.direction).toEqual([0.4, 0.4, -0.82]);
    expect(parsed.lights?.["fill-light"]?.energy).toBe(20);
    expect(parsed.viewport).toBe("ORTHO");
    expect(parsed.viewportCardinal).toBe("front");
    expect(parsed.orthographicSubjectVisible).toBe(false);
    expect(parsed.studioObservation).toEqual({
      objects: [{ role: "shape-cone", name: "圆锥" }],
      selectedRole: "shape-cone",
      wallRightVisible: false,
    });
    expect(parsed.cameraAlignDeg).toBe(2.5);
    expect(parsed.outside?.[0]).toMatchObject({ bounds: { min: [-0.25, -0.42, 0] }, renderVisible: true });
    expect(parsed.cameras?.["camera-main"]?.projection).toEqual({
      type: "PERSP", min: [-0.36, -0.24], max: [0.36, 0.24],
    });
    expect(parsed.cameras?.["camera-main"]?.dof).toEqual({
      enabled: true,
      focus: "middle",
      aperture: 2.8,
    });
    expect(parsed.added?.[0]?.parent).toBe("lamp-base");
    expect(parsed.added?.[0]?.renderVisible).toBe(false);
    expect(parsed.added?.[0]?.mesh?.smooth).toBe(true);
    expect(parsed.added?.[0]?.mesh?.leftSpine).toBe(false);
    expect(parsed.added?.[0]?.mesh?.recessedRim).toBe(true);
    expect(parsed.added?.[0]?.material?.transmission).toBe(0.85);
    expect(parsed.added?.[0]?.edges).toHaveLength(1);
    expect(parsed.added?.[0]?.tableBounds?.max[2]).toBe(0.23);
  });
});
