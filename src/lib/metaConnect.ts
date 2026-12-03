import { env } from "../config/env.js";
import {
  exchangeCodeForToken,
  exchangeLongLivedUserToken,
  getInstagramUsername,
  getThreadsUserId,
  listUserPages,
} from "./metaGraph.js";
import { saveMetaConnection } from "./socialConnectionsDb.js";

export async function completeMetaOAuth(code: string): Promise<{
  pageName: string;
  igUsername: string | null;
}> {
  if (!env.metaAppId || !env.metaAppSecret || !env.metaOAuthRedirectUri) {
    throw new Error("Meta app env vars are not configured.");
  }
  const short = await exchangeCodeForToken(
    code,
    env.metaOAuthRedirectUri,
    env.metaAppId,
    env.metaAppSecret,
  );
  const long = await exchangeLongLivedUserToken(
    short.access_token,
    env.metaAppId,
    env.metaAppSecret,
  );
  const pages = await listUserPages(long.access_token);
  if (pages.length === 0) {
    throw new Error(
      "No Facebook Pages found. Create a Page and grant access during login.",
    );
  }
  const page = pages[0];
  const igId = page.instagram_business_account?.id ?? null;
  let igUsername: string | null = null;
  let threadsUserId: string | null = null;
  if (igId) {
    igUsername = await getInstagramUsername(igId, page.access_token);
    threadsUserId = await getThreadsUserId(igId, page.access_token);
  }
  const expiresAt =
    long.expires_in != null
      ? new Date(Date.now() + long.expires_in * 1000)
      : null;

  await saveMetaConnection({
    pageId: page.id,
    pageName: page.name,
    pageAccessToken: page.access_token,
    igUserId: igId,
    igUsername,
    threadsUserId,
    userAccessToken: long.access_token,
    tokenExpiresAt: expiresAt,
  });

  return { pageName: page.name, igUsername };
}