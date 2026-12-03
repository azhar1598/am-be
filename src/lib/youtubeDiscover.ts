import { spawn } from "node:child_process";

import { env } from "../config/env.js";
import {
  getDiscoverPodcaster,
  type DiscoverPodcasterOption,
} from "./discoverPodcasters.js";
import { getEpisodeByVideoId } from "./db.js";
import { canonicalYouTubeUrl } from "./youtube.js";
import { ytDlpAuthArgs } from "./ytDlpAuth.js";

export type DiscoverPodcastItem = {
  videoId: string;
  youtubeUrl: string;
  title: string;
  channelName: string;
  thumbnailUrl: string;
  publishedAt: string | null;
  viewCount: number | null;
  alreadyAnalyzed: boolean;
  analyzedSlug: string | null;
};

export type DiscoverPodcastsResult = {
  source: "youtube_api" | "yt_dlp";
  query: string;
  podcaster?: { id: string; label: string; handle: string };
  items: DiscoverPodcastItem[];
  notice?: string;
};

function resolveYtDlp(): string {
  const fromEnv = process.env.PODVERDICT_YT_DLP?.trim();
  return fromEnv || "yt-dlp";
}

function runYtDlpJson(urlOrSearch: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const ytDlp = resolveYtDlp();
    const child = spawn(
      ytDlp,
      [
        "--flat-playlist",
        "-J",
        ...ytDlpAuthArgs(),
        urlOrSearch,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c: Buffer) => {
      stdout += c.toString();
    });
    child.stderr.on("data", (c: Buffer) => {
      stderr += c.toString();
    });
    child.on("error", (err) => reject(err));
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || `yt-dlp exited ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error("yt-dlp returned invalid JSON"));
      }
    });
  });
}

async function annotateAnalyzed(
  items: Omit<DiscoverPodcastItem, "alreadyAnalyzed" | "analyzedSlug">[],
): Promise<DiscoverPodcastItem[]> {
  const labeled = await Promise.all(
    items.map(async (item) => {
      const existing = await getEpisodeByVideoId(item.videoId);
      return {
        ...item,
        alreadyAnalyzed: Boolean(existing),
        analyzedSlug: existing?.slug ?? null,
      };
    }),
  );
  return labeled.sort((a, b) => {
    const av = a.viewCount ?? 0;
    const bv = b.viewCount ?? 0;
    return bv - av;
  });
}

async function resolveChannelId(
  podcaster: DiscoverPodcasterOption,
): Promise<string | null> {
  if (podcaster.channelId) return podcaster.channelId;
  const key = env.youtubeApiKey.trim();
  if (!key) return null;
  const handle = podcaster.handle.replace(/^@/, "");
  const params = new URLSearchParams({
    part: "id",
    forHandle: handle,
    key,
  });
  const res = await fetch(
    `https://www.googleapis.com/youtube/v3/channels?${params}`,
    { signal: AbortSignal.timeout(12_000) },
  );
  if (!res.ok) return null;
  const data = (await res.json()) as { items?: { id?: string }[] };
  return data.items?.[0]?.id ?? null;
}

async function discoverViaYouTubeApiChannel(
  channelId: string,
  topic: string,
  days: number,
  limit: number,
  channelLabel: string,
): Promise<DiscoverPodcastItem[]> {
  const key = env.youtubeApiKey.trim();
  if (!key) throw new Error("no_youtube_api_key");

  const publishedAfter = new Date(
    Date.now() - days * 24 * 60 * 60 * 1000,
  ).toISOString();

  const searchParams = new URLSearchParams({
    part: "snippet",
    type: "video",
    channelId,
    order: "date",
    publishedAfter,
    maxResults: String(Math.min(50, Math.max(5, limit))),
    key,
  });
  if (topic.trim()) {
    searchParams.set("q", topic.trim());
  }

  const searchRes = await fetch(
    `https://www.googleapis.com/youtube/v3/search?${searchParams}`,
    { signal: AbortSignal.timeout(15_000) },
  );
  if (!searchRes.ok) {
    const errText = await searchRes.text();
    throw new Error(
      `YouTube channel search failed (${searchRes.status}): ${errText.slice(0, 200)}`,
    );
  }
  const searchData = (await searchRes.json()) as {
    items?: { id?: { videoId?: string } }[];
  };
  const videoIds = (searchData.items ?? [])
    .map((i) => i.id?.videoId)
    .filter((id): id is string => Boolean(id));
  if (videoIds.length === 0) return [];

  const statsParams = new URLSearchParams({
    part: "statistics,snippet,contentDetails",
    id: videoIds.join(","),
    key,
  });
  const statsRes = await fetch(
    `https://www.googleapis.com/youtube/v3/videos?${statsParams}`,
    { signal: AbortSignal.timeout(15_000) },
  );
  const statsData = statsRes.ok
    ? ((await statsRes.json()) as {
        items?: {
          id?: string;
          statistics?: { viewCount?: string };
          snippet?: {
            title?: string;
            channelTitle?: string;
            publishedAt?: string;
            thumbnails?: { medium?: { url?: string }; high?: { url?: string } };
          };
        }[];
      })
    : { items: [] };

  const base: Omit<DiscoverPodcastItem, "alreadyAnalyzed" | "analyzedSlug">[] =
    [];
  for (const full of statsData.items ?? []) {
    const id = full.id;
    const snip = full.snippet;
    if (!id || !snip?.title) continue;
    const thumb =
      snip.thumbnails?.high?.url ||
      snip.thumbnails?.medium?.url ||
      `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
    base.push({
      videoId: id,
      youtubeUrl: canonicalYouTubeUrl(id),
      title: snip.title,
      channelName: snip.channelTitle ?? channelLabel,
      thumbnailUrl: thumb,
      publishedAt: snip.publishedAt ?? null,
      viewCount: full.statistics?.viewCount
        ? Number(full.statistics.viewCount)
        : null,
    });
  }

  return annotateAnalyzed(base);
}

async function discoverViaChannelYtDlp(
  podcaster: DiscoverPodcasterOption,
  limit: number,
  topic: string,
): Promise<DiscoverPodcastItem[]> {
  const handle = podcaster.handle.startsWith("@")
    ? podcaster.handle
    : `@${podcaster.handle}`;
  const channelVideos = `https://www.youtube.com/${handle}/videos`;
  const raw = (await runYtDlpJson(channelVideos)) as {
    entries?: {
      id?: string;
      title?: string;
      uploader?: string;
      channel?: string;
      thumbnails?: { url?: string }[];
      thumbnail?: string;
      view_count?: number;
      upload_date?: string;
    }[];
  };

  let entries = raw.entries ?? [];
  const topicLower = topic.trim().toLowerCase();
  if (topicLower) {
    entries = entries.filter((e) =>
      (e.title ?? "").toLowerCase().includes(topicLower),
    );
  }
  entries = entries.slice(0, limit);

  const base: Omit<DiscoverPodcastItem, "alreadyAnalyzed" | "analyzedSlug">[] =
    [];
  for (const entry of entries) {
    const id = entry.id;
    if (!id || !entry.title) continue;
    const upload =
      entry.upload_date && /^\d{8}$/.test(entry.upload_date)
        ? `${entry.upload_date.slice(0, 4)}-${entry.upload_date.slice(4, 6)}-${entry.upload_date.slice(6, 8)}T00:00:00Z`
        : null;
    base.push({
      videoId: id,
      youtubeUrl: canonicalYouTubeUrl(id),
      title: entry.title,
      channelName: entry.uploader ?? entry.channel ?? podcaster.label,
      thumbnailUrl:
        entry.thumbnails?.[0]?.url ||
        entry.thumbnail ||
        `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      publishedAt: upload,
      viewCount:
        typeof entry.view_count === "number" ? entry.view_count : null,
    });
  }

  return annotateAnalyzed(base);
}

async function discoverViaYouTubeApi(
  query: string,
  days: number,
  limit: number,
): Promise<DiscoverPodcastItem[]> {
  const key = env.youtubeApiKey.trim();
  if (!key) throw new Error("no_youtube_api_key");

  const publishedAfter = new Date(
    Date.now() - days * 24 * 60 * 60 * 1000,
  ).toISOString();

  const searchParams = new URLSearchParams({
    part: "snippet",
    type: "video",
    q: query,
    order: "viewCount",
    publishedAfter,
    videoDuration: "long",
    relevanceLanguage: "en",
    maxResults: String(Math.min(50, Math.max(5, limit))),
    key,
  });

  const searchRes = await fetch(
    `https://www.googleapis.com/youtube/v3/search?${searchParams}`,
    { signal: AbortSignal.timeout(15_000) },
  );
  if (!searchRes.ok) {
    const errText = await searchRes.text();
    throw new Error(`YouTube search failed (${searchRes.status}): ${errText.slice(0, 200)}`);
  }
  const searchData = (await searchRes.json()) as {
    items?: {
      id?: { videoId?: string };
      snippet?: {
        title?: string;
        channelTitle?: string;
        publishedAt?: string;
        thumbnails?: { medium?: { url?: string }; high?: { url?: string } };
      };
    }[];
  };

  const videoIds = (searchData.items ?? [])
    .map((i) => i.id?.videoId)
    .filter((id): id is string => Boolean(id));
  if (videoIds.length === 0) return [];

  const statsParams = new URLSearchParams({
    part: "statistics,snippet",
    id: videoIds.join(","),
    key,
  });
  const statsRes = await fetch(
    `https://www.googleapis.com/youtube/v3/videos?${statsParams}`,
    { signal: AbortSignal.timeout(15_000) },
  );
  const statsData = statsRes.ok
    ? ((await statsRes.json()) as {
        items?: {
          id?: string;
          statistics?: { viewCount?: string };
          snippet?: {
            title?: string;
            channelTitle?: string;
            publishedAt?: string;
            thumbnails?: { medium?: { url?: string }; high?: { url?: string } };
          };
        }[];
      })
    : { items: [] };

  const byId = new Map(
    (statsData.items ?? []).map((v) => [v.id ?? "", v]),
  );

  const base: Omit<DiscoverPodcastItem, "alreadyAnalyzed" | "analyzedSlug">[] =
    [];
  for (const id of videoIds) {
    const searchSnip = searchData.items?.find((i) => i.id?.videoId === id)
      ?.snippet;
    const full = byId.get(id);
    const snip = full?.snippet ?? searchSnip;
    if (!snip?.title) continue;
    const thumb =
      snip.thumbnails?.high?.url ||
      snip.thumbnails?.medium?.url ||
      `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
    base.push({
      videoId: id,
      youtubeUrl: canonicalYouTubeUrl(id),
      title: snip.title,
      channelName: snip.channelTitle ?? "YouTube",
      thumbnailUrl: thumb,
      publishedAt: snip.publishedAt ?? null,
      viewCount: full?.statistics?.viewCount
        ? Number(full.statistics.viewCount)
        : null,
    });
  }

  return annotateAnalyzed(base);
}

async function discoverViaYtDlp(
  query: string,
  limit: number,
): Promise<DiscoverPodcastItem[]> {
  const search = `ytsearch${Math.min(25, Math.max(5, limit))}:${query}`;
  const raw = (await runYtDlpJson(search)) as {
    entries?: {
      id?: string;
      title?: string;
      uploader?: string;
      channel?: string;
      thumbnails?: { url?: string }[];
      thumbnail?: string;
      view_count?: number;
      upload_date?: string;
    }[];
  };

  const entries = raw.entries ?? [];
  const base: Omit<DiscoverPodcastItem, "alreadyAnalyzed" | "analyzedSlug">[] =
    [];

  for (const entry of entries) {
    const id = entry.id;
    if (!id || !entry.title) continue;
    const upload =
      entry.upload_date && /^\d{8}$/.test(entry.upload_date)
        ? `${entry.upload_date.slice(0, 4)}-${entry.upload_date.slice(4, 6)}-${entry.upload_date.slice(6, 8)}T00:00:00Z`
        : null;
    base.push({
      videoId: id,
      youtubeUrl: canonicalYouTubeUrl(id),
      title: entry.title,
      channelName: entry.uploader ?? entry.channel ?? "YouTube",
      thumbnailUrl:
        entry.thumbnails?.[0]?.url ||
        entry.thumbnail ||
        `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      publishedAt: upload,
      viewCount:
        typeof entry.view_count === "number" ? entry.view_count : null,
    });
  }

  return annotateAnalyzed(base);
}

async function discoverForPodcaster(
  podcaster: DiscoverPodcasterOption,
  topic: string,
  days: number,
  limit: number,
): Promise<DiscoverPodcastsResult> {
  const queryLabel = topic.trim()
    ? `${podcaster.label} · ${topic.trim()}`
    : podcaster.label;
  const meta = {
    id: podcaster.id,
    label: podcaster.label,
    handle: podcaster.handle,
  };

  if (env.youtubeApiKey.trim()) {
    try {
      const channelId = await resolveChannelId(podcaster);
      if (!channelId) {
        throw new Error(`Could not resolve channel for ${podcaster.handle}`);
      }
      const items = await discoverViaYouTubeApiChannel(
        channelId,
        topic,
        days,
        limit,
        podcaster.label,
      );
      return { source: "youtube_api", query: queryLabel, podcaster: meta, items };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const items = await discoverViaChannelYtDlp(podcaster, limit, topic);
      return {
        source: "yt_dlp",
        query: queryLabel,
        podcaster: meta,
        items,
        notice: `YouTube API channel search failed (${message}). Using ${podcaster.handle} uploads via yt-dlp.`,
      };
    }
  }

  const items = await discoverViaChannelYtDlp(podcaster, limit, topic);
  return {
    source: "yt_dlp",
    query: queryLabel,
    podcaster: meta,
    items,
    notice: `Listing recent uploads from ${podcaster.handle}. Add YOUTUBE_API_KEY for date filters.`,
  };
}

export async function discoverPopularPodcasts(options?: {
  podcasterId?: string;
  query?: string;
  days?: number;
  limit?: number;
}): Promise<DiscoverPodcastsResult> {
  const days = Math.min(90, Math.max(7, options?.days ?? 30));
  const limit = Math.min(30, Math.max(5, options?.limit ?? 18));
  const topic = (options?.query ?? "").trim();

  const podcaster = getDiscoverPodcaster(options?.podcasterId);
  if (podcaster) {
    return discoverForPodcaster(podcaster, topic, days, limit);
  }

  const query =
    topic || "podcast full episode interview";

  if (env.youtubeApiKey.trim()) {
    try {
      const items = await discoverViaYouTubeApi(query, days, limit);
      return { source: "youtube_api", query, items };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const fallback = await discoverViaYtDlp(query, limit);
      return {
        source: "yt_dlp",
        query,
        items: fallback,
        notice: `YouTube API failed (${message}). Showing yt-dlp search instead.`,
      };
    }
  }

  const items = await discoverViaYtDlp(query, limit);
  return {
    source: "yt_dlp",
    query,
    items,
    notice:
      "Set YOUTUBE_API_KEY for richer discover (views, recent filter). Using yt-dlp search.",
  };
}