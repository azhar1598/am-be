import dotenv from "dotenv";

dotenv.config();

export const env = {
  port: Number(process.env.PORT || 5055),
  frontendUrl: process.env.FRONTEND_URL || "http://localhost:3000",
  supabaseUrl: process.env.SUPABASE_URL || "",
  supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY || "",
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  /** YouTube Data API v3 — admin podcast discover (optional; yt-dlp fallback) */
  youtubeApiKey: process.env.YOUTUBE_API_KEY || "",
  geminiModel: process.env.GEMINI_MODEL || "gemini-3.8-flash",
  rateLimitSecret:
    process.env.PODVERDICT_RATE_LIMIT_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "podverdict-development",
  adminSecret: process.env.PODVERDICT_ADMIN_SECRET || "",
  publicSiteUrl:
    process.env.PODVERDICT_PUBLIC_SITE_URL ||
    process.env.FRONTEND_URL ||
    "http://localhost:3000",
  /** Multi-platform posting via https://www.ayrshare.com (connect X, LinkedIn, IG, etc.) */
  ayrshareApiKey: process.env.AYRSHARE_API_KEY || "",
  /** Optional n8n / Make / Zapier webhook for custom automations */
  socialWebhookUrl: process.env.PODVERDICT_SOCIAL_WEBHOOK_URL || "",
  metaAppId: process.env.META_APP_ID || "",
  metaAppSecret: process.env.META_APP_SECRET || "",
  metaOAuthRedirectUri:
    process.env.META_OAUTH_REDIRECT_URI ||
    `http://localhost:${Number(process.env.PORT || 5055)}/api/oauth/meta/callback`,
  linkedinClientId: process.env.LINKEDIN_CLIENT_ID || "",
  linkedinClientSecret: process.env.LINKEDIN_CLIENT_SECRET || "",
  linkedinOAuthRedirectUri:
    process.env.LINKEDIN_OAUTH_REDIRECT_URI ||
    `http://localhost:${Number(process.env.PORT || 5055)}/api/oauth/linkedin/callback`,
  /** Optional loopable MP3/M4A for subtle under-bed when mixBed is true */
  clipBedAudioPath: process.env.PODVERDICT_CLIP_BED_AUDIO || "",
  /** Folder of royalty-free beds (default: backend/assets/clip-beds) */
  clipBedsDir: process.env.PODVERDICT_CLIP_BEDS_DIR || "",
  /** Path to Netscape-format cookies.txt for yt-dlp (YouTube bot bypass) */
  ytDlpCookiesPath: process.env.PODVERDICT_YT_DLP_COOKIES || "",
  /** e.g. chrome, safari, firefox — or chrome:Default */
  ytDlpCookiesFromBrowser:
    process.env.PODVERDICT_YT_DLP_COOKIES_FROM_BROWSER || "",
  /** Optional — Pixabay music search proxy (royalty-free bed imports) */
  pixabayMusicApiKey: process.env.PODVERDICT_PIXABAY_MUSIC_API_KEY || "",
};
