import { fetchTranscript } from "youtube-transcript";

import { canonicalYouTubeUrl } from "./youtube.js";

export type TranscriptCue = {
  timestampSeconds: number;
  text: string;
};

type CaptionTrack = {
  baseUrl: string;
  languageCode: string;
  kind: string | null;
};

function decodeJsonString(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    return raw.replace(/\\u0026/g, "&").replace(/\\\//g, "/").replace(/\\"/g, '"');
  }
}

function extractCaptionTracks(html: string): CaptionTrack[] {
  const index = html.indexOf('"captionTracks"');
  if (index === -1) return [];
  const slice = html.slice(index, index + 250_000);
  const tracks: CaptionTrack[] = [];
  const seen = new Set<string>();
  const langPattern = /"languageCode":"([^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = langPattern.exec(slice)) !== null) {
    const windowStart = Math.max(0, match.index - 1500);
    const window = slice.slice(windowStart, match.index + 80);
    const urlMatch = window.match(/"baseUrl":"((?:\\.|[^"\\])*)"/);
    if (!urlMatch) continue;
    const baseUrl = decodeJsonString(urlMatch[1]);
    const languageCode = match[1];
    const key = `${languageCode}:${baseUrl.slice(0, 80)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const kindMatch = window.match(/"kind":"([^"]+)"/);
    tracks.push({
      baseUrl,
      languageCode,
      kind: kindMatch?.[1] ?? null,
    });
    if (tracks.length >= 40) break;
  }
  return tracks;
}

function pickCaptionTrack(
  tracks: CaptionTrack[],
  prefer: string[],
): CaptionTrack | null {
  if (tracks.length === 0) return null;
  const score = (track: CaptionTrack): number => {
    const langIndex = prefer.findIndex(
      (p) =>
        track.languageCode === p ||
        track.languageCode.startsWith(`${p}-`),
    );
    const langScore = langIndex === -1 ? 10 : langIndex;
    const asrPenalty = track.kind === "asr" ? 3 : 0;
    return langScore + asrPenalty;
  };
  return [...tracks].sort((a, b) => score(a) - score(b))[0] ?? null;
}

function parseJson3Transcript(raw: string): TranscriptCue[] {
  const json = JSON.parse(raw) as {
    events?: {
      tStartMs?: number;
      segs?: { utf8?: string }[];
    }[];
  };
  const cues: TranscriptCue[] = [];
  for (const event of json.events ?? []) {
    const text = (event.segs ?? [])
      .map((s) => s.utf8 ?? "")
      .join("")
      .replace(/\n/g, " ")
      .trim();
    if (!text || text === "\n") continue;
    const timestampSeconds = Math.floor((event.tStartMs ?? 0) / 1000);
    cues.push({ timestampSeconds, text });
  }
  return cues;
}

function parseSrv3Transcript(xml: string): TranscriptCue[] {
  const cues: TranscriptCue[] = [];
  const pattern =
    /<text start="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml)) !== null) {
    const timestampSeconds = Math.floor(Number(match[1]));
    const text = match[2]
      .replace(/<[^>]+>/g, "")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .trim();
    if (!text) continue;
    cues.push({ timestampSeconds, text });
  }
  return cues;
}

async function fetchWatchHtml(videoId: string): Promise<string> {
  const youtubeUrl = canonicalYouTubeUrl(videoId);
  const response = await fetch(youtubeUrl, {
    headers: {
      "Accept-Language": "en-US,en;q=0.9",
      "User-Agent":
        "Mozilla/5.0 (compatible; PodVerdictBot/1.0; +https://localhost)",
    },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) return "";
  return response.text();
}

export type CaptionFetchResult = {
  cues: TranscriptCue[];
  languageCode: string;
} | {
  ok: false;
  error: string;
};

async function fetchViaTranscriptLibrary(
  videoId: string,
  languages: string[],
): Promise<CaptionFetchResult | null> {
  const tried = new Set<string>();
  const queue = [
    ...languages,
    "en",
    "en-US",
    "en-GB",
    "hi",
    "es",
    undefined as string | undefined,
  ];
  let lastError = "";

  for (const lang of queue) {
    const key = lang ?? "*";
    if (tried.has(key)) continue;
    tried.add(key);
    try {
      const rows = await fetchTranscript(
        videoId,
        lang ? { lang } : undefined,
      );
      if (rows.length < 3) {
        lastError = `Transcript too short (${rows.length} lines).`;
        continue;
      }
      const cues: TranscriptCue[] = rows
        .map((row) => ({
          timestampSeconds: Math.floor(row.offset / 1000),
          text: row.text.replace(/\s+/g, " ").trim(),
        }))
        .filter((c) => c.text.length > 0);
      if (cues.length < 3) continue;
      const languageCode = rows[0]?.lang ?? lang ?? "unknown";
      return { cues, languageCode };
    } catch (err) {
      lastError =
        err instanceof Error
          ? err.message.replace(/^\[YoutubeTranscript\]\s*🚨\s*/, "")
          : "Transcript fetch failed.";
      continue;
    }
  }
  return { ok: false, error: lastError || "Couldn't load a transcript for this video." };
}

export async function fetchYouTubeCaptionTranscript(
  videoId: string,
  options?: { languages?: string[] },
): Promise<
  | { cues: TranscriptCue[]; languageCode: string; error?: undefined }
  | { cues?: undefined; languageCode?: undefined; error: string }
> {
  const prefer = options?.languages ?? ["en", "en-US", "en-GB"];
  const viaLib = await fetchViaTranscriptLibrary(videoId, prefer);
  if (viaLib && "cues" in viaLib) {
    return viaLib;
  }
  if (viaLib && "error" in viaLib) {
    return { error: viaLib.error };
  }

  const html = await fetchWatchHtml(videoId);
  if (!html) {
    return { error: "Could not load YouTube page." };
  }
  const tracks = extractCaptionTracks(html);
  const track = pickCaptionTrack(tracks, prefer);
  if (!track) {
    return { error: "No transcript available for this video." };
  }

  const captionUrl = new URL(track.baseUrl);
  captionUrl.searchParams.set("fmt", "json3");

  const response = await fetch(captionUrl.toString(), {
    headers: {
      Referer: "https://www.youtube.com/",
      "User-Agent":
        "Mozilla/5.0 (compatible; PodVerdictBot/1.0; +https://localhost)",
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    return { error: `Transcript download failed (${response.status}).` };
  }
  const raw = await response.text();

  let cues: TranscriptCue[] = [];
  try {
    cues = parseJson3Transcript(raw);
  } catch {
    cues = parseSrv3Transcript(raw);
  }
  if (cues.length === 0) {
    return {
      error:
        "Transcript came back empty. Try again in a moment.",
    };
  }
  return { cues, languageCode: track.languageCode };
}

function buildTranscriptBlock(
  cues: TranscriptCue[],
  maxChars: number,
): string {
  const lines: string[] = [];
  let total = 0;
  for (const cue of cues) {
    const minutes = Math.floor(cue.timestampSeconds / 60);
    const seconds = cue.timestampSeconds % 60;
    const stamp = `${minutes}:${String(seconds).padStart(2, "0")}`;
    const line = `[${stamp}] ${cue.text}`;
    if (total + line.length > maxChars) break;
    lines.push(line);
    total += line.length + 1;
  }
  return lines.join("\n");
}

/** Fit long podcasts into a Gemini-safe transcript sample (no recursion). */
export function compactTranscriptForModel(
  cues: TranscriptCue[],
  maxChars = 36_000,
): string {
  if (cues.length === 0) return "";

  let block = buildTranscriptBlock(cues, maxChars);
  if (block.length >= maxChars * 0.5 && block.length <= maxChars) {
    return block;
  }

  const cap = 700;
  if (cues.length > cap) {
    const step = Math.ceil(cues.length / cap);
    const thinned = cues.filter((_, index) => index % step === 0);
    block = buildTranscriptBlock(thinned, maxChars);
    if (block.length >= maxChars * 0.45) return block;
  }

  const duration = cues[cues.length - 1]?.timestampSeconds ?? 0;
  const windowSeconds = Math.min(15 * 60, Math.max(Math.floor(duration / 4), 480));
  const starts = [0, Math.max(0, Math.floor(duration / 2 - windowSeconds / 2)), Math.max(0, duration - windowSeconds)];
  const picked: TranscriptCue[] = [];
  const seen = new Set<number>();
  for (const start of starts) {
    const end = start + windowSeconds;
    for (const cue of cues) {
      if (cue.timestampSeconds < start || cue.timestampSeconds > end) continue;
      if (seen.has(cue.timestampSeconds)) continue;
      seen.add(cue.timestampSeconds);
      picked.push(cue);
      if (picked.length >= cap) break;
    }
    if (picked.length >= cap) break;
  }

  const sample = picked.length > 0 ? picked : cues.slice(0, cap);
  const step = sample.length > cap ? Math.ceil(sample.length / cap) : 1;
  const finalCues =
    step > 1 ? sample.filter((_, index) => index % step === 0) : sample;
  return buildTranscriptBlock(finalCues, maxChars);
}

export function transcriptPlainText(cues: TranscriptCue[]): string {
  return cues
    .map((c) => c.text)
    .join(" ")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export function quoteInTranscript(quote: string, plain: string): boolean {
  const normalized = quote.replace(/\s+/g, " ").trim().toLowerCase();
  if (normalized.length < 8) return false;
  if (plain.includes(normalized)) return true;
  const shortened = normalized.slice(0, Math.min(normalized.length, 120));
  return plain.includes(shortened);
}