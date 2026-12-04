import { GoogleGenAI } from "@google/genai";
import { z } from "zod";

import {
  compactTranscriptForModel,
  fetchYouTubeCaptionTranscript,
  quoteInTranscript,
  transcriptPlainText,
  type TranscriptCue,
} from "./youtubeCaptions.js";
import { formatTimestamp } from "./youtube.js";
import type {
  EpisodeAnalysis,
  EpisodeMoment,
  TranscriptMoments,
} from "./types.js";
import type { YouTubeLinkDetails } from "./youtube.js";

const momentSchema = z.object({
  timestampSeconds: z.number().int().nonnegative(),
  label: z.enum(["lineOfTheDay", "keyMoment", "lighterMoment"]),
  text: z.string().min(8).max(480),
  speaker: z.string().max(120).optional(),
  whyItMatters: z.string().max(280).optional(),
});

const extractSchema = z.object({
  lineOfTheDay: momentSchema.optional(),
  keyMoments: z.array(momentSchema).max(4).optional(),
  lighterMoments: z.array(momentSchema).max(4).optional(),
});

function geminiClient(apiKey: string) {
  return new GoogleGenAI({ apiKey });
}

function parseJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fenced?.[1]?.trim() || text.trim();
  return JSON.parse(raw) as unknown;
}

function nearestCue(
  cues: TranscriptCue[],
  timestampSeconds: number,
): TranscriptCue | null {
  let best: TranscriptCue | null = null;
  let delta = Infinity;
  for (const cue of cues) {
    const d = Math.abs(cue.timestampSeconds - timestampSeconds);
    if (d < delta) {
      delta = d;
      best = cue;
    }
  }
  return delta <= 90 ? best : null;
}

function normalizeMoments(
  parsed: z.infer<typeof extractSchema>,
  cues: TranscriptCue[],
  plain: string,
): TranscriptMoments {
  const stamp = (seconds: number) => ({
    timestampSeconds: seconds,
    formattedTime: formatTimestamp(seconds),
  });

  const cleanOne = (item: z.infer<typeof momentSchema>): EpisodeMoment | null => {
    if (!quoteInTranscript(item.text, plain)) return null;
    const cue = nearestCue(cues, item.timestampSeconds);
    const ts = cue?.timestampSeconds ?? item.timestampSeconds;
    return {
      ...stamp(ts),
      label: item.label,
      text: item.text.trim(),
      speaker: item.speaker?.trim() || undefined,
      whyItMatters: item.whyItMatters?.trim() || undefined,
    };
  };

  const keyMoments =
    parsed.keyMoments
      ?.map(cleanOne)
      .filter((m): m is NonNullable<typeof m> => m != null) ?? [];
  const lighterMoments =
    parsed.lighterMoments
      ?.map(cleanOne)
      .filter((m): m is NonNullable<typeof m> => m != null) ?? [];
  const line =
    parsed.lineOfTheDay && quoteInTranscript(parsed.lineOfTheDay.text, plain)
      ? cleanOne({ ...parsed.lineOfTheDay, label: "lineOfTheDay" })
      : null;

  if (!line && keyMoments.length === 0 && lighterMoments.length === 0) {
    return { source: "captions", unavailableReason: "no_verified_quotes" };
  }

  return {
    source: "captions",
    lineOfTheDay: line ?? undefined,
    keyMoments: keyMoments.length ? keyMoments : undefined,
    lighterMoments: lighterMoments.length ? lighterMoments : undefined,
  };
}

export async function extractTranscriptMoments(
  apiKey: string,
  details: YouTubeLinkDetails,
): Promise<TranscriptMoments | null> {
  // Metadata scrape often misses auto-generated subs; always try to download.
  const langs = [...(details.captionLanguages ?? [])];
  const transcript = await fetchYouTubeCaptionTranscript(details.videoId, {
    languages: langs.length > 0 ? langs : undefined,
  });
  if ("error" in transcript && transcript.error) {
    return {
      source: "unavailable",
      unavailableReason: "captions_not_downloaded",
      unavailableDetail: transcript.error,
    };
  }
  if (!transcript.cues || transcript.cues.length < 3) {
    return {
      source: "unavailable",
      unavailableReason: "captions_not_downloaded",
      unavailableDetail: "Transcript was empty.",
    };
  }

  const plain = transcriptPlainText(transcript.cues);
  const block = compactTranscriptForModel(transcript.cues);
  const model =
    process.env.PODVERDICT_GEMINI_MODEL ||
    process.env.GEMINI_MODEL ||
    "gemini-3.8-flash";

  const prompt = `You extract shareable moments from a YouTube TRANSCRIPT. Every "text" field MUST be an exact contiguous substring from the transcript (minor whitespace ok). Do NOT paraphrase.

Video: "${details.title}" by ${details.channelName}

TRANSCRIPT (timestamps are [M:SS] or [MM:SS]):
${block}

Return ONLY valid JSON (no markdown):
{
  "lineOfTheDay": { "timestampSeconds": number, "label": "lineOfTheDay", "text": string, "speaker"?: string, "whyItMatters"?: string },
  "keyMoments": [ up to 4 items with label "keyMoment" — insight, turn, or punchy idea ],
  "lighterMoments": [ up to 4 items with label "lighterMoment" — humor, warmth, surprise ]
}

Rules:
- lineOfTheDay: one short quote (under 220 chars) people would repost.
- keyMoments / lighterMoments: distinct timestamps, spread across the episode when possible.
- timestampSeconds must align with the nearest line in the transcript.
- If nothing fits, return empty arrays and omit lineOfTheDay.`;

  const ai = geminiClient(apiKey);
  const response = await ai.models.generateContent({
    model,
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    config: { temperature: 0.15 },
  });

  const text = response.text?.trim();
  if (!text) {
    return {
      source: "unavailable",
      unavailableReason: "extraction_empty",
    };
  }

  try {
    const parsed = extractSchema.parse(parseJson(text));
    const moments = normalizeMoments(parsed, transcript.cues, plain);
    return {
      ...moments,
      captionLanguage: transcript.languageCode,
    };
  } catch {
    return {
      source: "unavailable",
      unavailableReason: "extraction_parse_failed",
    };
  }
}

export function transcriptMomentsUserMessage(
  moments: TranscriptMoments | undefined,
): string {
  if (!moments) return "Nothing came back — try again.";
  if (moments.source === "captions") {
    const count =
      (moments.lineOfTheDay ? 1 : 0) +
      (moments.keyMoments?.length ?? 0) +
      (moments.lighterMoments?.length ?? 0);
    if (count > 0) {
      return `Found ${count} moment${count === 1 ? "" : "s"} — see below.`;
    }
    return "We couldn't verify any quotes for this video.";
  }
  const reason = moments.unavailableReason ?? "unknown";
  const labels: Record<string, string> = {
    no_captions_on_video: "This video doesn't have a transcript we can use.",
    captions_not_downloaded:
      moments.unavailableDetail ??
      "Couldn't download the transcript. Install yt-dlp and set PODVERDICT_YT_DLP_COOKIES_FROM_BROWSER=chrome in backend/.env if YouTube blocks the server.",
    extraction_empty: "Gemini returned no moments.",
    extraction_parse_failed: "Could not parse the moments response.",
    no_verified_quotes: "No quotes matched closely enough to show.",
    extraction_failed:
      moments.unavailableDetail ??
      "Something went wrong while finding moments. Try again.",
  };
  return labels[reason] ?? "Lines & moments aren't available for this video.";
}

export async function attachTranscriptMoments(
  apiKey: string,
  analysis: EpisodeAnalysis,
  details: YouTubeLinkDetails,
): Promise<EpisodeAnalysis> {
  try {
    const moments = await extractTranscriptMoments(apiKey, details);
    if (!moments) return analysis;
    return { ...analysis, transcriptMoments: moments };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Extraction failed.";
    console.warn("[podverdict] transcript moments skipped:", message);
    return {
      ...analysis,
      transcriptMoments: {
        source: "unavailable",
        unavailableReason: "extraction_failed",
        unavailableDetail: message,
      },
    };
  }
}