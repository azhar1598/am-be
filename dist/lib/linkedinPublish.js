/** LinkedIn Posts API (REST) — requires w_member_social on the connected member. */
export async function publishLinkedInPost(connection, commentary, shareUrl) {
    const author = connection.authorUrn;
    if (!author) {
        throw new Error("LinkedIn author URN missing — reconnect LinkedIn.");
    }
    const text = `${commentary}\n\n${shareUrl}`.slice(0, 2800);
    const body = {
        author,
        commentary: text,
        visibility: "PUBLIC",
        distribution: { feedDistribution: "MAIN_FEED" },
        lifecycleState: "PUBLISHED",
        isReshareDisabledByAuthor: false,
    };
    const response = await fetch("https://api.linkedin.com/rest/posts", {
        method: "POST",
        headers: {
            Authorization: `Bearer ${connection.accessToken}`,
            "Content-Type": "application/json",
            "X-Restli-Protocol-Version": "2.0.0",
            "LinkedIn-Version": "202501",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(45_000),
    });
    if (!response.ok) {
        const errText = await response.text().catch(() => "");
        throw new Error(`LinkedIn post failed (${response.status}): ${errText.slice(0, 300)}`);
    }
    const id = response.headers.get("x-restli-id") ?? undefined;
    return { id };
}
export const LINKEDIN_OAUTH_SCOPES = ["openid", "profile", "w_member_social"].join(" ");
export function buildLinkedInOAuthUrl(clientId, redirectUri, state) {
    const url = new URL("https://www.linkedin.com/oauth/v2/authorization");
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("state", state);
    url.searchParams.set("scope", LINKEDIN_OAUTH_SCOPES);
    return url.toString();
}
export async function exchangeLinkedInCode(code, redirectUri, clientId, clientSecret) {
    const body = new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        client_secret: clientSecret,
    });
    const response = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
        signal: AbortSignal.timeout(30_000),
    });
    const data = (await response.json());
    if (!response.ok || !data.access_token) {
        throw new Error(data.error_description ?? "LinkedIn token exchange failed.");
    }
    return {
        access_token: data.access_token,
        expires_in: data.expires_in,
        refresh_token: data.refresh_token,
    };
}
export async function fetchLinkedInMember(accessToken) {
    const response = await fetch("https://api.linkedin.com/v2/userinfo", {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(20_000),
    });
    const data = (await response.json());
    if (!response.ok || !data.sub) {
        throw new Error(data.error_description ?? "Could not load LinkedIn profile.");
    }
    return { id: data.sub, name: data.name ?? "LinkedIn member" };
}
