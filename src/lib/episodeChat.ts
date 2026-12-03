import { GoogleGenAI } from "@google/genai";

import type { EpisodeRecord } from "./types.js";
import { formatTimestamp } from "./youtube.js";

export type ChatTurn = {
  role: "user" | "assistant";
  content: string;
};

function geminiClient(apiKey: string) {
  return new GoogleGenAI({ apiKey });
}

function buildEpisodeDossier(episode: EpisodeRecord): string {
  const { analysis } = episode;
  const claimsBlock =
    analysis.claims.length > 0
      ? analysis.claims
          .map(
            (claim) =>
              `[${claim.formattedTime}] ${claim.verdict} (${claim.speaker}): ${claim.claimText}\nExplanation: ${claim.explanation}`,
          )
          .join("\n\n")
      : "No claims in dossier.";

  const chaptersBlock = analysis.skipToGoldChapters
    .map((ch) => `${ch.formattedTime} — ${ch.title}: ${ch.summary}`)
    .join("\n");

  const tm = analysis.transcriptMoments;
  const momentsBlock =
    tm?.source === "captions"
      ? [
          tm.lineOfTheDay
            ? `Line of the day [${tm.lineOfTheDay.formattedTime}]: "${tm.lineOfTheDay.text}"`
            : null,
          tm.keyMoments?.length
            ? `Key moments:\n${tm.keyMoments.map((m) => `[${m.formattedTime}] ${m.text}`).join("\n")}`
            : null,
          tm.lighterMoments?.length
            ? `Lighter moments:\n${tm.lighterMoments.map((m) => `[${m.formattedTime}] ${m.text}`).join("\n")}`
            : null,
        ]
          .filter(Boolean)
          .join("\n")
      : null;

  return [
    `Title: ${episode.title}`,
    `Channel: ${episode.channelName}`,
    `URL: ${episode.youtubeUrl}`,
    `Duration: ${formatTimestamp(episode.durationSeconds)}`,
    analysis.publishedAt ? `Published: ${analysis.publishedAt}` : null,
    analysis.freshnessLabel ? `Freshness: ${analysis.freshnessLabel}` : null,
    `Headline: ${analysis.seoHeadline}`,
    `Verdict: ${analysis.editorialVerdict}`,
    `Credibility: ${analysis.credibilityScore}/100`,
    `Signal/noise: ${analysis.signalToNoiseScore}/100`,
    analysis.topic ? `Topic: ${analysis.topic}` : null,
    analysis.showName ? `Show: ${analysis.showName}` : null,
    analysis.format ? `Format: ${analysis.format}` : null,
    analysis.audience ? `Audience: ${analysis.audience}` : null,
    analysis.speakers?.length
      ? `Speakers: ${analysis.speakers.map((s) => `${s.name} (${s.role})${s.note ? ` — ${s.note}` : ""}`).join("; ")}`
      : null,
    analysis.keyThemes?.length
      ? `Themes: ${analysis.keyThemes.join("; ")}`
      : null,
    analysis.whyListen ? `Why listen: ${analysis.whyListen}` : null,
    analysis.whoShouldSkip ? `Who should skip: ${analysis.whoShouldSkip}` : null,
    `Skip intro until: ${formatTimestamp(analysis.skipIntroUntilSeconds)}`,
    `Estimated time saved: ${analysis.timeSavedMinutes} min`,
    momentsBlock ? `\nTranscript highlights:\n${momentsBlock}` : null,
    `\nListening guide (chapters):\n${chaptersBlock}`,
    `\nClaims ledger:\n${claimsBlock}`,
    `\nEditor's article (excerpt):\n${analysis.seoArticleMarkdown.slice(0, 8000)}`,
  ]
    .filter(Boolean)
    .join("\n");
}

export async function chatAboutEpisode(
  apiKey: string,
  episode: EpisodeRecord,
  message: string,
  history: ChatTurn[] = [],
): Promise<string> {
  const ai = geminiClient(apiKey);
  const model =
    process.env.PODVERDICT_GEMINI_MODEL ||
    process.env.GEMINI_MODEL ||
    "gemini-3.8-flash";

  const systemInstruction = `You are PodVerdict's episode assistant on the scorecard page. Answer questions about this YouTube podcast/video using ONLY the dossier below. You have not watched the full recording—only the public analysis PodVerdict already generated.

Rules:
- Be concise and conversational (2–6 sentences unless the user asks for depth).
- When relevant, cite timestamps in M:SS or H:MM:SS so listeners can jump in the video.
- Distinguish Verified, Nuanced, Disputed, and Unverified claims; do not upgrade verdicts.
- If the dossier lacks an answer, say so plainly and suggest what to listen for or verify externally.
- Never invent direct quotes from the episode or speakers.

DOSSIER:
${buildEpisodeDossier(episode)}`;

  const contents: Array<{
    role: "user" | "model";
    parts: Array<{ text: string }>;
  }> = [];

  for (const turn of history.slice(-12)) {
    contents.push({
      role: turn.role === "assistant" ? "model" : "user",
      parts: [{ text: turn.content }],
    });
  }
  contents.push({ role: "user", parts: [{ text: message }] });

  const response = await ai.models.generateContent({
    model,
    contents,
    config: {
      systemInstruction,
      temperature: 0.35,
    },
  });

  const text = response.text?.trim();
  if (!text) {
    throw new Error("Gemini returned an empty reply.");
  }
  return text;
}