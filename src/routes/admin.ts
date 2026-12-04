import fs from "node:fs";
import { createReadStream } from "node:fs";
import path from "node:path";

import { Router } from "express";
import { z } from "zod";

import { requireAdmin } from "../lib/adminAuth.js";
import { AUTO_SOCIAL_PLATFORMS } from "../lib/socialCopy.js";
import {
  getEpisodeBySlug,
  archiveEpisodeBySlug,
  deleteEpisodeBySlug,
  listAdminEpisodes,
  restoreEpisodeBySlug,
  listSocialPosts,
  recordSocialPost,
} from "../lib/db.js";
import { resolveShareUrl } from "../lib/socialCopy.js";
import { env } from "../config/env.js";
import {
  adminPublishStatus,
  publishEpisodeToSocials,
} from "../lib/socialPublish.js";
import { buildMetaOAuthUrl } from "../lib/metaGraph.js";
import { buildLinkedInOAuthUrl } from "../lib/linkedinPublish.js";
import { createMetaOAuthState } from "../lib/metaOAuthState.js";
import {
  clipBedsDirectory,
  listClipBedTracks,
  resolveClipBedPath,
} from "../lib/clipBedLibrary.js";
import { ytDlpAuthStatus } from "../lib/ytDlpAuth.js";
import { syncTrendingClipBeds } from "../lib/clipBedTrending.js";
import { CAPTION_STYLE_OPTIONS } from "../lib/clipCaptionStyles.js";
import {
  readClipTemplate,
  writeClipTemplate,
} from "../lib/clipTemplate.js";
import { getClipSpeechCuesForSpan } from "../lib/clipCaptions.js";
import { resolveNaturalClipSpan } from "../lib/momentClipSpan.js";
import { DISCOVER_PODCASTERS } from "../lib/discoverPodcasters.js";
import { discoverPopularPodcasts } from "../lib/youtubeDiscover.js";
import { runEpisodeAnalysis } from "../lib/runEpisodeAnalysis.js";
import { normalizeYouTubeVideoId } from "../lib/youtube.js";
import { getOrRenderMomentClip } from "../lib/clipRenderCache.js";
import type { CachedRenderedClip } from "../lib/clipRenderCache.js";
import {
  cancelScheduledPost,
  createScheduledPost,
  deleteLinkedInConnection,
  deleteMetaConnection,
  getMetaConnection,
  listAllScheduledPosts,
} from "../lib/socialConnectionsDb.js";

const router = Router();

const platformEnum = z.enum([
  "x",
  "linkedin",
  "facebook",
  "instagram",
  "threads",
  "reddit",
]);

const publishSchema = z.object({
  platforms: z
    .array(platformEnum)
    .min(1)
    .max(AUTO_SOCIAL_PLATFORMS.length),
});

const scheduleSchema = z.object({
  platforms: publishSchema.shape.platforms,
  scheduledAt: z.string().datetime(),
});

router.use(requireAdmin);

router.get("/status", async (_req, res) => {
  return res.json(await adminPublishStatus());
});

router.get("/meta/connection", async (_req, res) => {
  const meta = await getMetaConnection();
  if (!meta) return res.json({ connected: false });
  return res.json({
    connected: true,
    pageName: meta.pageName,
    igUsername: meta.igUsername,
    threadsConnected: Boolean(meta.threadsUserId),
  });
});

router.get("/meta/connect-url", (_req, res) => {
  if (!env.metaAppId || !env.metaAppSecret) {
    return res.status(503).json({
      message: "Set META_APP_ID and META_APP_SECRET in backend .env",
    });
  }
  const state = createMetaOAuthState();
  const url = buildMetaOAuthUrl(
    env.metaAppId,
    env.metaOAuthRedirectUri,
    state,
  );
  return res.json({ url });
});

router.delete("/meta/connection", async (_req, res) => {
  await deleteMetaConnection();
  return res.json({ ok: true });
});

router.get("/linkedin/connect-url", (_req, res) => {
  if (!env.linkedinClientId || !env.linkedinClientSecret) {
    return res.status(503).json({
      message: "Set LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET in backend .env",
    });
  }
  const state = createMetaOAuthState();
  const url = buildLinkedInOAuthUrl(
    env.linkedinClientId,
    env.linkedinOAuthRedirectUri,
    state,
  );
  return res.json({ url });
});

router.delete("/linkedin/connection", async (_req, res) => {
  await deleteLinkedInConnection();
  return res.json({ ok: true });
});

router.get("/scheduled", async (req, res) => {
  const limit = Number(req.query.limit) || 80;
  const items = await listAllScheduledPosts(limit);
  return res.json({ scheduled: items });
});

router.post("/episodes/:slug/schedule", async (req, res) => {
  const episode = await getEpisodeBySlug(req.params.slug);
  if (!episode) {
    return res.status(404).json({ message: "Episode not found." });
  }
  const parsed = scheduleSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: "Invalid schedule payload." });
  }
  const when = new Date(parsed.data.scheduledAt);
  if (Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) {
    return res.status(400).json({ message: "scheduledAt must be in the future." });
  }
  try {
    const row = await createScheduledPost({
      episodeSlug: episode.slug,
      episodeTitle: episode.title,
      platforms: parsed.data.platforms,
      scheduledAt: when,
    });
    return res.status(201).json({ ok: true, scheduled: row });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not schedule.";
    return res.status(500).json({ message });
  }
});

router.post("/scheduled/:id/cancel", async (req, res) => {
  const ok = await cancelScheduledPost(req.params.id);
  if (!ok) {
    return res.status(404).json({ message: "Scheduled post not found or not pending." });
  }
  return res.json({ ok: true });
});

router.get("/episodes", async (req, res) => {
  const limit = Number(req.query.limit) || 100;
  const filterRaw = String(req.query.filter || "all");
  const filter =
    filterRaw === "archived" || filterRaw === "active" || filterRaw === "all"
      ? filterRaw
      : "all";
  const episodes = await listAdminEpisodes(limit, filter);
  return res.json({ episodes });
});

router.post("/episodes/:slug/archive", async (req, res) => {
  const result = await archiveEpisodeBySlug(req.params.slug);
  if (!result.ok) {
    return res.status(404).json({ message: result.message });
  }
  return res.json({ ok: true, message: "Scorecard archived (hidden from trending)." });
});

router.post("/episodes/:slug/restore", async (req, res) => {
  const result = await restoreEpisodeBySlug(req.params.slug);
  if (!result.ok) {
    return res.status(404).json({ message: result.message });
  }
  return res.json({ ok: true, message: "Scorecard restored to active." });
});

router.delete("/episodes/:slug", async (req, res) => {
  const confirm =
    typeof req.body?.confirm === "string" ? req.body.confirm.trim() : "";
  if (confirm !== "DELETE") {
    return res.status(400).json({
      message: 'Send JSON body { "confirm": "DELETE" } to permanently delete.',
    });
  }
  const ok = await deleteEpisodeBySlug(req.params.slug);
  if (!ok) {
    return res.status(404).json({ message: "Scorecard not found or could not delete." });
  }
  return res.json({
    ok: true,
    message: "Scorecard permanently deleted from the database.",
  });
});

router.get("/discover/podcasters", (_req, res) => {
  return res.json({ podcasters: DISCOVER_PODCASTERS });
});

router.get("/discover/podcasts", async (req, res) => {
  const query =
    typeof req.query.q === "string" ? req.query.q : undefined;
  const podcasterId =
    typeof req.query.podcaster === "string" ? req.query.podcaster : undefined;
  const days = Number(req.query.days) || 30;
  const limit = Number(req.query.limit) || 18;
  if (!podcasterId?.trim()) {
    return res.status(400).json({
      message: "Choose a podcaster (podcaster query param), then search.",
    });
  }
  try {
    const result = await discoverPopularPodcasts({
      podcasterId,
      query,
      days,
      limit,
    });
    return res.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Discover search failed.";
    return res.status(502).json({ message });
  }
});

const adminAnalyzeSchema = z.object({
  youtubeUrl: z.string().trim().min(1).max(500),
});

router.post("/analyze", async (req, res) => {
  const parsed = adminAnalyzeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: "Paste a valid YouTube URL." });
  }
  const videoId = normalizeYouTubeVideoId(parsed.data.youtubeUrl);
  if (!videoId) {
    return res
      .status(400)
      .json({ message: "That does not look like a supported YouTube URL." });
  }
  const result = await runEpisodeAnalysis(videoId, { skipRateLimit: true });
  if (!result.ok) {
    const status =
      result.code === "KEY_REQUIRED"
        ? 402
        : result.code === "GEMINI_QUOTA"
          ? 429
          : 502;
    return res.status(status).json({
      code: result.code,
      message: result.message,
    });
  }
  return res.json({
    ok: true,
    cached: result.cached,
    slug: result.slug,
    episodeUrl: result.episodeUrl,
  });
});

router.get("/posts", async (req, res) => {
  const slug =
    typeof req.query.slug === "string" ? req.query.slug : undefined;
  const limit = Number(req.query.limit) || 50;
  const posts = await listSocialPosts({ slug, limit });
  return res.json({ posts });
});

const momentClipSchema = z.object({
  timestampSeconds: z.number().int().nonnegative().max(86_400),
  quoteText: z.string().min(8).max(480),
  mixBed: z.boolean().optional(),
  bedTrackId: z.string().max(120).nullable().optional(),
  bedVolume: z.number().min(0.05).max(0.45).optional(),
  aspectRatio: z.enum(["reel", "landscape", "square"]).optional(),
  verticalReel: z.boolean().optional(),
  overlayQuote: z.boolean().optional(),
  burnCaptions: z.boolean().optional(),
  captionStyle: z
    .enum([
      "classic",
      "bold",
      "minimal",
      "boxed",
      "neon",
      "brand",
      "sunset",
      "ice",
      "pulse",
    ])
    .optional(),
  highlightQuoteWords: z.boolean().optional(),
  captionScale: z.number().min(0.75).max(2.2).optional(),
  captionPosX: z.number().min(0).max(100).optional(),
  captionPosY: z.number().min(0).max(100).optional(),
  quotePosX: z.number().min(0).max(100).optional(),
  quotePosY: z.number().min(0).max(100).optional(),
});

const momentClipLivePlanSchema = z.object({
  timestampSeconds: z.number().int().nonnegative().max(86_400),
  quoteText: z.string().min(8).max(480),
});

router.post("/episodes/:slug/moment-clip/live-plan", async (req, res) => {
  const episode = await getEpisodeBySlug(String(req.params.slug));
  if (!episode) {
    return res.status(404).json({ message: "Episode not found." });
  }

  const parsed = momentClipLivePlanSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      message: parsed.error.issues[0]?.message ?? "Invalid request.",
    });
  }

  try {
    const span = await resolveNaturalClipSpan({
      videoId: episode.videoId,
      timestampSeconds: parsed.data.timestampSeconds,
      quoteText: parsed.data.quoteText,
      episodeDurationSeconds: episode.analysis.durationSeconds,
    });
    const cues = await getClipSpeechCuesForSpan(episode.videoId, span);
    return res.json({
      videoId: episode.videoId,
      startSeconds: span.startSeconds,
      endSeconds: span.endSeconds,
      durationSeconds: span.durationSeconds,
      cues: cues ?? [],
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Could not build live plan.";
    return res.status(502).json({ message });
  }
});

router.get("/clip-studio", async (_req, res) => {
  const beds = await listClipBedTracks();
  let template = await readClipTemplate();
  if (template.mixBed && !template.bedTrackId && beds[0]) {
    template = { ...template, bedTrackId: beds[0].id };
  }
  const youtubeAuth = await ytDlpAuthStatus();
  return res.json({
    beds,
    bedsDir: clipBedsDirectory(),
    template,
    captionStyles: CAPTION_STYLE_OPTIONS,
    youtubeAuth: {
      configured: youtubeAuth.configured,
      cookiesFromBrowser: youtubeAuth.cookiesFromBrowser,
      cookiesFile: youtubeAuth.cookiesFileReadable
        ? youtubeAuth.cookiesFile
        : null,
    },
  });
});

router.put("/clip-template", async (req, res) => {
  const saved = await writeClipTemplate(req.body);
  if ("error" in saved) {
    return res.status(400).json({ message: saved.error });
  }
  return res.json({ ok: true, template: saved });
});

router.post("/clip-beds/sync-trending", async (req, res) => {
  const maxTracks =
    typeof req.body?.maxTracks === "number"
      ? Math.min(24, Math.max(1, req.body.maxTracks))
      : undefined;
  try {
    const result = await syncTrendingClipBeds({ maxTracks });
    const beds = await listClipBedTracks();
    return res.json({
      ok: true,
      added: result.added,
      skipped: result.skipped,
      errors: result.errors,
      totalBeds: beds.length,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Could not import trending beds.";
    return res.status(502).json({ ok: false, message });
  }
});

router.get("/clip-beds/:id/preview", async (req, res) => {
  const tracks = await listClipBedTracks();
  const hit = tracks.find((t) => t.id === req.params.id);
  if (!hit) {
    return res.status(404).json({ message: "Bed track not found." });
  }
  const filePath = await resolveClipBedPath(hit.id);
  if (!filePath) {
    return res.status(404).json({ message: "Bed file missing." });
  }
  const ext = path.extname(filePath).toLowerCase();
  const type =
    ext === ".mp3"
      ? "audio/mpeg"
      : ext === ".m4a"
        ? "audio/mp4"
        : ext === ".wav"
          ? "audio/wav"
          : ext === ".ogg"
            ? "audio/ogg"
            : "application/octet-stream";
  res.setHeader("Content-Type", type);
  res.setHeader(
    "Content-Disposition",
    `inline; filename="${hit.filename.replace(/"/g, "")}"`,
  );
  res.sendFile(path.resolve(filePath));
});

async function streamRenderedClip(
  res: import("express").Response,
  rendered: CachedRenderedClip,
  inline: boolean,
): Promise<void> {
  res.setHeader(
    "X-Podverdict-Clip-Cache",
    rendered.fromCache ? "hit" : "miss",
  );
  if (typeof rendered.span?.durationSeconds === "number") {
    res.setHeader(
      "X-Podverdict-Clip-Duration",
      String(rendered.span.durationSeconds),
    );
  }
  if (inline) {
    res.setHeader("Content-Disposition", "inline");
  } else {
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${rendered.fileName.replace(/"/g, "")}"`,
    );
  }
  const isAudio =
    rendered.fileName.endsWith(".m4a") || rendered.fileName.endsWith(".mp3");
  res.setHeader("Content-Type", isAudio ? "audio/mp4" : "video/mp4");

  const stream = createReadStream(rendered.filePath);
  const cleanup = () => {
    if (rendered.workDir) {
      fs.rm(rendered.workDir, { recursive: true, force: true }, () => undefined);
    }
  };
  stream.on("close", cleanup);
  stream.on("error", cleanup);
  stream.pipe(res);
}

async function renderMomentClipRequest(
  req: import("express").Request,
  res: import("express").Response,
  inline: boolean,
): Promise<void> {
  const episode = await getEpisodeBySlug(String(req.params.slug));
  if (!episode) {
    res.status(404).json({ message: "Episode not found." });
    return;
  }

  const parsed = momentClipSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      message: parsed.error.issues[0]?.message ?? "Invalid clip request.",
    });
    return;
  }

  const maxStart = Math.max(0, episode.analysis.durationSeconds - 5);
  if (parsed.data.timestampSeconds > maxStart) {
    res.status(400).json({
      message: "Timestamp is past the end of this episode.",
    });
    return;
  }

  try {
    const rendered = await getOrRenderMomentClip({
      videoId: episode.videoId,
      timestampSeconds: parsed.data.timestampSeconds,
      quoteText: parsed.data.quoteText,
      episodeDurationSeconds: episode.analysis.durationSeconds,
      style: {
        mixBed: parsed.data.mixBed,
        bedTrackId: parsed.data.bedTrackId,
        bedVolume: parsed.data.bedVolume,
        aspectRatio: parsed.data.aspectRatio,
        verticalReel: parsed.data.verticalReel,
        overlayQuote: parsed.data.overlayQuote,
        burnCaptions: parsed.data.burnCaptions,
        captionStyle: parsed.data.captionStyle,
        highlightQuoteWords: parsed.data.highlightQuoteWords,
        captionScale: parsed.data.captionScale,
        captionPosX: parsed.data.captionPosX,
        captionPosY: parsed.data.captionPosY,
        quotePosX: parsed.data.quotePosX,
        quotePosY: parsed.data.quotePosY,
        quoteText: parsed.data.quoteText,
      },
    });
    await streamRenderedClip(res, rendered, inline);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Clip export failed.";
    res.status(502).json({ message });
  }
}

router.post("/episodes/:slug/moment-clip/preview", async (req, res) => {
  await renderMomentClipRequest(req, res, true);
});

router.post("/episodes/:slug/moment-clip", async (req, res) => {
  await renderMomentClipRequest(req, res, false);
});

router.post("/episodes/:slug/publish", async (req, res) => {
  const episode = await getEpisodeBySlug(req.params.slug);
  if (!episode) {
    return res.status(404).json({ message: "Episode not found." });
  }

  const parsed = publishSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ message: "Pick at least one platform." });
  }

  const shareUrl = resolveShareUrl(episode.slug, env.publicSiteUrl);

  try {
    const result = await publishEpisodeToSocials(episode, parsed.data.platforms);
    await recordSocialPost({
      episodeSlug: episode.slug,
      episodeTitle: episode.title,
      platforms: parsed.data.platforms,
      provider: result.provider,
      status: result.ok ? "success" : "failed",
      message: result.message,
      shareUrl,
      providerResponse: result.details,
    });
    const status = result.ok ? 200 : result.provider === "none" ? 503 : 502;
    return res.status(status).json(result);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Publish could not complete.";
    return res.status(502).json({ ok: false, message });
  }
});

export default router;