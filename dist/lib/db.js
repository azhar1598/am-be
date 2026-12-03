import { createClient } from "@supabase/supabase-js";
import { episodeAnalysisSchema, SAMPLE_EPISODES, } from "./types.js";
function podVerdictDatabase() {
    const url = process.env.PODVERDICT_SUPABASE_URL ||
        process.env.SUPABASE_URL ||
        "";
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
    if (!url || !serviceKey)
        return null;
    return createClient(url, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
    });
}
function rowToEpisode(row) {
    const parsed = episodeAnalysisSchema.safeParse(row.analysis_json);
    if (!parsed.success)
        return null;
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
function sampleByVideoId(videoId) {
    return SAMPLE_EPISODES.find((episode) => episode.videoId === videoId) ?? null;
}
export async function getEpisodeByVideoId(videoId) {
    const sample = sampleByVideoId(videoId);
    if (sample)
        return sample;
    const database = podVerdictDatabase();
    if (!database)
        return null;
    const { data, error } = await database
        .from("podverdict_episode_analyses")
        .select("*")
        .eq("video_id", videoId)
        .maybeSingle();
    if (error || !data)
        return null;
    return rowToEpisode(data);
}
export async function getEpisodeBySlug(slug) {
    const sample = SAMPLE_EPISODES.find((episode) => episode.slug === slug) ?? null;
    if (sample)
        return sample;
    const database = podVerdictDatabase();
    if (!database)
        return null;
    const { data, error } = await database
        .from("podverdict_episode_analyses")
        .select("*")
        .eq("slug", slug)
        .maybeSingle();
    if (error || !data)
        return null;
    return rowToEpisode(data);
}
export async function listTrendingEpisodes(limit = 8) {
    const database = podVerdictDatabase();
    if (!database)
        return SAMPLE_EPISODES.slice(0, limit);
    const { data } = await database
        .from("podverdict_episode_analyses")
        .select("*")
        .order("checks_count", { ascending: false })
        .limit(limit);
    const persisted = (data ?? [])
        .map(rowToEpisode)
        .filter((episode) => episode != null);
    const persistedIds = new Set(persisted.map((episode) => episode.videoId));
    return [
        ...persisted,
        ...SAMPLE_EPISODES.filter((episode) => !persistedIds.has(episode.videoId)),
    ].slice(0, limit);
}
export async function incrementEpisodeChecks(videoId) {
    if (sampleByVideoId(videoId))
        return;
    const database = podVerdictDatabase();
    if (!database)
        return;
    const { error } = await database.rpc("increment_podverdict_checks", {
        p_video_id: videoId,
    });
    if (!error)
        return;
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
export async function reserveSponsoredAnalysis(fingerprintHash) {
    const database = podVerdictDatabase();
    if (!database)
        return "unavailable";
    const { error } = await database.from("podverdict_daily_usage").insert({
        fingerprint_hash: fingerprintHash,
        usage_date: new Date().toISOString().slice(0, 10),
    });
    if (!error)
        return "allowed";
    if (error.code === "23505")
        return "used";
    return "unavailable";
}
export async function releaseSponsoredAnalysis(fingerprintHash) {
    const database = podVerdictDatabase();
    if (!database)
        return;
    await database
        .from("podverdict_daily_usage")
        .delete()
        .eq("fingerprint_hash", fingerprintHash)
        .eq("usage_date", new Date().toISOString().slice(0, 10));
}
export async function listAdminEpisodes(limit = 100) {
    const database = podVerdictDatabase();
    if (!database)
        return [];
    const { data, error } = await database
        .from("podverdict_episode_analyses")
        .select("slug, title, channel_name, thumbnail_url, credibility_score, signal_to_noise_score, checks_count, created_at")
        .order("created_at", { ascending: false })
        .limit(Math.min(limit, 200));
    if (error || !data)
        return [];
    return data.map((row) => ({
        slug: row.slug,
        title: row.title,
        channelName: row.channel_name,
        thumbnailUrl: row.thumbnail_url,
        credibilityScore: row.credibility_score,
        signalToNoiseScore: row.signal_to_noise_score,
        checksCount: row.checks_count,
        createdAt: row.created_at,
    }));
}
export async function listSocialPosts(input) {
    const database = podVerdictDatabase();
    if (!database)
        return [];
    const limit = Math.min(input.limit ?? 50, 200);
    let query = database
        .from("podverdict_social_posts")
        .select("id, episode_slug, episode_title, platforms, provider, status, message, share_url, created_at")
        .order("created_at", { ascending: false })
        .limit(limit);
    if (input.slug?.trim()) {
        query = query.eq("episode_slug", input.slug.trim());
    }
    const { data, error } = await query;
    if (error || !data)
        return [];
    return data.map((row) => ({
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
export async function recordSocialPost(input) {
    const database = podVerdictDatabase();
    if (!database)
        return;
    const { error } = await database.from("podverdict_social_posts").insert({
        episode_slug: input.episodeSlug,
        episode_title: input.episodeTitle,
        platforms: input.platforms,
        provider: input.provider,
        status: input.status,
        message: input.message.slice(0, 2000),
        share_url: input.shareUrl,
        provider_response: input.providerResponse === undefined
            ? null
            : input.providerResponse,
    });
    if (error) {
        console.warn("[podverdict] social post log skipped:", error.message);
    }
}
export async function saveEpisode(input) {
    const database = podVerdictDatabase();
    if (!database) {
        throw new Error("PodVerdict database is not configured. Add the Supabase service key and run podverdict_migration.sql.");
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
    const episode = rowToEpisode(data);
    if (!episode)
        throw new Error("Saved analysis could not be validated.");
    return episode;
}
export async function mergeEpisodeAnalysis(videoId, merge) {
    if (sampleByVideoId(videoId))
        return null;
    const database = podVerdictDatabase();
    if (!database)
        return null;
    const existing = await getEpisodeByVideoId(videoId);
    if (!existing)
        return null;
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
    if (error || !data)
        return null;
    return rowToEpisode(data);
}
