import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import { env } from "./config/env.js";
import adminRouter from "./routes/admin.js";
import analyzeRouter from "./routes/analyze.js";
import episodesRouter from "./routes/episodes.js";
import oauthRouter from "./routes/oauth.js";
import { clipExportStatus } from "./lib/momentClip.js";
import { startSocialScheduler } from "./lib/socialScheduler.js";
const app = express();
app.use(cors({
    origin: env.frontendUrl,
    credentials: true,
}));
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());
app.get("/health", async (_req, res) => {
    res.json({
        ok: true,
        service: "podverdict-backend",
        gemini: Boolean(env.geminiApiKey),
        supabase: Boolean(env.supabaseUrl && env.supabaseServiceRoleKey),
        momentClips: await clipExportStatus(),
    });
});
app.use("/api", analyzeRouter);
app.use("/api/episodes", episodesRouter);
app.use("/api/admin", adminRouter);
app.use("/api/oauth", oauthRouter);
app.listen(env.port, () => {
    startSocialScheduler();
    console.log(`PodVerdict backend listening on http://localhost:${env.port}`);
});
