import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "../config/env.js";
const TTL_MS = 15 * 60 * 1000;
function signingKey() {
    return env.adminSecret || env.metaAppSecret || "podverdict-meta-oauth";
}
export function createMetaOAuthState() {
    const payload = JSON.stringify({
        n: randomBytes(12).toString("hex"),
        t: Date.now(),
    });
    const body = Buffer.from(payload).toString("base64url");
    const sig = createHmac("sha256", signingKey())
        .update(body)
        .digest("base64url");
    return `${body}.${sig}`;
}
export function verifyMetaOAuthState(state) {
    const [body, sig] = state.split(".");
    if (!body || !sig)
        return false;
    const expected = createHmac("sha256", signingKey())
        .update(body)
        .digest("base64url");
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length)
        return false;
    if (!timingSafeEqual(a, b))
        return false;
    try {
        const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
        if (!payload.t || Date.now() - payload.t > TTL_MS)
            return false;
        return true;
    }
    catch {
        return false;
    }
}
