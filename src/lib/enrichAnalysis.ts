import {
  episodeAnalysisSchema,
  type EpisodeAnalysis,
} from "./types.js";
import type { YouTubeChapterMarker, YouTubeLinkDetails } from "./youtube.js";
import { formatTimestamp } from "./youtube.js";

function closestSummary(
  chapters: EpisodeAnalysis["skipToGoldChapters"],
  timestampSeconds: number,
): string | null {
  let best: (typeof chapters)[number] | null = null;
  let bestDelta = Infinity;
  for (const chapter of chapters) {
    const delta = Math.abs(chapter.timestampSeconds - timestampSeconds);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = chapter;
    }
  }
  return bestDelta <= 45 ? (best?.summary ?? null) : null;
}

function markersToChapters(
  markers: YouTubeChapterMarker[],
  geminiChapters: EpisodeAnalysis["skipToGoldChapters"],
  source: "youtube" | "description",
): EpisodeAnalysis["skipToGoldChapters"] {
  const summaryHint =
    source === "youtube"
      ? "From YouTube's public chapter markers."
      : "From timestamps in the video description.";

  return markers.slice(0, 8).map((marker) => {
    const summary =
      closestSummary(geminiChapters, marker.timestampSeconds) ?? summaryHint;
    return {
      timestampSeconds: marker.timestampSeconds,
      formattedTime: formatTimestamp(marker.timestampSeconds),
      title: marker.title,
      summary,
    };
  });
}

function freshnessLabel(publishedAt: string | null): string | undefined {
  if (!publishedAt) return undefined;
  const published = Date.parse(publishedAt);
  if (!Number.isFinite(published)) return undefined;
  const ageDays = Math.floor((Date.now() - published) / (1000 * 60 * 60 * 24));
  if (ageDays < 0) return "Not yet published";
  if (ageDays <= 30) return "Fresh drop — verify fast-moving claims";
  if (ageDays <= 365) return "Recent upload";
  if (ageDays <= 3 * 365) return "A few years old — spot-check names and stats";
  return "Archive — treat figures and news hooks as dated";
}

export function enrichEpisodeAnalysis(
  analysis: EpisodeAnalysis,
  details: YouTubeLinkDetails,
): EpisodeAnalysis {
  let chapterSource: EpisodeAnalysis["chapterSource"] = "inferred";
  let skipToGoldChapters = analysis.skipToGoldChapters;

  if (details.officialChapters.length >= 2) {
    chapterSource = "youtube";
    skipToGoldChapters = markersToChapters(
      details.officialChapters,
      analysis.skipToGoldChapters,
      "youtube",
    );
  } else if (details.descriptionChapters.length >= 2) {
    chapterSource = "description";
    skipToGoldChapters = markersToChapters(
      details.descriptionChapters,
      analysis.skipToGoldChapters,
      "description",
    );
  }

  const enriched = {
    ...analysis,
    durationSeconds:
      details.durationSeconds && details.durationSeconds > 0
        ? details.durationSeconds
        : analysis.durationSeconds,
    publishedAt: details.publishedAt ?? undefined,
    freshnessLabel: freshnessLabel(details.publishedAt),
    youtubeCategory: details.youtubeCategory ?? undefined,
    hasCaptions: details.hasCaptions,
    captionLanguages:
      details.captionLanguages.length > 0
        ? details.captionLanguages
        : undefined,
    channelReachLabel: details.channelReachLabel ?? undefined,
    isLiveRecording: details.isLiveRecording,
    chapterSource,
    skipToGoldChapters,
  };

  return episodeAnalysisSchema.parse(enriched);
}