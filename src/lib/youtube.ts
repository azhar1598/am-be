const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

export function normalizeYouTubeVideoId(input: string): string | null {
  const value = input.trim();
  if (VIDEO_ID_PATTERN.test(value)) return value;

  let url: URL;
  try {
    url = new URL(value.startsWith("http") ? value : `https://${value}`);
  } catch {
    return null;
  }

  const hostname = url.hostname.replace(/^www\./, "").toLowerCase();
  let candidate: string | null = null;

  if (hostname === "youtu.be") {
    candidate = url.pathname.split("/").filter(Boolean)[0] ?? null;
  } else if (
    hostname === "youtube.com" ||
    hostname === "m.youtube.com" ||
    hostname === "music.youtube.com"
  ) {
    if (url.pathname === "/watch") {
      candidate = url.searchParams.get("v");
    } else {
      const segments = url.pathname.split("/").filter(Boolean);
      if (["embed", "shorts", "live"].includes(segments[0] ?? "")) {
        candidate = segments[1] ?? null;
      }
    }
  }

  return candidate && VIDEO_ID_PATTERN.test(candidate) ? candidate : null;
}

export function canonicalYouTubeUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export function episodeSlug(headline: string): string {
  const slug = headline
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90)
    .replace(/-+$/g, "");
  return slug || "youtube-video-analysis";
}

export function formatTimestamp(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export type YouTubeChapterMarker = {
  title: string;
  timestampSeconds: number;
};

export type YouTubeLinkDetails = {
  videoId: string;
  youtubeUrl: string;
  title: string;
  channelName: string;
  thumbnailUrl: string;
  description: string;
  durationSeconds: number | null;
  keywords: string[];
  publishedAt: string | null;
  youtubeCategory: string | null;
  hasCaptions: boolean;
  captionLanguages: string[];
  channelReachLabel: string | null;
  isLiveRecording: boolean;
  officialChapters: YouTubeChapterMarker[];
  descriptionChapters: YouTubeChapterMarker[];
};

/**
 * Fetch public page metadata for a YouTube link (no video download / frame sampling).
 */
export async function fetchYouTubeLinkDetails(
  videoId: string,
): Promise<YouTubeLinkDetails> {
  const youtubeUrl = canonicalYouTubeUrl(videoId);
  const thumbnailUrl = `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;

  const [oembed, watchHtml] = await Promise.all([
    fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(youtubeUrl)}&format=json`,
      { signal: AbortSignal.timeout(8000) },
    )
      .then(async (response) => {
        if (!response.ok) return null;
        return (await response.json()) as {
          title?: string;
          author_name?: string;
          thumbnail_url?: string;
        };
      })
      .catch(() => null),
    fetch(youtubeUrl, {
      headers: {
        "Accept-Language": "en-US,en;q=0.9",
        "User-Agent":
          "Mozilla/5.0 (compatible; PodVerdictBot/1.0; +https://localhost)",
      },
      signal: AbortSignal.timeout(12_000),
    })
      .then(async (response) => (response.ok ? response.text() : ""))
      .catch(() => ""),
  ]);

  const title =
    oembed?.title?.trim() ||
    extractMeta(watchHtml, "og:title") ||
    extractMeta(watchHtml, "title") ||
    "YouTube video";
  const channelName =
    oembed?.author_name?.trim() ||
    extractMeta(watchHtml, "og:video:tag") ||
    extractJsonString(watchHtml, "ownerChannelName") ||
    "YouTube";
  const description =
    extractMeta(watchHtml, "og:description") ||
    extractMeta(watchHtml, "description") ||
    extractJsonString(watchHtml, "shortDescription") ||
    "";
  const durationSeconds =
    parseDurationSeconds(watchHtml) ||
    parseIso8601Duration(extractMeta(watchHtml, "duration", "itemprop"));
  const keywords = extractKeywords(watchHtml);
  const descriptionText = description.slice(0, 8000);
  const officialChapters = extractOfficialChapters(watchHtml);
  const descriptionChapters = parseDescriptionChapters(descriptionText);
  const captionLanguages = extractCaptionLanguages(watchHtml);

  return {
    videoId,
    youtubeUrl,
    title,
    channelName,
    thumbnailUrl: oembed?.thumbnail_url || thumbnailUrl,
    description: descriptionText,
    durationSeconds,
    keywords,
    publishedAt: extractPublishedAt(watchHtml),
    youtubeCategory: extractJsonString(watchHtml, "category") || null,
    hasCaptions: captionLanguages.length > 0,
    captionLanguages,
    channelReachLabel: extractChannelReachLabel(watchHtml),
    isLiveRecording: /"isLiveContent"\s*:\s*true/.test(watchHtml),
    officialChapters,
    descriptionChapters,
  };
}

function extractPublishedAt(html: string): string | null {
  if (!html) return null;
  const upload =
    extractJsonString(html, "uploadDate") ||
    extractJsonString(html, "publishDate") ||
    extractMeta(html, "datePublished", "itemprop");
  return upload || null;
}

function extractChannelReachLabel(html: string): string | null {
  if (!html) return null;
  const match = html.match(
    /"subscriberCountText":\{"accessibility":\{"accessibilityData":\{"label":"((?:\\.|[^"\\])*)"/,
  );
  return match?.[1] ? decodeJsonString(match[1]).trim() : null;
}

function extractCaptionLanguages(html: string): string[] {
  if (!html) return [];
  const index = html.indexOf('"captionTracks"');
  if (index === -1) return [];
  const slice = html.slice(index, index + 80_000);
  const languages = new Set<string>();
  const pattern = /"languageCode":"([^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(slice)) !== null) {
    languages.add(match[1]);
    if (languages.size >= 12) break;
  }
  return [...languages];
}

function extractOfficialChapters(html: string): YouTubeChapterMarker[] {
  if (!html) return [];
  const pattern =
    /chapterRenderer":\{"title":\{"simpleText":"((?:\\.|[^"\\])*)"\},"timeRangeStartMillis":(\d+)/g;
  const chapters: YouTubeChapterMarker[] = [];
  const seen = new Set<number>();
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html)) !== null) {
    const timestampSeconds = Math.floor(Number(match[2]) / 1000);
    if (!Number.isFinite(timestampSeconds) || seen.has(timestampSeconds)) {
      continue;
    }
    seen.add(timestampSeconds);
    let title = match[1];
    try {
      title = JSON.parse(`"${title}"`) as string;
    } catch {
      title = decodeJsonString(title);
    }
    if (!title.trim()) continue;
    chapters.push({ title: title.trim(), timestampSeconds });
  }
  return chapters
    .sort((a, b) => a.timestampSeconds - b.timestampSeconds)
    .slice(0, 40);
}

export function parseDescriptionChapters(
  description: string,
): YouTubeChapterMarker[] {
  if (!description) return [];
  const chapters: YouTubeChapterMarker[] = [];
  const seen = new Set<number>();

  for (const line of description.split(/\r?\n/)) {
    const trimmed = line.trim();
    const match =
      trimmed.match(/^(\d{1,2}:\d{2}:\d{2})\s+(.+)$/) ||
      trimmed.match(/^(\d{1,2}:\d{2})\s+(.+)$/);
    if (!match) continue;

    const timestampSeconds = parseChapterTimeToken(match[1]);
    const title = match[2].trim();
    if (timestampSeconds === null || !title || seen.has(timestampSeconds)) {
      continue;
    }
    seen.add(timestampSeconds);
    chapters.push({ title, timestampSeconds });
  }

  return chapters
    .sort((a, b) => a.timestampSeconds - b.timestampSeconds)
    .slice(0, 40);
}

function parseChapterTimeToken(token: string): number | null {
  const parts = token.split(":").map(Number);
  if (parts.some((part) => !Number.isFinite(part))) return null;
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  return null;
}

function extractMeta(
  html: string,
  property: string,
  attr: "property" | "name" | "itemprop" = "property",
): string {
  if (!html) return "";
  const patterns = [
    new RegExp(
      `<meta[^>]+${attr}=["']${property}["'][^>]+content=["']([^"']+)["']`,
      "i",
    ),
    new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+${attr}=["']${property}["']`,
      "i",
    ),
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) return decodeHtml(match[1]).trim();
  }
  return "";
}

function extractJsonString(html: string, key: string): string {
  if (!html) return "";
  const match = html.match(new RegExp(`"${key}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"`));
  return match?.[1] ? decodeJsonString(match[1]).trim() : "";
}

function parseDurationSeconds(html: string): number | null {
  if (!html) return null;
  const lengthMatch = html.match(/"lengthSeconds"\s*:\s*"(\d+)"/);
  if (lengthMatch?.[1]) {
    const value = Number(lengthMatch[1]);
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  const approxMatch = html.match(/"approxDurationMs"\s*:\s*"(\d+)"/);
  if (approxMatch?.[1]) {
    const value = Math.round(Number(approxMatch[1]) / 1000);
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  return null;
}

function parseIso8601Duration(value: string): number | null {
  if (!value) return null;
  const match = value.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/i);
  if (!match) return null;
  const hours = Number(match[1] || 0);
  const minutes = Number(match[2] || 0);
  const seconds = Number(match[3] || 0);
  const total = hours * 3600 + minutes * 60 + seconds;
  return total > 0 ? total : null;
}

function extractKeywords(html: string): string[] {
  const raw =
    extractMeta(html, "keywords", "name") ||
    extractJsonString(html, "keywords");
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map(String).map((k) => k.trim()).filter(Boolean).slice(0, 20);
    }
  } catch {
    // comma-separated
  }
  return raw
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean)
    .slice(0, 20);
}

function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function decodeJsonString(value: string): string {
  try {
    return JSON.parse(`"${value}"`);
  } catch {
    return value.replace(/\\n/g, "\n").replace(/\\"/g, '"');
  }
}
