import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { ClipRenderStyle, RenderedClip } from "./momentClip.js";
import {
  clipFileHasAudio,
  clipFileHasVideo,
  renderMomentClip,
} from "./momentClip.js";

const CACHE_ROOT = path.join(os.tmpdir(), "pv-clip-cache");
const TTL_MS = 2 * 60 * 60 * 1000;
const MAX_ENTRIES = 24;

type CacheMeta = {
  key: string;
  filePath: string;
  fileName: string;
  createdAt: number;
  durationSeconds?: number;
};

type RenderInput = {
  videoId: string;
  timestampSeconds: number;
  quoteText: string;
  episodeDurationSeconds?: number;
  style?: ClipRenderStyle;
};

function cacheKey(input: RenderInput): string {
  const style = input.style ?? {};
  const payload = JSON.stringify({
    v: input.videoId,
    t: input.timestampSeconds,
    q: (input.quoteText ?? "").trim().slice(0, 400),
    s: {
      mixBed: Boolean(style.mixBed),
      bedTrackId: style.bedTrackId ?? null,
      bedVolume: style.bedVolume ?? 0.14,
      aspectRatio:
        style.aspectRatio ?? (style.verticalReel === false ? "landscape" : "reel"),
      overlayQuote: Boolean(style.overlayQuote),
      burnCaptions: style.burnCaptions !== false,
      captionStyle: style.captionStyle ?? "classic",
      highlightQuoteWords: style.highlightQuoteWords !== false,
      captionScale: style.captionScale ?? 1.4,
      captionPosX: style.captionPosX ?? 50,
      captionPosY: style.captionPosY ?? 88,
      quotePosX: style.quotePosX ?? 50,
      quotePosY: style.quotePosY ?? 22,
      quote: (style.quoteText ?? "").trim(),
    },
  });
  return createHash("sha256").update(payload).digest("hex").slice(0, 40);
}

async function readMeta(): Promise<CacheMeta[]> {
  const metaPath = path.join(CACHE_ROOT, "index.json");
  try {
    const raw = await fs.readFile(metaPath, "utf8");
    const parsed = JSON.parse(raw) as CacheMeta[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeMeta(entries: CacheMeta[]): Promise<void> {
  await fs.mkdir(CACHE_ROOT, { recursive: true });
  await fs.writeFile(
    path.join(CACHE_ROOT, "index.json"),
    JSON.stringify(entries, null, 2),
    "utf8",
  );
}

async function prune(entries: CacheMeta[]): Promise<CacheMeta[]> {
  const now = Date.now();
  const alive: CacheMeta[] = [];
  for (const row of entries) {
    const expired = now - row.createdAt > TTL_MS;
    let missing = false;
    try {
      await fs.access(row.filePath);
    } catch {
      missing = true;
    }
    if (expired || missing) {
      await fs.rm(row.filePath, { force: true }).catch(() => undefined);
    } else {
      alive.push(row);
    }
  }
  while (alive.length > MAX_ENTRIES) {
    const drop = alive.shift();
    if (drop) await fs.rm(drop.filePath, { force: true }).catch(() => undefined);
  }
  return alive;
}

export type CachedRenderedClip = RenderedClip & {
  fromCache: boolean;
  span: { durationSeconds: number };
};

export async function getOrRenderMomentClip(
  input: RenderInput,
): Promise<CachedRenderedClip> {
  const key = cacheKey(input);
  let entries = await prune(await readMeta());
  const hit = entries.find((e) => e.key === key);
  if (hit) {
    const cacheOk =
      (await clipFileHasVideo(hit.filePath).catch(() => false)) === true &&
      (await clipFileHasAudio(hit.filePath).catch(() => false)) === true;
    if (cacheOk) {
      hit.createdAt = Date.now();
      entries = entries.filter((e) => e.key !== key);
      entries.push(hit);
      await writeMeta(entries);
      return {
        filePath: hit.filePath,
        fileName: hit.fileName,
        workDir: "",
        fromCache: true,
        span: {
          durationSeconds: hit.durationSeconds ?? 0,
        },
      };
    }
    await fs.rm(hit.filePath, { force: true }).catch(() => undefined);
    entries = entries.filter((e) => e.key !== key);
    await writeMeta(entries);
  }

  const rendered = await renderMomentClip(input);
  await fs.mkdir(CACHE_ROOT, { recursive: true });
  const ext = path.extname(rendered.filePath) || ".mp4";
  const cachedPath = path.join(CACHE_ROOT, `${key}${ext}`);
  await fs.copyFile(rendered.filePath, cachedPath);
  await fs.rm(rendered.workDir, { recursive: true, force: true }).catch(
    () => undefined,
  );

  const row: CacheMeta = {
    key,
    filePath: cachedPath,
    fileName: rendered.fileName,
    createdAt: Date.now(),
    durationSeconds: rendered.span.durationSeconds,
  };
  entries.push(row);
  entries = await prune(entries);
  await writeMeta(entries);

  return {
    filePath: cachedPath,
    fileName: rendered.fileName,
    workDir: "",
    fromCache: false,
    span: rendered.span,
  };
}