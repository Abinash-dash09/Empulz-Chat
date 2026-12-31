import type { ServerEnv } from "@empulz/shared";

/**
 * Builds an origin predicate matching `WEB_ORIGIN` and comma-separated `CORS_ORIGIN` entries
 * (preserving `*` subdomain wildcard support).
 */
export function createOriginChecker(
  config: Pick<ServerEnv, "WEB_ORIGIN" | "CORS_ORIGIN">,
): (origin: string) => boolean {
  const allowedOrigins = [
    config.WEB_ORIGIN,
    ...(config.CORS_ORIGIN
      ? config.CORS_ORIGIN.split(",")
          .map((o) => o.trim())
          .filter(Boolean)
      : []),
  ];

  return (origin: string): boolean => {
    for (const pattern of allowedOrigins) {
      if (pattern === origin) return true;
      if (pattern.includes("*")) {
        const escaped = pattern
          .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
          .replace(/\*/g, "[a-zA-Z0-9-]+");
        if (new RegExp(`^${escaped}$`).test(origin)) {
          return true;
        }
      }
    }
    return false;
  };
}
