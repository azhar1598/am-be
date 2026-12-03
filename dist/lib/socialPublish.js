import { env } from "../config/env.js";
import { publishEpisodeToSocials as publishDirect, publishStatusConnections, } from "./directSocialPublish.js";
export async function publishEpisodeToSocials(episode, platforms) {
    return publishDirect(episode, platforms);
}
export async function adminPublishStatus() {
    const connections = await publishStatusConnections();
    const legacyProvider = env.ayrshareApiKey
        ? "ayrshare"
        : env.socialWebhookUrl
            ? "webhook"
            : "none";
    const directProvider = connections.metaConfigured || connections.linkedinConfigured
        ? "direct"
        : legacyProvider;
    return {
        adminConfigured: Boolean(env.adminSecret),
        ayrshareConfigured: Boolean(env.ayrshareApiKey),
        webhookConfigured: Boolean(env.socialWebhookUrl),
        publicSiteUrl: env.publicSiteUrl,
        provider: directProvider,
        ...connections,
    };
}
