const GRAPH = "https://graph.facebook.com/v21.0";
async function graphGet(path, params) {
    const url = new URL(`${GRAPH}${path}`);
    for (const [k, v] of Object.entries(params))
        url.searchParams.set(k, v);
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    const data = (await response.json());
    if (!response.ok || data.error) {
        throw new Error(data.error?.message ?? `Graph GET failed (${response.status})`);
    }
    return data;
}
async function graphPost(path, params) {
    const body = new URLSearchParams(params);
    const response = await fetch(`${GRAPH}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
        signal: AbortSignal.timeout(45_000),
    });
    const data = (await response.json());
    if (!response.ok || data.error) {
        throw new Error(data.error?.message ?? `Graph POST failed (${response.status})`);
    }
    return data;
}
export async function exchangeCodeForToken(code, redirectUri, appId, appSecret) {
    return graphGet("/oauth/access_token", {
        client_id: appId,
        client_secret: appSecret,
        redirect_uri: redirectUri,
        code,
    });
}
export async function exchangeLongLivedUserToken(shortToken, appId, appSecret) {
    return graphGet("/oauth/access_token", {
        grant_type: "fb_exchange_token",
        client_id: appId,
        client_secret: appSecret,
        fb_exchange_token: shortToken,
    });
}
export async function listUserPages(userAccessToken) {
    const data = await graphGet("/me/accounts", {
        access_token: userAccessToken,
        fields: "id,name,access_token,instagram_business_account",
    });
    return data.data ?? [];
}
export async function getInstagramUsername(igUserId, accessToken) {
    const data = await graphGet(`/${igUserId}`, {
        fields: "username",
        access_token: accessToken,
    });
    return data.username ?? null;
}
export async function getThreadsUserId(igUserId, accessToken) {
    try {
        const data = await graphGet(`/${igUserId}`, {
            fields: "connected_threads_user",
            access_token: accessToken,
        });
        return data.connected_threads_user?.id ?? null;
    }
    catch {
        return null;
    }
}
export async function publishFacebookPagePost(input) {
    const params = {
        message: input.message,
        access_token: input.pageAccessToken,
    };
    if (input.link)
        params.link = input.link;
    return graphPost(`/${input.pageId}/feed`, params);
}
export async function publishInstagramImagePost(input) {
    const container = await graphPost(`/${input.igUserId}/media`, {
        image_url: input.imageUrl,
        caption: input.caption,
        access_token: input.accessToken,
    });
    return graphPost(`/${input.igUserId}/media_publish`, {
        creation_id: container.id,
        access_token: input.accessToken,
    });
}
export async function publishThreadsTextPost(input) {
    const text = input.link ? `${input.text}\n\n${input.link}` : input.text;
    const container = await graphPost(`/${input.threadsUserId}/threads`, {
        media_type: "TEXT",
        text: text.slice(0, 500),
        access_token: input.accessToken,
    });
    return graphPost(`/${input.threadsUserId}/threads_publish`, {
        creation_id: container.id,
        access_token: input.accessToken,
    });
}
export const META_OAUTH_SCOPES = [
    "pages_show_list",
    "pages_manage_posts",
    "pages_read_engagement",
    "instagram_basic",
    "instagram_content_publish",
    "threads_basic",
    "threads_content_publish",
    "business_management",
].join(",");
export function buildMetaOAuthUrl(appId, redirectUri, state) {
    const url = new URL("https://www.facebook.com/v21.0/dialog/oauth");
    url.searchParams.set("client_id", appId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("state", state);
    url.searchParams.set("scope", META_OAUTH_SCOPES);
    url.searchParams.set("response_type", "code");
    return url.toString();
}
