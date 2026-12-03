import { env } from "../config/env.js";
import {
  publishEpisodeToSocials as publishDirect,
  publishStatusConnections,
} from "./directSocialPublish.js";
import type { AutoSocialPlatform } from "./socialCopy.js";
import type { EpisodeRecord } from "./types.js";
import type { DirectPublishResult } from "./directSocialPublish.js";

export type PublishResult = DirectPublishResult;

export async function publishEpisodeToSocials(
  episode: EpisodeRecord,
  platforms: AutoSocialPlatform[],
): Promise<PublishResult> {
  return publishDirect(episode, platforms);
}

export async function adminPublishStatus() {
  const connections = await publishStatusConnections();
  const legacyProvider = env.ayrshareApiKey
    ? "ayrshare"
    : env.socialWebhookUrl
      ? "webhook"
      : "none";

  const directProvider =
    connections.metaConfigured || connections.linkedinConfigured
      ? "direct"
      : legacyProvider;

  return {
    adminConfigured: Boolean(env.adminSecret),
    geminiConfigured: Boolean(env.geminiApiKey),
    youtubeDiscoverConfigured: Boolean(env.youtubeApiKey),
    ayrshareConfigured: Boolean(env.ayrshareApiKey),
    webhookConfigured: Boolean(env.socialWebhookUrl),
    publicSiteUrl: env.publicSiteUrl,
    provider: directProvider,
    ...connections,
  };
}