import type { EpisodeRecord } from "./types.js";

export type AutoSocialPlatform =
  | "x"
  | "linkedin"
  | "facebook"
  | "instagram"
  | "threads"
  | "reddit";

export const AUTO_SOCIAL_PLATFORMS: AutoSocialPlatform[] = [
  "x",
  "linkedin",
  "facebook",
  "instagram",
  "threads",
  "reddit",
];

/** Ayrshare platform ids (https://docs.ayrshare.com/) */
export const AYRSHARE_PLATFORM: Record<AutoSocialPlatform, string> = {
  x: "twitter",
  linkedin: "linkedin",
  facebook: "facebook",
  instagram: "instagram",
  threads: "threads",
  reddit: "reddit",
};

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

export function resolveShareUrl(slug: string, publicSiteUrl: string): string {
  const base = publicSiteUrl.replace(/\/$/, "");
  return `${base}/episode/${slug}`;
}

export function buildAutomatedPost(
  episode: EpisodeRecord,
  shareUrl: string,
  platform: AutoSocialPlatform,
): string {
  const { analysis } = episode;
  const headline = analysis.seoHeadline;
  const verdictLine = `${analysis.credibilityScore}/100 credibility · ${analysis.signalToNoiseScore}% signal/noise · ${analysis.claims.length} claims checked`;
  const quoteLine = analysis.transcriptMoments?.lineOfTheDay?.text;
  const xHook = quoteLine
    ? `“${truncate(quoteLine, 160)}”`
  : truncate(headline, 150);

  switch (platform) {
    case "x":
      return truncate(
        `${xHook}\n\n${analysis.credibilityScore}/100 · ${episode.channelName}\n\nEvidence before you hit play ↓\n${shareUrl}`,
        275,
      );
    case "linkedin":
      return [
        `Should you invest ${Math.ceil(episode.durationSeconds / 60)} minutes in this episode?`,
        "",
        headline,
        "",
        truncate(analysis.editorialVerdict, 420),
        "",
        verdictLine,
        "",
        `Full PodVerdict scorecard: ${shareUrl}`,
        "",
        "#podcasts #medialiteracy #factchecking",
      ].join("\n");
    case "facebook":
      return [
        `New on PodVerdict: “${episode.title}”`,
        "",
        headline,
        "",
        verdictLine,
        "",
        shareUrl,
      ].join("\n");
    case "instagram":
      return [
        headline,
        "",
        truncate(analysis.editorialVerdict, 380),
        "",
        `Credibility ${analysis.credibilityScore}/100 · Signal ${analysis.signalToNoiseScore}%`,
        "",
        `Scorecard: ${shareUrl}`,
        "",
        "#podverdict #podcast #factcheck",
      ].join("\n");
    case "threads":
      return truncate(
        `${headline} — ${verdictLine}. Full breakdown: ${shareUrl}`,
        500,
      );
    case "reddit":
      return truncate(
        `[PodVerdict] ${headline} (${analysis.credibilityScore}/100) — ${shareUrl}`,
        280,
      );
  }
}

export function buildWebhookPayload(
  episode: EpisodeRecord,
  shareUrl: string,
  platforms: AutoSocialPlatform[],
) {
  const posts = Object.fromEntries(
    platforms.map((platform) => [
      platform,
      buildAutomatedPost(episode, shareUrl, platform),
    ]),
  );
  return {
    event: "episode.social.publish",
    sentAt: new Date().toISOString(),
    episode: {
      slug: episode.slug,
      videoId: episode.videoId,
      title: episode.title,
      channelName: episode.channelName,
      thumbnailUrl: episode.thumbnailUrl,
      credibilityScore: episode.analysis.credibilityScore,
      signalToNoiseScore: episode.analysis.signalToNoiseScore,
    },
    shareUrl,
    platforms,
    posts,
    ayrsharePlatforms: platforms.map((p) => AYRSHARE_PLATFORM[p]),
  };
}