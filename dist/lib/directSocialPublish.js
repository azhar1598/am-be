import { env } from "../config/env.js";
import { getLinkedInConnection, getMetaConnection, } from "./socialConnectionsDb.js";
import { AYRSHARE_PLATFORM, buildAutomatedPost, buildWebhookPayload, resolveShareUrl, } from "./socialCopy.js";
import { publishFacebookPagePost, publishInstagramImagePost, publishThreadsTextPost, } from "./metaGraph.js";
import { publishLinkedInPost } from "./linkedinPublish.js";
const META_PLATFORMS = new Set([
    "facebook",
    "instagram",
    "threads",
]);
async function publishViaAyrshare(episode, shareUrl, platforms) {
    const apiKey = env.ayrshareApiKey;
    if (!apiKey) {
        throw new Error("AYRSHARE_API_KEY is not configured.");
    }
    const ayrsharePlatforms = platforms.map((p) => AYRSHARE_PLATFORM[p]);
    const primary = platforms.includes("linkedin")
        ? buildAutomatedPost(episode, shareUrl, "linkedin")
        : buildAutomatedPost(episode, shareUrl, platforms[0]);
    const body = {
        post: primary,
        platforms: ayrsharePlatforms,
        mediaUrls: [episode.thumbnailUrl],
        shortenLinks: false,
    };
    if (platforms.includes("instagram")) {
        body.instagramOptions = {
            caption: buildAutomatedPost(episode, shareUrl, "instagram"),
        };
    }
    if (platforms.includes("x")) {
        body.twitterOptions = { tweet: buildAutomatedPost(episode, shareUrl, "x") };
    }
    const response = await fetch("https://api.ayrshare.com/api/post", {
        method: "POST",
        headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
    });
    const data = (await response.json().catch(() => ({})));
    if (!response.ok) {
        return {
            ok: false,
            provider: "ayrshare",
            message: String(data.message ?? `Ayrshare error (${response.status})`),
            platforms,
            details: data,
        };
    }
    return {
        ok: true,
        provider: "ayrshare",
        message: `Posted via Ayrshare: ${ayrsharePlatforms.join(", ")}.`,
        platforms,
        details: data,
    };
}
async function publishViaWebhook(episode, shareUrl, platforms) {
    const url = env.socialWebhookUrl;
    if (!url)
        throw new Error("PODVERDICT_SOCIAL_WEBHOOK_URL is not configured.");
    const payload = buildWebhookPayload(episode, shareUrl, platforms);
    const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
        const text = await response.text().catch(() => "");
        return {
            ok: false,
            provider: "webhook",
            message: `Webhook failed (${response.status}): ${text.slice(0, 200)}`,
            platforms,
        };
    }
    return {
        ok: true,
        provider: "webhook",
        message: "Sent to automation webhook.",
        platforms,
    };
}
export async function publishEpisodeToSocials(episode, platforms) {
    const shareUrl = resolveShareUrl(episode.slug, env.publicSiteUrl);
    const meta = await getMetaConnection();
    const linkedin = await getLinkedInConnection();
    const directPlatforms = platforms.filter((p) => META_PLATFORMS.has(p) || p === "linkedin");
    const externalPlatforms = platforms.filter((p) => !META_PLATFORMS.has(p) && p !== "linkedin");
    const results = [];
    const failures = [];
    const details = {};
    for (const platform of directPlatforms) {
        try {
            if (platform === "facebook") {
                if (!meta) {
                    failures.push("facebook: connect Meta in /admin");
                    continue;
                }
                const message = buildAutomatedPost(episode, shareUrl, "facebook");
                const post = await publishFacebookPagePost({
                    pageId: meta.pageId,
                    pageAccessToken: meta.pageAccessToken,
                    message,
                    link: shareUrl,
                });
                details.facebook = post;
                results.push("facebook");
            }
            else if (platform === "instagram") {
                if (!meta?.igUserId) {
                    failures.push("instagram: link Instagram Business to your Facebook Page, then reconnect Meta");
                    continue;
                }
                const caption = buildAutomatedPost(episode, shareUrl, "instagram");
                const post = await publishInstagramImagePost({
                    igUserId: meta.igUserId,
                    accessToken: meta.pageAccessToken,
                    imageUrl: episode.thumbnailUrl,
                    caption,
                });
                details.instagram = post;
                results.push("instagram");
            }
            else if (platform === "threads") {
                if (!meta?.threadsUserId) {
                    failures.push("threads: connect a Threads profile to IG, add threads scopes, reconnect Meta");
                    continue;
                }
                const text = buildAutomatedPost(episode, shareUrl, "threads");
                const post = await publishThreadsTextPost({
                    threadsUserId: meta.threadsUserId,
                    accessToken: meta.pageAccessToken,
                    text,
                    link: shareUrl,
                });
                details.threads = post;
                results.push("threads");
            }
            else if (platform === "linkedin") {
                if (!linkedin) {
                    failures.push("linkedin: connect LinkedIn in /admin");
                    continue;
                }
                const commentary = buildAutomatedPost(episode, shareUrl, "linkedin");
                const post = await publishLinkedInPost(linkedin, commentary, shareUrl);
                details.linkedin = post;
                results.push("linkedin");
            }
        }
        catch (err) {
            failures.push(`${platform}: ${err instanceof Error ? err.message : "failed"}`);
        }
    }
    if (externalPlatforms.length > 0) {
        if (env.ayrshareApiKey) {
            const ext = await publishViaAyrshare(episode, shareUrl, externalPlatforms);
            if (ext.ok)
                results.push(...externalPlatforms);
            else
                failures.push(`ayrshare: ${ext.message}`);
        }
        else if (env.socialWebhookUrl) {
            const ext = await publishViaWebhook(episode, shareUrl, externalPlatforms);
            if (ext.ok)
                results.push(...externalPlatforms);
            else
                failures.push(`webhook: ${ext.message}`);
        }
        else if (externalPlatforms.includes("x")) {
            failures.push("x: no API configured — use Share to social on the episode (manual) or add X API keys later");
        }
        else {
            failures.push(`${externalPlatforms.join(", ")}: need webhook/Ayrshare or direct API (not built yet)`);
        }
    }
    if (results.length === 0 && failures.length > 0) {
        return {
            ok: false,
            provider: meta || linkedin ? "mixed" : "none",
            message: failures.join("; "),
            platforms,
            details,
        };
    }
    const message = [
        results.length ? `Posted: ${results.join(", ")}.` : "",
        failures.length ? `Skipped/failed: ${failures.join("; ")}.` : "",
    ]
        .filter(Boolean)
        .join(" ");
    return {
        ok: results.length > 0,
        provider: results.length && failures.length
            ? "mixed"
            : meta || linkedin
                ? "meta"
                : env.ayrshareApiKey
                    ? "ayrshare"
                    : "webhook",
        message: message || "Nothing published.",
        platforms,
        details,
    };
}
export async function publishStatusConnections() {
    const meta = await getMetaConnection();
    const linkedin = await getLinkedInConnection();
    return {
        metaConfigured: Boolean(meta),
        metaPageName: meta?.pageName ?? null,
        instagramConnected: Boolean(meta?.igUserId),
        threadsConnected: Boolean(meta?.threadsUserId),
        linkedinConfigured: Boolean(linkedin),
        linkedinMemberName: linkedin?.memberName ?? null,
        metaAppConfigured: Boolean(env.metaAppId && env.metaAppSecret),
        linkedinAppConfigured: Boolean(env.linkedinClientId && env.linkedinClientSecret),
    };
}
