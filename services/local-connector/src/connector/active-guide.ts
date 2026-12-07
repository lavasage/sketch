import { randomUUID } from "node:crypto";
import { asBody, fail } from "../protocol.ts";
import type { ConnectorContext } from "./types.ts";

export interface ActiveGuide {
  unitTitle: string;
  stepNumber: number;
  totalSteps: number;
  title: string;
  brief: string;
  tips: string[];
  demoCaption?: string;
  styleLabel?: string;
}

export interface ActiveGuideUpdate {
  revision: string;
  guide: ActiveGuide;
}

function guideText(value: unknown, maxLength: number): string {
  if (typeof value !== "string" || value.length > maxLength || !value.trim()) {
    fail(400, "invalid_request", "本步指导的文字缺失或过长。");
  }
  return value.trim().replace(/\s+/gu, " ");
}

export function setActiveGuide(ctx: ConnectorContext, value: unknown): void {
  const body = asBody(value);
  const { stepNumber, totalSteps, tips } = body;
  if (typeof stepNumber !== "number" || typeof totalSteps !== "number" ||
      !Number.isInteger(stepNumber) || !Number.isInteger(totalSteps) ||
      stepNumber < 1 || stepNumber > totalSteps || totalSteps > 50 ||
      !Array.isArray(tips) || tips.length < 1 || tips.length > 8) {
    fail(400, "invalid_request", "本步指导的步数或操作要点不正确。");
  }
  const guide: ActiveGuide = {
    unitTitle: guideText(body.unitTitle, 80),
    stepNumber,
    totalSteps,
    title: guideText(body.title, 120),
    brief: guideText(body.brief, 240),
    tips: tips.map(tip => guideText(tip, 360)),
    ...(body.demoCaption === undefined ? {} : { demoCaption: guideText(body.demoCaption, 240) }),
    ...(body.styleLabel === undefined ? {} : { styleLabel: guideText(body.styleLabel, 80) }),
  };
  if (JSON.stringify(ctx.activeGuide?.guide) !== JSON.stringify(guide)) {
    ctx.activeGuide = { revision: randomUUID(), guide };
  }
}

/** Piggyback only changed guidance, including a clear after reset or connector restart. */
export function guideDelta(update: ActiveGuideUpdate | undefined, known: unknown) {
  const revision = update?.revision ?? "0";
  if (typeof known !== "string" || known === revision) return {};
  return { activeGuideRevision: revision, activeGuide: update?.guide ?? null };
}
