import { createHash, randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { getEpisodeByVideoId, incrementEpisodeChecks, releaseSponsoredAnalysis, reserveSponsoredAnalysis, saveEpisode, } from "../lib/db.js";
import { enrichEpisodeAnalysis } from "../lib/enrichAnalysis.js";
import { attachTranscriptMoments } from "../lib/transcriptMoments.js";
import { analyzeYouTubeWithGemini, isQuotaError, } from "../lib/geminiAnalysis.js";
import { episodeSlug, fetchYouTubeLinkDetails, normalizeYouTubeVideoId, } from "../lib/youtube.js";
const router = Router();
const requestSchema = z.object({
    youtubeUrl: z.string().trim().min(1).max(500),
});
function requestFingerprint(ip, userAgent, visitorId) {
    return createHash("sha256")
        .update(`${env.rateLimitSecret}:${ip}:${userAgent}:${visitorId}`)
        .digest("hex");
}
router.post("/analyze", async (req, res) => {
    const parsed = requestSchema.safeParse(req.body);
    if (!parsed.success) {
        return res.status(400).json({ message: "Paste a valid public YouTube URL." });
    }
    const videoId = normalizeYouTubeVideoId(parsed.data.youtubeUrl);
    if (!videoId) {
        return res
            .status(400)
            .json({ message: "That does not look like a supported YouTube URL." });
    }
    const cached = await getEpisodeByVideoId(videoId);
    if (cached) {
        await incrementEpisodeChecks(videoId);
        return res.json({
            cached: true,
            status: "completed",
            slug: cached.slug,
            episodeUrl: `/episode/${cached.slug}`,
        });
    }
    const byokKey = String(req.headers["x-gemini-api-key"] || "").trim();
    const serverKey = env.geminiApiKey.trim();
    const visitorId = String(req.cookies?.podverdict_visitor || "") || randomUUID();
    const ip = String(req.headers["x-forwarded-for"] || "")
        .split(",")[0]
        ?.trim() ||
        req.socket.remoteAddress ||
        "unknown";
    const userAgent = String(req.headers["user-agent"] || "unknown");
    const fingerprint = requestFingerprint(ip, userAgent, visitorId);
    let sponsoredReservation = false;
    if (!byokKey) {
        if (!serverKey) {
            return res.status(402).json({
                code: "KEY_REQUIRED",
                message: "Add a Gemini API key to analyze new videos. Cached episodes remain free.",
            });
        }
        const reservation = await reserveSponsoredAnalysis(fingerprint);
        if (reservation === "used") {
            return res.status(429).json({
                code: "DAILY_LIMIT",
                message: "Today’s free analysis has been used. Add your Gemini API key for another check.",
            });
        }
        if (reservation === "unavailable") {
            return res.status(503).json({
                message: "Sponsored analysis is temporarily unavailable. Add your Gemini API key or try later.",
            });
        }
        sponsoredReservation = true;
    }
    try {
        const details = await fetchYouTubeLinkDetails(videoId);
        const rawAnalysis = await analyzeYouTubeWithGemini(byokKey || serverKey, details);
        const enriched = enrichEpisodeAnalysis(rawAnalysis, details);
        const analysis = await attachTranscriptMoments(byokKey || serverKey, enriched, details);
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
        }
        catch (error) {
            const message = error instanceof Error ? error.message : "";
            if (!message.toLowerCase().includes("slug"))
                throw error;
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
        res.cookie("podverdict_visitor", visitorId, {
            httpOnly: true,
            sameSite: "lax",
            secure: process.env.NODE_ENV === "production",
            maxAge: 60 * 60 * 24 * 365 * 1000,
            path: "/",
        });
        return res.json({
            cached: false,
            status: "completed",
            slug: episode.slug,
            episodeUrl: `/episode/${episode.slug}`,
        });
    }
    catch (error) {
        if (sponsoredReservation)
            await releaseSponsoredAnalysis(fingerprint);
        if (isQuotaError(error)) {
            return res.status(429).json({
                code: "GEMINI_QUOTA",
                message: "Gemini API quota exceeded for this project. Check usage at https://ai.dev/rate-limit.",
            });
        }
        const message = error instanceof Error ? error.message : "Analysis could not be completed.";
        return res.status(502).json({
            message: process.env.NODE_ENV === "production"
                ? "The video could not be analyzed. Confirm it is public and try again."
                : message,
        });
    }
});
export default router;
