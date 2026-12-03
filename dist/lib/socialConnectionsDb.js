import { createClient } from "@supabase/supabase-js";
function database() {
    const url = process.env.PODVERDICT_SUPABASE_URL || process.env.SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
    if (!url || !serviceKey)
        return null;
    return createClient(url, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
    });
}
export async function getMetaConnection() {
    const db = database();
    if (!db)
        return null;
    const { data } = await db
        .from("podverdict_meta_connection")
        .select("page_id, page_name, page_access_token, ig_user_id, ig_username, threads_user_id, token_expires_at, connected_at")
        .eq("id", "default")
        .maybeSingle();
    if (!data)
        return null;
    const row = data;
    return {
        pageId: row.page_id,
        pageName: row.page_name,
        pageAccessToken: row.page_access_token,
        igUserId: row.ig_user_id,
        igUsername: row.ig_username,
        threadsUserId: row.threads_user_id,
        tokenExpiresAt: row.token_expires_at,
        connectedAt: row.connected_at,
    };
}
export async function saveMetaConnection(input) {
    const db = database();
    if (!db)
        throw new Error("Database not configured.");
    const { error } = await db.from("podverdict_meta_connection").upsert({
        id: "default",
        page_id: input.pageId,
        page_name: input.pageName,
        page_access_token: input.pageAccessToken,
        ig_user_id: input.igUserId,
        ig_username: input.igUsername,
        threads_user_id: input.threadsUserId,
        user_access_token: input.userAccessToken,
        token_expires_at: input.tokenExpiresAt?.toISOString() ?? null,
        updated_at: new Date().toISOString(),
    }, { onConflict: "id" });
    if (error)
        throw new Error(error.message);
}
export async function deleteMetaConnection() {
    const db = database();
    if (!db)
        return;
    await db.from("podverdict_meta_connection").delete().eq("id", "default");
}
export async function getLinkedInConnection() {
    const db = database();
    if (!db)
        return null;
    const { data } = await db
        .from("podverdict_linkedin_connection")
        .select("member_id, member_name, access_token, refresh_token, token_expires_at")
        .eq("id", "default")
        .maybeSingle();
    if (!data)
        return null;
    const row = data;
    const memberId = row.member_id;
    return {
        memberId,
        memberName: row.member_name,
        accessToken: row.access_token,
        refreshToken: row.refresh_token,
        authorUrn: memberId ? `urn:li:person:${memberId}` : null,
        tokenExpiresAt: row.token_expires_at,
    };
}
export async function saveLinkedInConnection(input) {
    const db = database();
    if (!db)
        throw new Error("Database not configured.");
    const { error } = await db.from("podverdict_linkedin_connection").upsert({
        id: "default",
        member_id: input.memberId,
        member_name: input.memberName,
        access_token: input.accessToken,
        refresh_token: input.refreshToken,
        token_expires_at: input.tokenExpiresAt?.toISOString() ?? null,
        updated_at: new Date().toISOString(),
    }, { onConflict: "id" });
    if (error)
        throw new Error(error.message);
}
export async function deleteLinkedInConnection() {
    const db = database();
    if (!db)
        return;
    await db.from("podverdict_linkedin_connection").delete().eq("id", "default");
}
export async function createScheduledPost(input) {
    const db = database();
    if (!db)
        throw new Error("Database not configured.");
    const { data, error } = await db
        .from("podverdict_scheduled_posts")
        .insert({
        episode_slug: input.episodeSlug,
        episode_title: input.episodeTitle,
        platforms: input.platforms,
        scheduled_at: input.scheduledAt.toISOString(),
        status: "pending",
    })
        .select("*")
        .single();
    if (error || !data)
        throw new Error(error?.message ?? "Could not schedule.");
    return rowToScheduled(data);
}
function rowToScheduled(row) {
    return {
        id: String(row.id),
        episodeSlug: String(row.episode_slug),
        episodeTitle: String(row.episode_title),
        platforms: row.platforms,
        scheduledAt: String(row.scheduled_at),
        status: String(row.status),
        lastError: row.last_error ? String(row.last_error) : null,
        attempts: Number(row.attempts ?? 0),
        publishedAt: row.published_at ? String(row.published_at) : null,
        createdAt: String(row.created_at),
    };
}
export async function listScheduledPosts(limit = 50) {
    const db = database();
    if (!db)
        return [];
    const { data } = await db
        .from("podverdict_scheduled_posts")
        .select("*")
        .in("status", ["pending", "processing", "failed"])
        .order("scheduled_at", { ascending: true })
        .limit(limit);
    return (data ?? []).map(rowToScheduled);
}
export async function listAllScheduledPosts(limit = 80) {
    const db = database();
    if (!db)
        return [];
    const { data } = await db
        .from("podverdict_scheduled_posts")
        .select("*")
        .order("scheduled_at", { ascending: false })
        .limit(limit);
    return (data ?? []).map(rowToScheduled);
}
export async function claimDueScheduledPosts(limit = 5) {
    const db = database();
    if (!db)
        return [];
    const now = new Date().toISOString();
    const { data } = await db
        .from("podverdict_scheduled_posts")
        .select("*")
        .eq("status", "pending")
        .lte("scheduled_at", now)
        .order("scheduled_at", { ascending: true })
        .limit(limit);
    const rows = (data ?? []);
    const claimed = [];
    for (const row of rows) {
        const id = String(row.id);
        const { data: updated, error } = await db
            .from("podverdict_scheduled_posts")
            .update({
            status: "processing",
            attempts: Number(row.attempts ?? 0) + 1,
            updated_at: new Date().toISOString(),
        })
            .eq("id", id)
            .eq("status", "pending")
            .select("*")
            .maybeSingle();
        if (!error && updated)
            claimed.push(rowToScheduled(updated));
    }
    return claimed;
}
export async function finishScheduledPost(id, outcome, lastError) {
    const db = database();
    if (!db)
        return;
    await db
        .from("podverdict_scheduled_posts")
        .update({
        status: outcome,
        last_error: lastError?.slice(0, 2000) ?? null,
        published_at: outcome === "published" ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
    })
        .eq("id", id);
}
export async function cancelScheduledPost(id) {
    const db = database();
    if (!db)
        return false;
    const { error } = await db
        .from("podverdict_scheduled_posts")
        .update({
        status: "cancelled",
        updated_at: new Date().toISOString(),
    })
        .eq("id", id)
        .eq("status", "pending");
    return !error;
}
