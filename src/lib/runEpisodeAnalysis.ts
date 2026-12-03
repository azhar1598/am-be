import { env } from "../config/env.js";
import {
  getEpisodeByVideoId,
  incrementEpisodeChecks,
  saveEpisode,
} from "./db.js";
import { enrichEpisodeAnalysis } from "./enrichAnalysis.js";
import { attachTranscriptMoments } from "./transcriptMoments.js";
import {
  analyzeYouTubeWithGemini,
  isQuotaError,
} from "./geminiAnalysis.js";
import { episodeSlug, fetchYouTubeLinkDetails } from "./youtube.js";

export type RunEpisodeAnalysisResult =
  | { ok: true; slug: string; cached: boolean; episodeUrl: string }
  | { ok: false; code?: string; message: string };

export async function runEpisodeAnalysis(
  videoId: string,
  options?: { geminiApiKey?: string; skipRateLimit?: boolean },
): Promise<RunEpisodeAnalysisResult> {
  void options?.skipRateLimit;
  const apiKey = (options?.geminiApiKey || env.geminiApiKey).trim();
  if (!apiKey) {
    return {
      ok: false,
      code: "KEY_REQUIRED",
      message: "Set GEMINI_API_KEY on the backend to analyze new videos.",
    };
  }

  const cached = await getEpisodeByVideoId(videoId);
  if (cached) {
    await incrementEpisodeChecks(videoId);
    return {
      ok: true,
      slug: cached.slug,
      cached: true,
      episodeUrl: `/episode/${cached.slug}`,
    };
  }

  try {
    const details = await fetchYouTubeLinkDetails(videoId);
    const rawAnalysis = await analyzeYouTubeWithGemini(apiKey, details);
    const enriched = enrichEpisodeAnalysis(rawAnalysis, details);
    const analysis = await attachTranscriptMoments(apiKey, enriched, details);
    const cleanSlug = episodeSlug(analysis.seoHeadline || details.title);

    let episode;
    try {
      episode = await saveEpisode({
        videoId,
        slug: cleanSlug,
        youtubeUrl: details.youtubeUrl,
        title: details.title,
        channelName: details.channelName,
        thumbnailUrl: details.thumbnailUrl,
        analysis,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (!message.toLowerCase().includes("slug")) throw error;
      episode = await saveEpisode({
        videoId,
        slug: `${cleanSlug}-${videoId.toLowerCase()}`,
        youtubeUrl: details.youtubeUrl,
        title: details.title,
        channelName: details.channelName,
        thumbnailUrl: details.thumbnailUrl,
        analysis,
      });
    }

    return {
      ok: true,
      slug: episode.slug,
      cached: false,
      episodeUrl: `/episode/${episode.slug}`,
    };
  } catch (error) {
    if (isQuotaError(error)) {
      return {
        ok: false,
        code: "GEMINI_QUOTA",
        message:
          "Gemini API quota exceeded. Check usage at https://ai.dev/rate-limit.",
      };
    }
    const message =
      error instanceof Error ? error.message : "Analysis could not be completed.";
    return {
      ok: false,
      message:
        process.env.NODE_ENV === "production"
          ? "The video could not be analyzed. Confirm it is public and try again."
          : message,
    };
  }
}