import fs from "node:fs/promises";
import path from "node:path";

import { env } from "../config/env.js";

export type YtDlpAuthStatus = {
  cookiesFile: string | null;
  cookiesFileReadable: boolean;
  cookiesFromBrowser: string | null;
  configured: boolean;
};

/** Extra yt-dlp args so YouTube does not treat the server as a bot. */
export function ytDlpAuthArgs(): string[] {
  const browser = env.ytDlpCookiesFromBrowser.trim();
  if (browser) {
    return ["--cookies-from-browser", browser];
  }
  const cookiesPath = env.ytDlpCookiesPath.trim();
  if (cookiesPath) {
    return ["--cookies", path.resolve(cookiesPath)];
  }
  return [];
}

export async function ytDlpAuthStatus(): Promise<YtDlpAuthStatus> {
  const cookiesFromBrowser = env.ytDlpCookiesFromBrowser.trim() || null;
  const cookiesFile = env.ytDlpCookiesPath.trim() || null;
  let cookiesFileReadable = false;
  if (cookiesFile) {
    try {
      await fs.access(path.resolve(cookiesFile));
      cookiesFileReadable = true;
    } catch {
      cookiesFileReadable = false;
    }
  }
  const configured = Boolean(
    cookiesFromBrowser || (cookiesFile && cookiesFileReadable),
  );
  return {
    cookiesFile,
    cookiesFileReadable,
    cookiesFromBrowser,
    configured,
  };
}

export function isYtDlpBotBlock(message: string): boolean {
  return /sign in to confirm|not a bot/i.test(message);
}

export function isYtDlpRateLimited(message: string): boolean {
  return /429|too many requests|rate-limited/i.test(message);
}

export const youtubeRateLimitUserMessage =
  "YouTube rate-limited this machine (HTTP 429). Wait 10–30 minutes, avoid repeated previews, run `brew upgrade yt-dlp`, then try again.";

export function friendlyYtDlpError(error: Error): Error {
  if (isYtDlpRateLimited(error.message)) {
    return new Error(youtubeRateLimitUserMessage);
  }
  if (!isYtDlpBotBlock(error.message)) return error;
  return new Error(
    "YouTube blocked this download (bot check). In backend/.env set PODVERDICT_YT_DLP_COOKIES_FROM_BROWSER=chrome (use the browser where you are signed into youtube.com), restart the backend, allow Keychain access if macOS asks, then preview again. Or use PODVERDICT_YT_DLP_COOKIES=./data/youtube-cookies.txt.",
  );
}