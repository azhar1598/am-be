import { timingSafeEqual } from "node:crypto";

import type { RequestHandler } from "express";

import { env } from "../config/env.js";

function safeEqual(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function isAdminRequest(req: {
  headers: Record<string, string | string[] | undefined>;
}): boolean {
  const secret = env.adminSecret;
  if (!secret) return false;
  const header = String(req.headers["x-podverdict-admin-key"] || "").trim();
  return safeEqual(header, secret);
}

export const requireAdmin: RequestHandler = (req, res, next) => {
  if (!env.adminSecret) {
    return res.status(503).json({
      code: "ADMIN_NOT_CONFIGURED",
      message:
        "Set PODVERDICT_ADMIN_SECRET on the server to enable admin automation.",
    });
  }
  if (!isAdminRequest(req)) {
    return res.status(401).json({ message: "Invalid admin key." });
  }
  next();
};