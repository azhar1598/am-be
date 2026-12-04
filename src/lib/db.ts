
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import {
  episodeAnalysisSchema,
  SAMPLE_EPISODES,
  type EpisodeAnalysis,
  type EpisodeRecord,
} from "./types.js";

type EpisodeRow = {
  id: string;
  video_id: string;
  slug: string;
  youtube_url: string;
  title: string;
  channel_name: string;
  thumbnail_url: string;
  duration_seconds: number;
  credibility_score: number;
  signal_to_noise_score: number;
  analysis_json: unknown;
  checks_count: number;
  created_at: string;
  archived_at?: string | null;
};

function podVerdictDatabase(): SupabaseClient | null {
  const url =
    process.env.PODVERDICT_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    "";
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function rowToEpisode(row: EpisodeRow): EpisodeRecord | null {
  const parsed = episodeAnalysisSchema.safeParse(row.analysis_json);
  if (!parsed.success) return null;
  return {
    id: row.id,
    videoId: row.video_id,
    slug: row.slug,
    youtubeUrl: row.youtube_url,
    title: row.title,
    channelName: row.channel_name,
    thumbnailUrl: row.thumbnail_url,
    durationSeconds: row.duration_seconds,
    credibilityScore: row.credibility_score,
    signalToNoiseScore: row.signal_to_noise_score,
    analysis: parsed.data,
    checksCount: row.checks_count,
    createdAt: row.created_at,
  };
}

function sampleByVideoId(videoId: string): EpisodeRecord | null {
  return SAMPLE_EPISODES.find((episode) => episode.videoId === videoId) ?? null;
}

function resolvedArchivedAt(
  row: { archived_at?: string | null },
  analysis: EpisodeAnalysis,
): string | null {
  return row.archived_at ?? analysis.adminArchivedAt ?? null;
}

function isArchivedRow(row: EpisodeRow, analysis: EpisodeAnalysis): boolean {
  return Boolean(resolvedArchivedAt(row, analysis));
}

export async function getEpisodeByVideoId(
  videoId: string,
): Promise<EpisodeRecord | null> {
  const sample = sampleByVideoId(videoId);
  if (sample) return sample;
  const database = podVerdictDatabase();
  if (!database) return null;
  const { data, error } = await database
    .from("podverdict_episode_analyses")
    .select("*")
    .eq("video_id", videoId)
    .maybeSingle();
  if (error || !data) return null;
  return rowToEpisode(data as EpisodeRow);
}

export async function getEpisodeBySlug(
  slug: string,
): Promise<EpisodeRecord | null> {
  const sample =
    SAMPLE_EPISODES.find((episode) => episode.slug === slug) ?? null;
  if (sample) return sample;
  const database = podVerdictDatabase();
  if (!database) return null;
  const { data, error } = await database
    .from("podverdict_episode_analyses")
    .select("*")
    .eq("slug", slug)
    .maybeSingle();
  if (error || !data) return null;
  return rowToEpisode(data as EpisodeRow);
}

export async function listTrendingEpisodes(
  limit = 8,
): Promise<EpisodeRecord[]> {
  const database = podVerdictDatabase();
  if (!database) return SAMPLE_EPISODES.slice(0, limit);
  let { data, error } = await database
    .from("podverdict_episode_analyses")
    .select("*")
    .is("archived_at", null)
    .order("checks_count", { ascending: false })
    .limit(Math.min(limit * 4, 80));
  if (error?.message?.includes("archived_at")) {
    const fallback = await database
      .from("podverdict_episode_analyses")
      .select("*")
      .order("checks_count", { ascending: false })
      .limit(Math.min(limit * 4, 80));
    data = fallback.data;
  }
  const persisted = ((data ?? []) as EpisodeRow[])
    .map((row) => {
      const episode = rowToEpisode(row);
      if (!episode) return null;
      if (isArchivedRow(row, episode.analysis)) return null;
      return episode;
    })
    .filter((episode): episode is EpisodeRecord => episode != null);
  const persistedIds = new Set(persisted.map((episode) => episode.videoId));
  return [
    ...persisted,
    ...SAMPLE_EPISODES.filter((episode) => !persistedIds.has(episode.videoId)),
  ].slice(0, limit);
}

export async function incrementEpisodeChecks(videoId: string): Promise<void> {
  if (sampleByVideoId(videoId)) return;
  const database = podVerdictDatabase();
  if (!database) return;
  const { error } = await database.rpc("increment_podverdict_checks", {
    p_video_id: videoId,
  });
  if (!error) return;
  const { data } = await database
    .from("podverdict_episode_analyses")
    .select("checks_count")
    .eq("video_id", videoId)
    .maybeSingle();
  if (data) {
    await database
      .from("podverdict_episode_analyses")
      .update({ checks_count: Number(data.checks_count) + 1 })
      .eq("video_id", videoId);
  }
}

export async function reserveSponsoredAnalysis(
  fingerprintHash: string,
): Promise<"allowed" | "used" | "unavailable"> {
  const database = podVerdictDatabase();
  if (!database) return "unavailable";
  const { error } = await database.from("podverdict_daily_usage").insert({
    fingerprint_hash: fingerprintHash,
    usage_date: new Date().toISOString().slice(0, 10),
  });
  if (!error) return "allowed";
  if (error.code === "23505") return "used";
  return "unavailable";
}

export async function releaseSponsoredAnalysis(
  fingerprintHash: string,
): Promise<void> {
  const database = podVerdictDatabase();
  if (!database) return;
  await database
    .from("podverdict_daily_usage")
    .delete()
    .eq("fingerprint_hash", fingerprintHash)
    .eq("usage_date", new Date().toISOString().slice(0, 10));
}

export type AdminEpisodeFilter = "active" | "archived" | "all";

export type AdminEpisodeSummary = {
  slug: string;
  title: string;
  channelName: string;
  thumbnailUrl: string;
  credibilityScore: number;
  signalToNoiseScore: number;
  checksCount: number;
  createdAt: string;
  archivedAt: string | null;
};

export type SocialPostLog = {
  id: string;
  episodeSlug: string;
  episodeTitle: string;
  platforms: string[];
  provider: string;
  status: "success" | "failed";
  message: string;
  shareUrl: string;
  createdAt: string;
};

type SocialPostRow = {
  id: string;
  episode_slug: string;
  episode_title: string;
  platforms: string[];
  provider: string;
  status: string;
  message: string;
  share_url: string;
  created_at: string;
};

type AdminListRow = {
  slug: string;
  title: string;
  channel_name: string;
  thumbnail_url: string;
  credibility_score: number;
  signal_to_noise_score: number;
  checks_count: number;
  created_at: string;
  archived_at?: string | null;
  analysis_json: unknown;
};

function mapAdminEpisodeRow(row: AdminListRow): AdminEpisodeSummary | null {
  const parsed = episodeAnalysisSchema.safeParse(row.analysis_json);
  if (!parsed.success) return null;
  return {
    slug: row.slug,
    title: row.title,
    channelName: row.channel_name,
    thumbnailUrl: row.thumbnail_url,
    credibilityScore: row.credibility_score,
    signalToNoiseScore: row.signal_to_noise_score,
    checksCount: row.checks_count,
    createdAt: row.created_at,
    archivedAt: resolvedArchivedAt(row, parsed.data),
  };
}

export async function listAdminEpisodes(
  limit = 100,
  filter: AdminEpisodeFilter = "active",
): Promise<AdminEpisodeSummary[]> {
  const database = podVerdictDatabase();
  if (!database) return [];
  const cap = Math.min(limit, 200);
  const selectWithArchive =
    "slug, title, channel_name, thumbnail_url, credibility_score, signal_to_noise_score, checks_count, created_at, archived_at, analysis_json";
  const selectCore =
    "slug, title, channel_name, thumbnail_url, credibility_score, signal_to_noise_score, checks_count, created_at, analysis_json";

  let { data, error } = await database
    .from("podverdict_episode_analyses")
    .select(selectWithArchive)
    .order("created_at", { ascending: false })
    .limit(cap);

  if (error?.message?.includes("archived_at")) {
    const fallback = await database
      .from("podverdict_episode_analyses")
      .select(selectCore)
      .order("created_at", { ascending: false })
      .limit(cap);
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error || !data) return [];

  const mapped = (data as AdminListRow[])
    .map(mapAdminEpisodeRow)
    .filter((row): row is AdminEpisodeSummary => row != null);

  return mapped.filter((ep) => {
    if (filter === "active") return !ep.archivedAt;
    if (filter === "archived") return Boolean(ep.archivedAt);
    return true;
  });
}

export async function archiveEpisodeBySlug(
  slug: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (SAMPLE_EPISODES.some((episode) => episode.slug === slug)) {
    return { ok: false, message: "Sample episodes cannot be archived." };
  }
  const database = podVerdictDatabase();
  if (!database) {
    return { ok: false, message: "Database is not configured." };
  }
  const existing = await getEpisodeBySlug(slug);
  if (!existing) {
    return { ok: false, message: "Scorecard not found." };
  }
  if (existing.analysis.adminArchivedAt) {
    return { ok: true };
  }

  const now = new Date().toISOString();
  const colUpdate = await database
    .from("podverdict_episode_analyses")
    .update({ archived_at: now, updated_at: now })
    .eq("slug", slug)
    .select("slug")
    .maybeSingle();

  if (!colUpdate.error && colUpdate.data?.slug) {
    return { ok: true };
  }

  const analysis = episodeAnalysisSchema.parse({
    ...existing.analysis,
    adminArchivedAt: now,
  });
  const jsonUpdate = await database
    .from("podverdict_episode_analyses")
    .update({ analysis_json: analysis, updated_at: now })
    .eq("slug", slug)
    .select("slug")
    .maybeSingle();

  if (jsonUpdate.error || !jsonUpdate.data?.slug) {
    const detail = jsonUpdate.error?.message ?? colUpdate.error?.message;
    console.warn("[podverdict] archive failed:", detail);
    return {
      ok: false,
      message: detail ?? "Could not archive this scorecard.",
    };
  }
  return { ok: true };
}

export async function restoreEpisodeBySlug(
  slug: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (SAMPLE_EPISODES.some((episode) => episode.slug === slug)) {
    return { ok: false, message: "Sample episodes cannot be restored." };
  }
  const database = podVerdictDatabase();
  if (!database) {
    return { ok: false, message: "Database is not configured." };
  }
  const existing = await getEpisodeBySlug(slug);
  if (!existing) {
    return { ok: false, message: "Scorecard not found." };
  }

  const now = new Date().toISOString();
  const colUpdate = await database
    .from("podverdict_episode_analyses")
    .update({ archived_at: null, updated_at: now })
    .eq("slug", slug)
    .select("slug")
    .maybeSingle();

  const { adminArchivedAt: _removed, ...rest } = existing.analysis;
  const analysis = episodeAnalysisSchema.parse(rest);
  const jsonUpdate = await database
    .from("podverdict_episode_analyses")
    .update({ analysis_json: analysis, updated_at: now })
    .eq("slug", slug)
    .select("slug")
    .maybeSingle();

  if (jsonUpdate.error || !jsonUpdate.data?.slug) {
    const detail = jsonUpdate.error?.message ?? colUpdate.error?.message;
    return {
      ok: false,
      message: detail ?? "Could not restore this scorecard.",
    };
  }
  return { ok: true };
}

export async function deleteEpisodeBySlug(slug: string): Promise<boolean> {
  if (SAMPLE_EPISODES.some((episode) => episode.slug === slug)) return false;
  const database = podVerdictDatabase();
  if (!database) return false;
  const { data, error } = await database
    .from("podverdict_episode_analyses")
    .delete()
    .eq("slug", slug)
    .select("slug")
    .maybeSingle();
  return !error && Boolean(data?.slug);
}

export async function listSocialPosts(input: {
  slug?: string;
  limit?: number;
}): Promise<SocialPostLog[]> {
  const database = podVerdictDatabase();
  if (!database) return [];
  const limit = Math.min(input.limit ?? 50, 200);
  let query = database
    .from("podverdict_social_posts")
    .select(
      "id, episode_slug, episode_title, platforms, provider, status, message, share_url, created_at",
    )
    .order("created_at", { ascending: false })
    .limit(limit);
  if (input.slug?.trim()) {
    query = query.eq("episode_slug", input.slug.trim());
  }
  const { data, error } = await query;
  if (error || !data) return [];
  return (data as SocialPostRow[]).map((row) => ({
    id: row.id,
    episodeSlug: row.episode_slug,
    episodeTitle: row.episode_title,
    platforms: row.platforms,
    provider: row.provider,
    status: row.status === "success" ? "success" : "failed",
    message: row.message,
    shareUrl: row.share_url,
    createdAt: row.created_at,
  }));
}

export async function recordSocialPost(input: {
  episodeSlug: string;
  episodeTitle: string;
  platforms: string[];
  provider: string;
  status: "success" | "failed";
  message: string;
  shareUrl: string;
  providerResponse?: unknown;
}): Promise<void> {
  const database = podVerdictDatabase();
  if (!database) return;
  const { error } = await database.from("podverdict_social_posts").insert({
    episode_slug: input.episodeSlug,
    episode_title: input.episodeTitle,
    platforms: input.platforms,
    provider: input.provider,
    status: input.status,
    message: input.message.slice(0, 2000),
    share_url: input.shareUrl,
    provider_response:
      input.providerResponse === undefined
        ? null
        : (input.providerResponse as object),
  });
  if (error) {
    console.warn("[podverdict] social post log skipped:", error.message);
  }
}

export async function saveEpisode(input: {
  videoId: string;
  slug: string;
  youtubeUrl: string;
  title: string;
  channelName: string;
  thumbnailUrl: string;
  analysis: EpisodeAnalysis;
}): Promise<EpisodeRecord> {
  const database = podVerdictDatabase();
  if (!database) {
    throw new Error(
      "PodVerdict database is not configured. Add the Supabase service key and run podverdict_migration.sql.",
    );
  }
  const row = {
    video_id: input.videoId,
    slug: input.slug,
    youtube_url: input.youtubeUrl,
    title: input.title,
    channel_name: input.channelName,
    thumbnail_url: input.thumbnailUrl,
    duration_seconds: input.analysis.durationSeconds,
    credibility_score: input.analysis.credibilityScore,
    signal_to_noise_score: input.analysis.signalToNoiseScore,
    analysis_json: input.analysis,
    checks_count: 1,
  };
  const { data, error } = await database
    .from("podverdict_episode_analyses")
    .insert(row)
    .select("*")
    .single();
  if (error || !data) {
    throw new Error(error?.message ?? "Could not save episode analysis.");
  }
  const episode = rowToEpisode(data as EpisodeRow);
  if (!episode) throw new Error("Saved analysis could not be validated.");
  return episode;
}

export async function mergeEpisodeAnalysis(
  videoId: string,
  merge: Partial<EpisodeAnalysis>,
): Promise<EpisodeRecord | null> {
  if (sampleByVideoId(videoId)) return null;
  const database = podVerdictDatabase();
  if (!database) return null;
  const existing = await getEpisodeByVideoId(videoId);
  if (!existing) return null;
  const analysis = episodeAnalysisSchema.parse({
    ...existing.analysis,
    ...merge,
  });
  const { data, error } = await database
    .from("podverdict_episode_analyses")
    .update({
      analysis_json: analysis,
      updated_at: new Date().toISOString(),
    })
    .eq("video_id", videoId)
    .select("*")
    .single();
  if (error || !data) return null;
  return rowToEpisode(data as EpisodeRow);
}
