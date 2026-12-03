import fs from "node:fs/promises";
import path from "node:path";

import { env } from "../config/env.js";
import { clipBedsDirectory, listClipBedTracks } from "./clipBedLibrary.js";

const API_BASE =
  "https://92g9yktme1.execute-api.us-east-1.amazonaws.com/prod";
const DEFAULT_PUBLIC_KEY = "dA5Wd0nQe08lvUDeiudst6CSjMPTpeqr1nNAsfOD";
const META_FILE = "pixabay-beds-meta.json";

type PixabayTrack = {
  id: number;
  name: string;
  audio_url: string;
  page_url: string;
  attribution: string;
  duration_seconds: number;
  is_ai_generated?: boolean;
  youtube_content_id?: boolean;
};

type PixabaySearchResponse = {
  tracks?: PixabayTrack[];
  total?: number;
};

export type PixabayBedMeta = Record<
  string,
  {
    label: string;
    attribution: string;
    pageUrl: string;
    pixabayId: number;
    importedAt: string;
  }
>;

export type TrendingBedsSyncResult = {
  added: string[];
  skipped: number;
  errors: string[];
  totalBeds: number;
};

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
}

function resolveApiKey(): string {
  const fromEnv = env.pixabayMusicApiKey.trim();
  return fromEnv || DEFAULT_PUBLIC_KEY;
}

async function searchPixabay(params: {
  q?: string;
  order: "latest" | "editors_choice" | "relevant";
  page?: number;
}): Promise<PixabayTrack[]> {
  const url = new URL(`${API_BASE}/v1/search`);
  url.searchParams.set("order", params.order);
  url.searchParams.set("duration", "30-120");
  url.searchParams.set("content", "human");
  url.searchParams.set("page", String(params.page ?? 1));
  if (params.q?.trim()) url.searchParams.set("q", params.q.trim());

  const response = await fetch(url, {
    headers: { "x-api-key": resolveApiKey() },
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(
      `Pixabay music search failed (${response.status}): ${text.slice(0, 200)}`,
    );
  }
  const data = (await response.json()) as PixabaySearchResponse;
  return data.tracks ?? [];
}

async function readBedMeta(dir: string): Promise<PixabayBedMeta> {
  try {
    const raw = await fs.readFile(path.join(dir, META_FILE), "utf8");
    return JSON.parse(raw) as PixabayBedMeta;
  } catch {
    return {};
  }
}

async function writeBedMeta(dir: string, meta: PixabayBedMeta): Promise<void> {
  await fs.writeFile(
    path.join(dir, META_FILE),
    JSON.stringify(meta, null, 2),
    "utf8",
  );
}

function bedFilenameForTrack(track: PixabayTrack): string {
  return `pixabay-${track.id}-${slugify(track.name) || "track"}.mp3`;
}

const TRENDING_SEARCHES: { q?: string; order: "latest" | "editors_choice" }[] = [
  { order: "editors_choice" },
  { order: "latest", q: "lofi" },
  { order: "latest", q: "podcast background" },
  { order: "latest", q: "vlog" },
  { order: "latest", q: "cinematic ambient" },
  { order: "latest", q: "chill hop" },
];

/**
 * Downloads royalty-free Pixabay music (editor's choice + trending-style queries).
 * Files land in clip-beds; attribution stored in pixabay-beds-meta.json.
 */
export async function syncTrendingClipBeds(options?: {
  maxTracks?: number;
  maxPerSearch?: number;
}): Promise<TrendingBedsSyncResult> {
  const maxTracks = Math.min(24, Math.max(1, options?.maxTracks ?? 12));
  const maxPerSearch = Math.min(8, Math.max(1, options?.maxPerSearch ?? 3));
  const dir = clipBedsDirectory();
  await fs.mkdir(dir, { recursive: true });

  const meta = await readBedMeta(dir);
  const existingNames = new Set(await fs.readdir(dir).catch(() => []));
  const seenIds = new Set(
    Object.values(meta).map((row) => row.pixabayId),
  );

  const candidates: PixabayTrack[] = [];
  const errors: string[] = [];

  for (const search of TRENDING_SEARCHES) {
    if (candidates.length >= maxTracks * 2) break;
    try {
      const tracks = await searchPixabay(search);
      let taken = 0;
      for (const track of tracks) {
        if (taken >= maxPerSearch) break;
        if (!track.audio_url?.trim()) continue;
        if (track.is_ai_generated) continue;
        if (seenIds.has(track.id)) continue;
        seenIds.add(track.id);
        candidates.push(track);
        taken += 1;
      }
    } catch (error) {
      errors.push(
        error instanceof Error ? error.message : "Pixabay search failed.",
      );
    }
  }

  const added: string[] = [];
  let skipped = 0;

  for (const track of candidates) {
    if (added.length >= maxTracks) break;
    const filename = bedFilenameForTrack(track);
    const dest = path.join(dir, filename);
    if (existingNames.has(filename)) {
      skipped += 1;
      continue;
    }

    try {
      const audioRes = await fetch(track.audio_url, {
        signal: AbortSignal.timeout(90_000),
      });
      if (!audioRes.ok) {
        errors.push(`Download failed for ${track.name} (${audioRes.status}).`);
        continue;
      }
      const buffer = Buffer.from(await audioRes.arrayBuffer());
      if (buffer.length < 8_000) {
        errors.push(`Download too small for ${track.name}.`);
        continue;
      }
      await fs.writeFile(dest, buffer);

      const id = filename.replace(/\.mp3$/i, "");
      meta[id] = {
        label: `${track.name} (Pixabay)`,
        attribution: track.attribution,
        pageUrl: track.page_url,
        pixabayId: track.id,
        importedAt: new Date().toISOString(),
      };
      added.push(filename);
      existingNames.add(filename);
    } catch (error) {
      errors.push(
        `${track.name}: ${
          error instanceof Error ? error.message : "download failed"
        }`,
      );
    }
  }

  if (added.length > 0) {
    await writeBedMeta(dir, meta);
  }

  const beds = await listClipBedTracks();
  return {
    added,
    skipped,
    errors,
    totalBeds: beds.length,
  };
}

export async function loadPixabayBedMeta(): Promise<PixabayBedMeta> {
  return readBedMeta(clipBedsDirectory());
}