
import { GoogleGenAI } from "@google/genai";

import { sanitizeAnalysisPayload } from "./sanitizeAnalysis.js";
import { episodeAnalysisSchema, type EpisodeAnalysis } from "./types.js";
import type { YouTubeLinkDetails } from "./youtube.js";
import { formatTimestamp } from "./youtube.js";

function geminiClient(apiKey: string) {
  return new GoogleGenAI({ apiKey });
}

function parseAnalysisText(text: string): EpisodeAnalysis {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fenced?.[1]?.trim() || text.trim();
  const json = JSON.parse(raw) as unknown;
  return episodeAnalysisSchema.parse(sanitizeAnalysisPayload(json));
}

function buildMetadataPrompt(details: YouTubeLinkDetails): string {
  const durationLabel = details.durationSeconds
    ? `${details.durationSeconds}s (${formatTimestamp(details.durationSeconds)})`
    : "unknown";

  return `You are building a rich public dossier for a YouTube podcast/video link from PAGE METADATA + web search ONLY.

Do NOT watch or analyze video frames/audio. Do NOT invent precise spoken quotes from a viewing.
Use title, description, channel, keywords, and Google Search about this public episode.

YouTube URL: ${details.youtubeUrl}
Video ID: ${details.videoId}
Title: ${details.title}
Channel: ${details.channelName}
Duration: ${durationLabel}
Keywords: ${details.keywords.join(", ") || "none"}
Published: ${details.publishedAt || "unknown"}
Category: ${details.youtubeCategory || "unknown"}
Captions available: ${details.hasCaptions ? details.captionLanguages.join(", ") : "none detected"}
Channel reach: ${details.channelReachLabel || "unknown"}
Live / replay: ${details.isLiveRecording ? "live or live-style recording" : "standard upload"}
YouTube chapter markers: ${
    details.officialChapters.length > 0
      ? details.officialChapters
          .map(
            (c) =>
              `${formatTimestamp(c.timestampSeconds)} ${c.title}`,
          )
          .join(" | ")
      : "none on page"
  }
Description timestamps: ${
    details.descriptionChapters.length > 0
      ? details.descriptionChapters
          .map(
            (c) =>
              `${formatTimestamp(c.timestampSeconds)} ${c.title}`,
          )
          .join(" | ")
      : "none parsed"
  }
Description:
${details.description || "(no description available)"}

Extract as much useful listening intelligence as public info allows:
- topic / thesis of the episode
- show or podcast name (if any)
- format (interview, solo, panel, debate, documentary, other)
- intended audience
- speakers with roles (host/guest/speaker/narrator/unknown)
- key themes
- why someone should listen
- who should skip it
- language
- duration (prefer provided duration)
- rough talk-time split if host/guest are known
- chapters from description timestamps when available
- a few high-level topical claims/themes (not fake verbatim quotes); mark Unverified when unsure

Return ONLY a valid JSON object (no markdown fences) with ALL of these fields:
- seoHeadline (string)
- editorialVerdict (string: crisp overview of what this is and whether it's worth attention)
- durationSeconds (integer; use ${details.durationSeconds ?? "best public estimate"})
- credibilityScore (integer 0-100; confidence in the public-info picture)
- signalToNoiseScore (integer 0-100; expected substance from topic/speakers/description)
- timeSavedMinutes (integer)
- skipIntroUntilSeconds (integer; 0 if unknown)
- hostTalkPercentage (number)
- guestTalkPercentage (number; host+guest ≈ 100)
- topic (string)
- showName (string)
- format ("interview"|"solo"|"panel"|"debate"|"documentary"|"other")
- audience (string)
- speakers: array of { name, role, note? } (1-8)
- keyThemes: string array (3-8), each a short label (max ~12 words, under 120 characters)
- whyListen (string)
- whoShouldSkip (string)
- language (string)
- skipToGoldChapters: 1-5 items { timestampSeconds, formattedTime, title, summary }. Prefer real description timestamps; otherwise one overview chapter at 0s.
- claims: up to 8 items { timestampSeconds, formattedTime, speaker, claimText, verdict (Verified|Nuanced|Disputed|Unverified), explanation, sources:[{title,url}] }. Use empty sources [] when unknown.
- seoArticleMarkdown: longer magazine-style article with ## / ### headings covering:
  ## What this episode is
  ## Speakers
  ## Key themes
  ## Who it's for
  ## Listening notes
  No top-level #. No HTML.`;
}

/**
 * Describe a YouTube link from metadata + search (no video file / frame sampling).
 */
export async function analyzeYouTubeWithGemini(
  apiKey: string,
  details: YouTubeLinkDetails,
): Promise<EpisodeAnalysis> {
  const ai = geminiClient(apiKey);
  const model =
    process.env.PODVERDICT_GEMINI_MODEL ||
    process.env.GEMINI_MODEL ||
    "gemini-3.8-flash";

  console.log(
    `[podverdict] metadata-only generateContent model=${model} videoId=${details.videoId}`,
  );

  const response = await ai.models.generateContent({
    model,
    contents: [
      {
        role: "user",
        parts: [{ text: buildMetadataPrompt(details) }],
      },
    ],
    config: {
      tools: [{ googleSearch: {} }],
      temperature: 0.2,
    },
  });

  const text = response.text?.trim();
  if (!text) {
    throw new Error("Gemini returned an empty analysis.");
  }
  console.log(`[podverdict] metadata analysis finished chars=${text.length}`);

  const analysis = parseAnalysisText(text);
  if (details.durationSeconds && details.durationSeconds > 0) {
    return {
      ...analysis,
      durationSeconds: details.durationSeconds,
    };
  }
  return analysis;
}

export function isQuotaError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("429") ||
    message.includes("RESOURCE_EXHAUSTED") ||
    message.toLowerCase().includes("exceeded your current quota") ||
    message.toLowerCase().includes("rate limit")
  );
}
