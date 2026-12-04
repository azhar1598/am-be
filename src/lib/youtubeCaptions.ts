import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { fetchTranscript } from "youtube-transcript";

import { canonicalYouTubeUrl } from "./youtube.js";
import {
  friendlyYtDlpError,
  isYtDlpRateLimited,
  youtubeRateLimitUserMessage,
  ytDlpAuthArgs,
} from "./ytDlpAuth.js";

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

function resolveYtDlp(): string {
  return process.env.PODVERDICT_YT_DLP?.trim() || "yt-dlp";
}

function ytDlpFailureMessage(stderr: string, exitCode: number | null): Error {
  const errorLine = stderr.match(/^ERROR:\s*(.+)$/m)?.[1]?.trim();
  const compact =
    errorLine ||
    stderr
      .split("\n")
      .map((line) => line.trim())
      .find(
        (line) =>
          line.length > 0 &&
          !line.startsWith("Usage:") &&
          !line.startsWith("yt-dlp [") &&
          !line.startsWith("Options:"),
      ) ||
    `yt-dlp exited ${exitCode ?? "unknown"}`;
  return friendlyYtDlpError(new Error(compact));
}

function runYtDlp(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(resolveYtDlp(), args, {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", (err) => reject(err));
    child.on("close", (code) => {
      if (code !== 0) {
        reject(ytDlpFailureMessage(stderr, code));
        return;
      }
      resolve();
    });
  });
}

function parseVttTranscript(raw: string): TranscriptCue[] {
  const cues: TranscriptCue[] = [];
  const blocks = raw.replace(/\r/g, "").split(/\n\n+/);
  const timePattern =
    /^(?<h>\d{1,2}):(?<m>\d{2}):(?<s>\d{2})[.,](?<ms>\d{3})\s*-->\s*(?<h2>\d{1,2}):(?<m2>\d{2}):(?<s2>\d{2})[.,](?<ms2>\d{3})/;
  const timePatternShort =
    /^(?<m>\d{1,2}):(?<s>\d{2})[.,](?<ms>\d{3})\s*-->\s*(?<m2>\d{1,2}):(?<s2>\d{2})[.,](?<ms2>\d{3})/;

  const toSeconds = (h: number, m: number, s: number, ms: number) =>
    h * 3600 + m * 60 + s + ms / 1000;

  for (const block of blocks) {
    const lines = block.split("\n").map((line) => line.trim());
    const timeLine = lines.find((line) => line.includes("-->"));
    if (!timeLine) continue;
    let startSec = 0;
    const longMatch = timePattern.exec(timeLine);
    if (longMatch?.groups) {
      startSec = toSeconds(
        Number(longMatch.groups.h),
        Number(longMatch.groups.m),
        Number(longMatch.groups.s),
        Number(longMatch.groups.ms),
      );
    } else {
      const shortMatch = timePatternShort.exec(timeLine);
      if (!shortMatch?.groups) continue;
      startSec = toSeconds(
        0,
        Number(shortMatch.groups.m),
        Number(shortMatch.groups.s),
        Number(shortMatch.groups.ms),
      );
    }
    const text = lines
      .filter((line) => line && !line.includes("-->") && !/^\d+$/.test(line))
      .join(" ")
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) continue;
    cues.push({
      timestampSeconds: Math.floor(startSec),
      text,
    });
  }
  return cues;
}

function parseSubtitleFile(
  fileName: string,
  raw: string,
): TranscriptCue[] | null {
  const lower = fileName.toLowerCase();
  try {
    if (lower.endsWith(".json3")) return parseJson3Transcript(raw);
    if (lower.endsWith(".srv3") || lower.endsWith(".xml")) {
      return parseSrv3Transcript(raw);
    }
    if (lower.endsWith(".vtt")) return parseVttTranscript(raw);
  } catch {
    return null;
  }
  return null;
}

async function fetchViaYtDlpSubtitles(
  videoId: string,
  prefer: string[],
): Promise<CaptionFetchResult | null> {
  const url = canonicalYouTubeUrl(videoId);
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "pv-subs-"));
  const subLangs = prefer.length
    ? [...new Set([...prefer, "en", "en-US", "en-GB"])].join(",")
    : "en.*,en";
  const outTemplate = path.join(tmpDir, videoId);

  const ytDlpArgs = [
    "--skip-download",
    "--write-auto-subs",
    "--write-subs",
    "--sub-langs",
    subLangs,
    "--sub-format",
    "json3/srv3/vtt/best",
    "-o",
    outTemplate,
    ...ytDlpAuthArgs(),
    url,
  ];

  try {
    await runYtDlp(ytDlpArgs);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { ok: false, error: message };
  }

  try {
    const files = await fs.readdir(tmpDir);
    const subFiles = files
      .filter(
        (name) =>
          name.includes(videoId) &&
          /\.(?:json3|srv3|vtt)$/i.test(name),
      )
      .sort((a, b) => {
        const score = (name: string) => {
          if (/\.en(?:-[A-Za-z]+)?\.(?:json3|srv3|vtt)$/i.test(name)) return 0;
          if (/\.en[.-]/i.test(name)) return 1;
          return 2;
        };
        return score(a) - score(b);
      });
    for (const fileName of subFiles) {
      const raw = await fs.readFile(path.join(tmpDir, fileName), "utf8");
      const cues = parseSubtitleFile(fileName, raw);
      if (!cues || cues.length < 3) continue;
      const langMatch = fileName.match(
        /\.([a-z]{2}(?:-[A-Za-z]+)?)\.(?:json3|srv3|vtt)$/i,
      );
      return {
        cues,
        languageCode: langMatch?.[1] ?? "en",
      };
    }
    return {
      ok: false,
      error:
        "No subtitle file from yt-dlp. The video may have no captions, or YouTube blocked the server.",
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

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

function transcriptGiveUpEarly(reason: string): { error: string } | null {
  if (isYtDlpRateLimited(reason)) {
    return { error: youtubeRateLimitUserMessage };
  }
  if (/blocked|bot check|cookies/i.test(reason)) {
    return { error: reason };
  }
  return null;
}

function joinTranscriptErrors(primary: string, secondary: string): string {
  if (isYtDlpRateLimited(primary) || isYtDlpRateLimited(secondary)) {
    return youtubeRateLimitUserMessage;
  }
  if (primary.trim() === secondary.trim()) return primary;
  return `${primary} ${secondary}`;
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
  const libError =
    viaLib && "error" in viaLib ? viaLib.error : "Transcript library failed.";
  const libGiveUp = transcriptGiveUpEarly(libError);
  if (libGiveUp) return libGiveUp;

  const viaDlpEarly = await fetchViaYtDlpSubtitles(videoId, prefer);
  if (viaDlpEarly && "cues" in viaDlpEarly) {
    return viaDlpEarly;
  }
  const dlpEarlyError =
    viaDlpEarly && "error" in viaDlpEarly
      ? viaDlpEarly.error
      : "yt-dlp subtitle fetch failed.";
  const dlpGiveUp = transcriptGiveUpEarly(dlpEarlyError);
  if (dlpGiveUp) return dlpGiveUp;

  const html = await fetchWatchHtml(videoId);
  if (!html) {
    return {
      error: joinTranscriptErrors(
        "Could not load YouTube page.",
        dlpEarlyError,
      ),
    };
  }
  const tracks = extractCaptionTracks(html);
  const track = pickCaptionTrack(tracks, prefer);
  if (!track) {
    return {
      error: joinTranscriptErrors(
        `No transcript available (${libError}).`,
        dlpEarlyError,
      ),
    };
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
    if (response.status === 429) {
      return { error: youtubeRateLimitUserMessage };
    }
    return {
      error: joinTranscriptErrors(
        `Transcript download failed (${response.status}).`,
        dlpEarlyError,
      ),
    };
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
      error: joinTranscriptErrors("Transcript came back empty.", dlpEarlyError),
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