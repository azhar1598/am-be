const GRAPH = "https://graph.facebook.com/v21.0";

export type GraphError = { message?: string; type?: string; code?: number };

async function graphGet<T>(
  path: string,
  params: Record<string, string>,
): Promise<T> {
  const url = new URL(`${GRAPH}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  const data = (await response.json()) as T & { error?: GraphError };
  if (!response.ok || data.error) {
    throw new Error(data.error?.message ?? `Graph GET failed (${response.status})`);
  }
  return data;
}

async function graphPost<T>(
  path: string,
  params: Record<string, string>,
): Promise<T> {
  const body = new URLSearchParams(params);
  const response = await fetch(`${GRAPH}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(45_000),
  });
  const data = (await response.json()) as T & { error?: GraphError };
  if (!response.ok || data.error) {
    throw new Error(data.error?.message ?? `Graph POST failed (${response.status})`);
  }
  return data;
}

export async function exchangeCodeForToken(
  code: string,
  redirectUri: string,
  appId: string,
  appSecret: string,
): Promise<{ access_token: string; token_type?: string; expires_in?: number }> {
  return graphGet("/oauth/access_token", {
    client_id: appId,
    client_secret: appSecret,
    redirect_uri: redirectUri,
    code,
  });
}

export async function exchangeLongLivedUserToken(
  shortToken: string,
  appId: string,
  appSecret: string,
): Promise<{ access_token: string; expires_in?: number }> {
  return graphGet("/oauth/access_token", {
    grant_type: "fb_exchange_token",
    client_id: appId,
    client_secret: appSecret,
    fb_exchange_token: shortToken,
  });
}

type PageAccount = {
  id: string;
  name: string;
  access_token: string;
  instagram_business_account?: { id: string };
};

export async function listUserPages(
  userAccessToken: string,
): Promise<PageAccount[]> {
  const data = await graphGet<{ data: PageAccount[] }>("/me/accounts", {
    access_token: userAccessToken,
    fields: "id,name,access_token,instagram_business_account",
  });
  return data.data ?? [];
}

export async function getInstagramUsername(
  igUserId: string,
  accessToken: string,
): Promise<string | null> {
  const data = await graphGet<{ username?: string }>(`/${igUserId}`, {
    fields: "username",
    access_token: accessToken,
  });
  return data.username ?? null;
}

export async function getThreadsUserId(
  igUserId: string,
  accessToken: string,
): Promise<string | null> {
  try {
    const data = await graphGet<{ connected_threads_user?: { id: string } }>(
      `/${igUserId}`,
      {
        fields: "connected_threads_user",
        access_token: accessToken,
      },
    );
    return data.connected_threads_user?.id ?? null;
  } catch {
    return null;
  }
}

export async function publishFacebookPagePost(input: {
  pageId: string;
  pageAccessToken: string;
  message: string;
  link?: string;
}): Promise<{ id: string }> {
  const params: Record<string, string> = {
    message: input.message,
    access_token: input.pageAccessToken,
  };
  if (input.link) params.link = input.link;
  return graphPost(`/${input.pageId}/feed`, params);
}

export async function publishInstagramImagePost(input: {
  igUserId: string;
  accessToken: string;
  imageUrl: string;
  caption: string;
}): Promise<{ id: string }> {
  const container = await graphPost<{ id: string }>(
    `/${input.igUserId}/media`,
    {
      image_url: input.imageUrl,
      caption: input.caption,
      access_token: input.accessToken,
    },
  );
  return graphPost(`/${input.igUserId}/media_publish`, {
    creation_id: container.id,
    access_token: input.accessToken,
  });
}

export async function publishThreadsTextPost(input: {
  threadsUserId: string;
  accessToken: string;
  text: string;
  link?: string;
}): Promise<{ id: string }> {
  const text = input.link ? `${input.text}\n\n${input.link}` : input.text;
  const container = await graphPost<{ id: string }>(
    `/${input.threadsUserId}/threads`,
    {
      media_type: "TEXT",
      text: text.slice(0, 500),
      access_token: input.accessToken,
    },
  );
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

export function buildMetaOAuthUrl(
  appId: string,
  redirectUri: string,
  state: string,
): string {
  const url = new URL("https://www.facebook.com/v21.0/dialog/oauth");
  url.searchParams.set("client_id", appId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("scope", META_OAUTH_SCOPES);
  url.searchParams.set("response_type", "code");
  return url.toString();
}