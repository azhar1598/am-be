import { Router } from "express";
import { env } from "../config/env.js";
import { completeMetaOAuth } from "../lib/metaConnect.js";
import { verifyMetaOAuthState, } from "../lib/metaOAuthState.js";
import { exchangeLinkedInCode, fetchLinkedInMember, } from "../lib/linkedinPublish.js";
import { saveLinkedInConnection } from "../lib/socialConnectionsDb.js";
const router = Router();
router.get("/meta/callback", async (req, res) => {
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const oauthError = typeof req.query.error_description === "string"
        ? req.query.error_description
        : typeof req.query.error === "string"
            ? req.query.error
            : "";
    const redirectBase = `${env.frontendUrl.replace(/\/$/, "")}/admin`;
    if (oauthError) {
        return res.redirect(`${redirectBase}?oauth=meta&error=${encodeURIComponent(oauthError)}`);
    }
    if (!code || !verifyMetaOAuthState(state)) {
        return res.redirect(`${redirectBase}?oauth=meta&error=${encodeURIComponent("Invalid OAuth state.")}`);
    }
    try {
        const info = await completeMetaOAuth(code);
        const params = new URLSearchParams({
            oauth: "meta",
            connected: "1",
            page: info.pageName,
        });
        if (info.igUsername)
            params.set("ig", info.igUsername);
        return res.redirect(`${redirectBase}?${params.toString()}`);
    }
    catch (err) {
        const message = err instanceof Error ? err.message : "Meta connect failed.";
        return res.redirect(`${redirectBase}?oauth=meta&error=${encodeURIComponent(message)}`);
    }
});
router.get("/linkedin/callback", async (req, res) => {
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const redirectBase = `${env.frontendUrl.replace(/\/$/, "")}/admin`;
    if (!code || !verifyMetaOAuthState(state)) {
        return res.redirect(`${redirectBase}?oauth=linkedin&error=${encodeURIComponent("Invalid OAuth state.")}`);
    }
    if (!env.linkedinClientId || !env.linkedinClientSecret || !env.linkedinOAuthRedirectUri) {
        return res.redirect(`${redirectBase}?oauth=linkedin&error=${encodeURIComponent("LinkedIn env not configured.")}`);
    }
    try {
        const token = await exchangeLinkedInCode(code, env.linkedinOAuthRedirectUri, env.linkedinClientId, env.linkedinClientSecret);
        const member = await fetchLinkedInMember(token.access_token);
        const expiresAt = token.expires_in != null
            ? new Date(Date.now() + token.expires_in * 1000)
            : null;
        await saveLinkedInConnection({
            memberId: member.id,
            memberName: member.name,
            accessToken: token.access_token,
            refreshToken: token.refresh_token ?? null,
            tokenExpiresAt: expiresAt,
        });
        return res.redirect(`${redirectBase}?oauth=linkedin&connected=1&name=${encodeURIComponent(member.name)}`);
    }
    catch (err) {
        const message = err instanceof Error ? err.message : "LinkedIn connect failed.";
        return res.redirect(`${redirectBase}?oauth=linkedin&error=${encodeURIComponent(message)}`);
    }
});
export default router;
