import type { ServerEnv } from "@empulz/shared";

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
