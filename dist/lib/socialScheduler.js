import { getEpisodeBySlug, recordSocialPost } from "./db.js";
import { claimDueScheduledPosts, finishScheduledPost, } from "./socialConnectionsDb.js";
import { publishEpisodeToSocials } from "./directSocialPublish.js";
import { resolveShareUrl } from "./socialCopy.js";
import { env } from "../config/env.js";
let running = false;
export async function processScheduledPosts() {
    if (running)
        return;
    running = true;
    try {
        const due = await claimDueScheduledPosts(5);
        for (const job of due) {
            const episode = await getEpisodeBySlug(job.episodeSlug);
            if (!episode) {
                await finishScheduledPost(job.id, "failed", `Episode not found: ${job.episodeSlug}`);
                continue;
            }
            const platforms = job.platforms.filter((p) => [
                "x",
                "linkedin",
                "facebook",
                "instagram",
                "threads",
                "reddit",
            ].includes(p));
            if (platforms.length === 0) {
                await finishScheduledPost(job.id, "failed", "No valid platforms.");
                continue;
            }
            try {
                const shareUrl = resolveShareUrl(episode.slug, env.publicSiteUrl);
                const result = await publishEpisodeToSocials(episode, platforms);
                await recordSocialPost({
                    episodeSlug: episode.slug,
                    episodeTitle: episode.title,
                    platforms,
                    provider: result.provider,
                    status: result.ok ? "success" : "failed",
                    message: `[scheduled] ${result.message}`,
                    shareUrl,
                    providerResponse: result.details,
                });
                await finishScheduledPost(job.id, result.ok ? "published" : "failed", result.ok ? undefined : result.message);
            }
            catch (err) {
                const message = err instanceof Error ? err.message : "Scheduler publish failed.";
                await finishScheduledPost(job.id, "failed", message);
            }
        }
    }
    finally {
        running = false;
    }
}
export function startSocialScheduler() {
    const intervalMs = 60_000;
    void processScheduledPosts();
    setInterval(() => {
        void processScheduledPosts();
    }, intervalMs);
    console.log("[podverdict] social scheduler running every 60s");
}
