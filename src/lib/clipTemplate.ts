import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { z } from "zod";

import { CAPTION_STYLE_IDS } from "./clipCaptionStyles.js";

const aspectRatioSchema = z.enum(["reel", "landscape", "square"]);
const captionStyleSchema = z.enum(CAPTION_STYLE_IDS);

export const clipTemplateSchema = z.object({
  mixBed: z.boolean(),
  bedTrackId: z.string().max(120).nullable(),
  bedVolume: z.number().min(0.05).max(0.45),
  aspectRatio: aspectRatioSchema,
  overlayQuote: z.boolean(),
  burnCaptions: z.boolean().optional(),
  captionStyle: captionStyleSchema.optional(),
  highlightQuoteWords: z.boolean().optional(),
  captionScale: z.number().min(0.75).max(2.2).optional(),
  /** 0–100, horizontal center of speech captions in frame. */
  captionPosX: z.number().min(0).max(100).optional(),
  captionPosY: z.number().min(0).max(100).optional(),
  quotePosX: z.number().min(0).max(100).optional(),
  quotePosY: z.number().min(0).max(100).optional(),
  verticalReel: z.boolean().optional(),
});

export type ClipTemplate = z.infer<typeof clipTemplateSchema>;

export const DEFAULT_CLIP_TEMPLATE: ClipTemplate = {
  mixBed: true,
  bedTrackId: null,
  bedVolume: 0.2,
  aspectRatio: "reel",
  overlayQuote: false,
  burnCaptions: true,
  captionStyle: "classic",
  highlightQuoteWords: true,
  captionScale: 1.4,
  captionPosX: 50,
  captionPosY: 88,
  quotePosX: 50,
  quotePosY: 22,
};

function templatePath(): string {
  const root = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "..",
    "data",
  );
  return path.join(root, "clip-template.json");
}

function migrateTemplate(raw: unknown): ClipTemplate {
  const parsed = clipTemplateSchema.safeParse(raw);
  if (parsed.success) {
    return parsed.data;
  }
  const legacy = raw as {
    verticalReel?: boolean;
    mixBed?: boolean;
    bedTrackId?: string | null;
    bedVolume?: number;
    overlayQuote?: boolean;
    burnCaptions?: boolean;
    captionStyle?: string;
    highlightQuoteWords?: boolean;
    captionScale?: number;
    captionPosX?: number;
    captionPosY?: number;
    quotePosX?: number;
    quotePosY?: number;
  };
  return {
    ...DEFAULT_CLIP_TEMPLATE,
    mixBed: legacy.mixBed ?? DEFAULT_CLIP_TEMPLATE.mixBed,
    bedTrackId: legacy.bedTrackId ?? null,
    bedVolume: legacy.bedVolume ?? 0.14,
    aspectRatio:
      legacy.verticalReel === false ? "landscape" : "reel",
    overlayQuote: legacy.overlayQuote ?? false,
    burnCaptions: legacy.burnCaptions ?? true,
    captionStyle: captionStyleSchema.safeParse(legacy.captionStyle).success
      ? (legacy.captionStyle as z.infer<typeof captionStyleSchema>)
      : "classic",
    highlightQuoteWords: legacy.highlightQuoteWords ?? true,
    captionScale:
      typeof legacy.captionScale === "number"
        ? legacy.captionScale
        : DEFAULT_CLIP_TEMPLATE.captionScale,
    captionPosX: legacy.captionPosX ?? DEFAULT_CLIP_TEMPLATE.captionPosX,
    captionPosY: legacy.captionPosY ?? DEFAULT_CLIP_TEMPLATE.captionPosY,
    quotePosX: legacy.quotePosX ?? DEFAULT_CLIP_TEMPLATE.quotePosX,
    quotePosY: legacy.quotePosY ?? DEFAULT_CLIP_TEMPLATE.quotePosY,
  };
}

export async function readClipTemplate(): Promise<ClipTemplate> {
  try {
    const raw = await fs.readFile(templatePath(), "utf8");
    return migrateTemplate(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_CLIP_TEMPLATE };
  }
}

export async function writeClipTemplate(
  input: unknown,
): Promise<ClipTemplate | { error: string }> {
  const parsed = clipTemplateSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid template." };
  }
  const file = templatePath();
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(parsed.data, null, 2), "utf8");
  return parsed.data;
}
