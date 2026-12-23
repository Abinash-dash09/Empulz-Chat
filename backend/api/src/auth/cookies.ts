import crypto from "node:crypto";
import type { FastifyReply } from "fastify";
import type { ServerEnv } from "@empulz/shared";

export const REFRESH_COOKIE_NAME = "refresh_token";
export const FILE_SESSION_COOKIE_NAME = "file_session";
const AUTH_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

/**
 * Builds HttpOnly refresh cookie options.
 * In non-production (localhost HTTP), `secure` is false so dev logins persist across refreshes
 * even if COOKIE_CROSS_DOMAIN=true is set in env.
 */
export function buildRefreshCookieOptions(
  config: Pick<ServerEnv, "NODE_ENV" | "COOKIE_CROSS_DOMAIN">,
) {
  const isProd = config.NODE_ENV === "production";
  const crossDomain = isProd && Boolean(config.COOKIE_CROSS_DOMAIN);
  return {
    httpOnly: true,
    sameSite: crossDomain ? ("none" as const) : ("strict" as const),
    secure: isProd,
    path: "/api/v1/auth",
  };
}

/**
 * Builds HttpOnly signed file-session cookie options scoped to `/api/v1/storage/files`.
 */
export function buildFileCookieOptions(
  config: Pick<ServerEnv, "NODE_ENV" | "COOKIE_CROSS_DOMAIN">,
) {
  const isProd = config.NODE_ENV === "production";
  const crossDomain = isProd && Boolean(config.COOKIE_CROSS_DOMAIN);
  return {
    httpOnly: true,
    sameSite: crossDomain ? ("none" as const) : ("strict" as const),
    secure: isProd,
    path: "/api/v1/storage/files",
  };
}

export function signFileCookieToken(
  payload: { userId: string; sessionId: string },
  secret: string,
  ttlSeconds: number = AUTH_COOKIE_MAX_AGE_SECONDS,
): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const encoded = Buffer.from(
    JSON.stringify({ userId: payload.userId, sessionId: payload.sessionId, exp }),
    "utf8",
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", `${secret}:file_session`)
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifyFileCookieToken(
  token: string,
  secret: string,
): { userId: string; sessionId: string } | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expected = crypto
    .createHmac("sha256", `${secret}:file_session`)
    .update(encoded)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as {
      userId?: string;
      sessionId?: string;
      exp?: number;
    };
    if (
      typeof parsed.userId !== "string" ||
      typeof parsed.sessionId !== "string" ||
      typeof parsed.exp !== "number" ||
      parsed.exp <= Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return { userId: parsed.userId, sessionId: parsed.sessionId };
  } catch {
    return null;
  }
}

export function setAuthSessionCookies(
  reply: FastifyReply,
  config: Pick<ServerEnv, "NODE_ENV" | "COOKIE_CROSS_DOMAIN" | "JWT_ACCESS_SECRET">,
  params: { userId: string; sessionId: string; refreshToken: string },
): void {
  reply.setCookie(REFRESH_COOKIE_NAME, params.refreshToken, {
    ...buildRefreshCookieOptions(config),
    maxAge: AUTH_COOKIE_MAX_AGE_SECONDS,
  });
  const fileToken = signFileCookieToken(
    { userId: params.userId, sessionId: params.sessionId },
    config.JWT_ACCESS_SECRET,
  );
  reply.setCookie(FILE_SESSION_COOKIE_NAME, fileToken, {
    ...buildFileCookieOptions(config),
    maxAge: AUTH_COOKIE_MAX_AGE_SECONDS,
  });
}

export function clearAuthSessionCookies(
  reply: FastifyReply,
  config: Pick<ServerEnv, "NODE_ENV" | "COOKIE_CROSS_DOMAIN">,
): void {
  reply.clearCookie(REFRESH_COOKIE_NAME, buildRefreshCookieOptions(config));
  reply.clearCookie(FILE_SESSION_COOKIE_NAME, buildFileCookieOptions(config));
}
