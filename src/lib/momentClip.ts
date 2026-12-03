import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import ffmpegStatic from "ffmpeg-static";

import { resolveClipBedPath } from "./clipBedLibrary.js";
import { env } from "../config/env.js";
import { canonicalYouTubeUrl } from "./youtube.js";

import {
  buildQuoteDrawtextFilter,
  buildSubtitlesFilter,
  normalizeCaptionStyle,
  type CaptionStyleId,
} from "./clipCaptionStyles.js";
import { writeClipSpeechCaptions } from "./clipCaptions.js";
import { resolveNaturalClipSpan } from "./momentClipSpan.js";
import { friendlyYtDlpError, ytDlpAuthArgs, ytDlpAuthStatus } from "./ytDlpAuth.js";

export type ClipAspectRatio = "reel" | "landscape" | "square";

export type ClipRenderStyle = {
  mixBed?: boolean;
  bedTrackId?: string | null;
  bedVolume?: number;
  /** @deprecated use aspectRatio */
  verticalReel?: boolean;
  aspectRatio?: ClipAspectRatio;
  overlayQuote?: boolean;
  quoteText?: string;
  /** Burn synced speech captions from the episode transcript. */
  burnCaptions?: boolean;
  captionStyle?: CaptionStyleId;
  /** Color words that appear in the moment quote (ASS inline). */
  highlightQuoteWords?: boolean;
  /** Multiplier for burned caption / quote text size (0.75–2.2, default 1.4). */
  captionScale?: number;
  captionPosX?: number;
  captionPosY?: number;
  quotePosX?: number;
  quotePosY?: number;
};

function resolveAspectRatio(style: ClipRenderStyle): ClipAspectRatio {
  if (style.aspectRatio) return style.aspectRatio;
  if (style.verticalReel === false) return "landscape";
  return "reel";
}

function aspectCropFilter(ratio: ClipAspectRatio): string {
  switch (ratio) {
    case "landscape":
      return "scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080";
    case "square":
      return "scale=1080:1080:force_original_aspect_ratio=increase,crop=1080:1080";
    default:
      return "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920";
  }
}

const bundledFfmpeg =
  typeof ffmpegStatic === "string" ? ffmpegStatic : null;

function resolveFfmpeg(): string {
  const fromEnv = process.env.PODVERDICT_FFMPEG?.trim();
  if (fromEnv) return fromEnv;
  if (bundledFfmpeg) return bundledFfmpeg;
  return "ffmpeg";
}

function resolveYtDlp(): string {
  const fromEnv = process.env.PODVERDICT_YT_DLP?.trim();
  if (fromEnv) return fromEnv;
  return "yt-dlp";
}

function subtitleFontFile(): string {
  if (process.platform === "darwin") {
    return "/System/Library/Fonts/Supplemental/Arial Bold.ttf";
  }
  return "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf";
}

function runProcess(
  command: string,
  args: string[],
  timeoutMs = 180_000,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`Clip render timed out after ${timeoutMs / 1000}s.`));
    }, timeoutMs);
    child.on("error", (err) => {
      clearTimeout(timer);
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        reject(
          new Error(
            `${command} not found. Install yt-dlp (brew install yt-dlp) or set PODVERDICT_YT_DLP.`,
          ),
        );
      } else {
        reject(err);
      }
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else {
        reject(
          new Error(
            stderr.trim().slice(-500) || `${command} exited (${code}).`,
          ),
        );
      }
    });
  });
}

async function findSegmentFile(dir: string): Promise<string> {
  const files = await fs.readdir(dir);
  const hit = files.find(
    (name) => name.startsWith("segment.") && !name.endsWith(".part"),
  );
  if (!hit) {
    throw new Error("Could not build this clip. Try again in a moment.");
  }
  return path.join(dir, hit);
}

async function clearSegmentFiles(workDir: string): Promise<void> {
  const files = await fs.readdir(workDir);
  await Promise.all(
    files
      .filter(
        (name) =>
          name.startsWith("segment.") || name.endsWith(".part"),
      )
      .map((name) => fs.rm(path.join(workDir, name), { force: true })),
  );
}

const YT_DLP_VIDEO_FORMATS = [
  "best[height<=720][acodec!=none]/b[height<=720]",
  "bv*[height<=720]+ba/b[height<=720]/b",
  "bv*[height<=1080]+ba/b[height<=1080]/b",
  "bv*+ba/b",
  "bestvideo[height<=720]+bestaudio/best[height<=720]/best",
] as const;

type ClipProbe = { video: boolean; audio: boolean };

async function probeClipFile(filePath: string): Promise<ClipProbe> {
  const ffmpeg = resolveFfmpeg();
  return new Promise((resolve) => {
    const child = spawn(ffmpeg, ["-hide_banner", "-i", filePath], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", () => resolve({ video: false, audio: false }));
    child.on("close", () => {
      resolve({
        video: /Stream #\d+:\d+.*\bVideo:/.test(stderr),
        audio: /Stream #\d+:\d+.*\bAudio:/.test(stderr),
      });
    });
  });
}

/** True when the file contains at least one video stream (not audio-only). */
export async function clipFileHasVideo(filePath: string): Promise<boolean> {
  return (await probeClipFile(filePath)).video;
}

export async function clipFileHasAudio(filePath: string): Promise<boolean> {
  return (await probeClipFile(filePath)).audio;
}

async function assertClipHasVideo(
  filePath: string,
  stage: string,
): Promise<void> {
  if (await clipFileHasVideo(filePath)) return;
  throw new Error(
    `Clip render produced no video (${stage}). Preview again — if it keeps happening, check yt-dlp and ffmpeg.`,
  );
}

async function assertClipHasAudio(
  filePath: string,
  stage: string,
): Promise<void> {
  if (await clipFileHasAudio(filePath)) return;
  throw new Error(
    `Clip render produced no audio (${stage}). Try preview again or disable background music and retry.`,
  );
}

async function downloadSectionVideo(
  ytDlp: string,
  url: string,
  section: string,
  outputTemplate: string,
  workDir: string,
): Promise<void> {
  const ffmpeg = resolveFfmpeg();
  const base = [
    url,
    ...ytDlpAuthArgs(),
    "--download-sections",
    section,
    "--force-keyframes-at-cuts",
    "--no-playlist",
    "--ffmpeg-location",
    ffmpeg,
    "--merge-output-format",
    "mp4",
    "--no-write-subs",
    "--no-embed-subs",
    "-o",
    outputTemplate,
  ];
  let lastError: Error | undefined;
  for (const format of YT_DLP_VIDEO_FORMATS) {
    await clearSegmentFiles(workDir);
    try {
      await runProcess(ytDlp, [...base, "-f", format]);
      const segment = await findSegmentFile(workDir);
      await assertClipHasVideo(segment, "YouTube segment");
      await assertClipHasAudio(segment, "YouTube segment");
      return;
    } catch (error) {
      lastError =
        error instanceof Error ? error : new Error(String(error ?? "failed"));
    }
  }
  throw friendlyYtDlpError(
    lastError ??
      new Error(
        "Could not download video for this segment. Try preview again in a moment.",
      ),
  );
}

async function applyVideoStyle(
  ffmpeg: string,
  clipPath: string,
  workDir: string,
  style: ClipRenderStyle,
  speechCaptionsPath: string | null,
): Promise<string> {
  const ratio = resolveAspectRatio(style);
  const out = path.join(workDir, "styled-video.mp4");
  const vf: string[] = [aspectCropFilter(ratio)];
  const captionStyle = normalizeCaptionStyle(style.captionStyle);
  const burnCaptions = style.burnCaptions !== false;
  if (burnCaptions && speechCaptionsPath) {
    vf.push(buildSubtitlesFilter(speechCaptionsPath, captionStyle, ratio));
  }
  if (style.overlayQuote && style.quoteText?.trim()) {
    const quotePath = path.join(workDir, "quote.txt");
    await fs.writeFile(quotePath, style.quoteText.trim().slice(0, 220), "utf8");
    const font = subtitleFontFile();
    vf.push(
      buildQuoteDrawtextFilter(
        captionStyle,
        ratio,
        font,
        quotePath,
        style.captionScale,
        style.quotePosY ?? 22,
        style.quotePosX ?? 50,
      ),
    );
  }

  const encodeStyled = async (filters: string[]) => {
    await runProcess(ffmpeg, [
      "-y",
      "-i",
      clipPath,
      "-sn",
      "-map",
      "0:v:0",
      "-map",
      "0:a:0?",
      "-vf",
      filters.join(","),
      "-c:v",
      "libx264",
      "-preset",
      "fast",
      "-crf",
      "23",
      "-c:a",
      "aac",
      "-b:a",
      "160k",
      "-ar",
      "48000",
      "-ac",
      "2",
      "-movflags",
      "+faststart",
      out,
    ]);
    await assertClipHasVideo(out, "styled export");
    await assertClipHasAudio(out, "styled export");
    return out;
  };

  try {
    return await encodeStyled(vf);
  } catch {
    const withoutSubs = vf.filter((f) => !f.startsWith("subtitles="));
    try {
      return await encodeStyled(withoutSubs);
    } catch {
      try {
        return await encodeStyled([aspectCropFilter(ratio)]);
      } catch {
        await assertClipHasVideo(clipPath, "source segment");
        return clipPath;
      }
    }
  }
}

async function mixBed(
  ffmpeg: string,
  clipPath: string,
  bedPath: string,
  workDir: string,
  volume: number,
): Promise<string> {
  const mixedMp4 = path.join(workDir, "podverdict-mixed.mp4");
  const vol = Math.min(0.45, Math.max(0.05, volume));

  await runProcess(ffmpeg, [
    "-y",
    "-i",
    clipPath,
    "-i",
    bedPath,
    "-filter_complex",
    `[0:a]aresample=48000,aformat=channel_layouts=stereo,volume=1[voice];[1:a]aresample=48000,aloop=loop=-1:size=2e+09,volume=${vol}[bed];[voice][bed]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[a]`,
    "-map",
    "0:v:0",
    "-map",
    "[a]",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-b:a",
    "160k",
    "-ar",
    "48000",
    "-movflags",
    "+faststart",
    "-shortest",
    mixedMp4,
  ]);
  await assertClipHasVideo(mixedMp4, "bed mix");
  await assertClipHasAudio(mixedMp4, "bed mix");
  return mixedMp4;
}

/** Re-mux for in-browser playback when bed mix was skipped or failed. */
async function ensureWebReadyAudio(
  ffmpeg: string,
  clipPath: string,
  workDir: string,
): Promise<string> {
  const out = path.join(workDir, "web-ready.mp4");
  await runProcess(ffmpeg, [
    "-y",
    "-i",
    clipPath,
    "-map",
    "0:v:0?",
    "-map",
    "0:a:0?",
    "-c:v",
    "copy",
    "-c:a",
    "aac",
    "-b:a",
    "160k",
    "-ar",
    "48000",
    "-ac",
    "2",
    "-movflags",
    "+faststart",
    out,
  ]);
  await assertClipHasVideo(out, "web export");
  await assertClipHasAudio(out, "web export");
  return out;
}

export type RenderedClip = {
  filePath: string;
  fileName: string;
  workDir: string;
};

export async function renderMomentClip(input: {
  videoId: string;
  timestampSeconds: number;
  quoteText: string;
  episodeDurationSeconds?: number;
  style?: ClipRenderStyle;
}): Promise<RenderedClip & { span: { durationSeconds: number } }> {
  const span = await resolveNaturalClipSpan({
    videoId: input.videoId,
    timestampSeconds: input.timestampSeconds,
    quoteText: input.quoteText,
    episodeDurationSeconds: input.episodeDurationSeconds,
  });
  const section = `*${span.startSeconds.toFixed(3)}-${span.endSeconds.toFixed(3)}`;
  const url = canonicalYouTubeUrl(input.videoId);
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), "pv-clip-"));
  const outputTemplate = path.join(workDir, "segment.%(ext)s");
  const ytDlp = resolveYtDlp();
  const style = input.style ?? {};

  await downloadSectionVideo(ytDlp, url, section, outputTemplate, workDir);

  let clipPath = await findSegmentFile(workDir);
  const ffmpeg = resolveFfmpeg();

  const speechCaptionsPath = await writeClipSpeechCaptions({
    videoId: input.videoId,
    span,
    workDir,
    quoteText: input.quoteText,
    captionStyle: style.captionStyle,
    aspectRatio: style.aspectRatio ?? resolveAspectRatio(style),
    highlightQuoteWords: style.highlightQuoteWords,
    captionScale: style.captionScale,
    captionPosX: style.captionPosX,
    captionPosY: style.captionPosY,
  });
  clipPath = await applyVideoStyle(
    ffmpeg,
    clipPath,
    workDir,
    style,
    speechCaptionsPath,
  );

  let bedMixed = false;
  if (style.mixBed) {
    const bedPath = await resolveClipBedPath(style.bedTrackId);
    if (!bedPath) {
      console.warn(
        "[podverdict] mixBed enabled but no bed track — add files to assets/clip-beds",
      );
    } else {
      try {
        await fs.access(bedPath);
        clipPath = await mixBed(
          ffmpeg,
          clipPath,
          bedPath,
          workDir,
          style.bedVolume ?? 0.14,
        );
        bedMixed = true;
      } catch (err) {
        console.warn("[podverdict] bed mix failed:", err);
      }
    }
  }

  if (!bedMixed) {
    clipPath = await ensureWebReadyAudio(ffmpeg, clipPath, workDir);
  }

  await assertClipHasVideo(clipPath, "final clip");
  await assertClipHasAudio(clipPath, "final clip");

  const ext = path.extname(clipPath) || ".mp4";
  const dur = Math.round(span.durationSeconds);
  const fileName = `podverdict-${input.videoId}-${input.timestampSeconds}-${dur}s${ext}`;
  return { filePath: clipPath, fileName, workDir, span };
}

export async function clipExportStatus() {
  const { listClipBedTracks, clipBedsDirectory } = await import(
    "./clipBedLibrary.js"
  );
  const beds = await listClipBedTracks();
  const ytAuth = await ytDlpAuthStatus();
  return {
    ffmpegBundled: Boolean(bundledFfmpeg),
    bedAudioConfigured: Boolean(env.clipBedAudioPath.trim()),
    bedsDir: clipBedsDirectory(),
    bedTrackCount: beds.length,
    ytDlpPath: resolveYtDlp(),
    youtubeCookiesConfigured: ytAuth.configured,
  };
}