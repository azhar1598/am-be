import { Router } from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { chatAboutEpisode } from "../lib/episodeChat.js";
import { isQuotaError } from "../lib/geminiAnalysis.js";
import { getEpisodeBySlug, listTrendingEpisodes, mergeEpisodeAnalysis, } from "../lib/db.js";
import { attachTranscriptMoments, transcriptMomentsUserMessage, } from "../lib/transcriptMoments.js";
import { fetchYouTubeLinkDetails } from "../lib/youtube.js";
const router = Router();
const chatRequestSchema = z.object({
    message: z.string().trim().min(1).max(2000),
    history: z
        .array(z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(4000),
    }))
        .max(16)
        .optional(),
});
router.get("/trending", async (req, res) => {
    const limit = Math.min(Number(req.query.limit || 6), 20);
    const trending = await listTrendingEpisodes(limit);
    return res.json({ episodes: trending });
});
router.get("/:slug", async (req, res) => {
    const episode = await getEpisodeBySlug(req.params.slug);
    if (!episode) {
        return res.status(404).json({ message: "Episode not found." });
    }
    return res.json({ episode });
});
router.post("/:slug/transcript-moments", async (req, res) => {
    const episode = await getEpisodeBySlug(req.params.slug);
    if (!episode) {
        return res.status(404).json({ message: "Episode not found." });
    }
    const byokKey = String(req.headers["x-gemini-api-key"] || "").trim();
    const serverKey = env.geminiApiKey.trim();
    const apiKey = byokKey || serverKey;
    if (!apiKey) {
        return res.status(402).json({
            code: "KEY_REQUIRED",
            message: "Add a Gemini API key to extract transcript moments.",
        });
    }
    try {
        const details = await fetchYouTubeLinkDetails(episode.videoId);
        const withMoments = await attachTranscriptMoments(apiKey, episode.analysis, details);
        const saved = await mergeEpisodeAnalysis(episode.videoId, {
            transcriptMoments: withMoments.transcriptMoments,
            hasCaptions: details.hasCaptions,
            captionLanguages: details.captionLanguages.length > 0
                ? details.captionLanguages
                : undefined,
        });
        const message = transcriptMomentsUserMessage(withMoments.transcriptMoments);
        if (!saved) {
            return res.json({
                episode: { ...episode, analysis: withMoments },
                persisted: false,
                message,
            });
        }
        return res.json({ episode: saved, persisted: true, message });
    }
    catch (error) {
        if (isQuotaError(error)) {
            return res.status(429).json({
                code: "GEMINI_QUOTA",
                message: "Gemini quota exceeded. Try again later.",
            });
        }
        const message = error instanceof Error ? error.message : "Extraction failed.";
        return res.status(502).json({ message });
    }
});
router.post("/:slug/chat", async (req, res) => {
    const episode = await getEpisodeBySlug(req.params.slug);
    if (!episode) {
        return res.status(404).json({ message: "Episode not found." });
    }
    const parsed = chatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ message: "Enter a question about this episode." });
    }
    const byokKey = String(req.headers["x-gemini-api-key"] || "").trim();
    const serverKey = env.geminiApiKey.trim();
    const apiKey = byokKey || serverKey;
    if (!apiKey) {
        return res.status(402).json({
            code: "KEY_REQUIRED",
            message: "Add a Gemini API key in settings to chat about this episode.",
        });
    }
    try {
        const reply = await chatAboutEpisode(apiKey, episode, parsed.data.message, parsed.data.history ?? []);
        return res.json({ reply });
    }
    catch (error) {
        if (isQuotaError(error)) {
            return res.status(429).json({
                code: "GEMINI_QUOTA",
                message: "Gemini API quota exceeded. Try again later or use your own API key.",
            });
        }
        const message = error instanceof Error ? error.message : "Chat could not be completed.";
        return res.status(502).json({
            message: process.env.NODE_ENV === "production"
                ? "The assistant could not answer right now. Try again."
                : message,
        });
    }
});
export default router;
