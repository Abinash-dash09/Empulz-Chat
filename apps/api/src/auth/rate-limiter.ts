import crypto from "node:crypto";
import net from "node:net";
import type { FastifyRequest, FastifyReply } from "fastify";
import type { Redis } from "ioredis";

export type ValkeyRateLimitClient = Pick<Redis, "eval">;

function isValidPublicIp(ip: string): boolean {
  const trimmed = ip.trim();
  if (!trimmed || net.isIP(trimmed) === 0) return false;
  if (
    trimmed === "::1" ||
    trimmed.startsWith("127.") ||
    trimmed.startsWith("169.254.") ||
    trimmed.startsWith("10.") ||
    trimmed.startsWith("192.168.") ||
    trimmed.toLowerCase().startsWith("fc") ||
    trimmed.toLowerCase().startsWith("fd") ||
    trimmed.toLowerCase().startsWith("fe80:")
  ) {
    return false;
  }
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(trimmed)) return false;
  return true;
}

function hasValidOriginSecret(req: FastifyRequest, originSecret: string): boolean {
  const rawHeader = req.headers["x-origin-secret"];
  const provided = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (typeof provided !== "string" || provided.length === 0) return false;
  const a = crypto.createHash("sha256").update(provided).digest();
  const b = crypto.createHash("sha256").update(originSecret).digest();
  return crypto.timingSafeEqual(a, b);
}

/**
 * Extracts the real client IP. When `originSecret` is configured, proxy headers are only
 * trusted if `x-origin-secret` matches (timing-safe). Otherwise falls back to socket IP.
 */
export function extractClientIp(
  req: FastifyRequest,
  trustProxy: boolean,
  originSecret?: string,
): string {
  const proxyTrusted =
    trustProxy && (!originSecret || hasValidOriginSecret(req, originSecret));
  if (proxyTrusted) {
    const cf = req.headers["cf-connecting-ip"];
    if (typeof cf === "string" && isValidPublicIp(cf)) return cf.trim();

    const real = req.headers["x-real-ip"];
    if (typeof real === "string" && isValidPublicIp(real)) return real.trim();

    const fwd = req.headers["x-forwarded-for"];
    const rawFirst = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(",")[0]?.trim() ?? "";
    if (isValidPublicIp(rawFirst)) return rawFirst;
  }
  return req.socket?.remoteAddress ?? req.ip;
}

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local clearBefore = now - window
redis.call('ZREMRANGEBYSCORE', key, 0, clearBefore)
local currentRequests = redis.call('ZCARD', key)
if currentRequests < limit then
  redis.call('ZADD', key, now, ARGV[4])
  redis.call('EXPIRE', key, math.ceil(window / 1000))
  return {1, limit - currentRequests - 1, 0}
else
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldestTime = tonumber(oldest[2]) or now
  local resetAfter = math.ceil((oldestTime + window - now) / 1000)
  if resetAfter < 1 then resetAfter = 1 end
  return {0, 0, resetAfter}
end
`;

export interface RateLimitOptions {
  prefix: string;
  limit: number;
  windowSeconds: number;
  keyExtractor: (req: FastifyRequest) => string | string[] | null | undefined;
}

export function createRateLimiter(valkey: ValkeyRateLimitClient, options: RateLimitOptions) {
  return async function rateLimitPreHandler(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<void> {
    try {
      const extracted = options.keyExtractor(request);
      if (!extracted) return;

      const keys = Array.isArray(extracted) ? extracted : [extracted];
      const now = Date.now();
      const windowMs = options.windowSeconds * 1000;

      let minRemaining = options.limit;
      let maxResetAfter = 0;
      let anyBlocked = false;

      for (const k of keys) {
        if (!k) continue;
        const redisKey = `rl:${options.prefix}:${k}`;
        const uniqueMember = `${now}:${crypto.randomBytes(8).toString("hex")}`;

        const result = (await valkey.eval(
          SLIDING_WINDOW_LUA,
          1,
          redisKey,
          now,
          windowMs,
          options.limit,
          uniqueMember,
        )) as [number, number, number];

        const allowed = result[0] === 1;
        const remaining = result[1];
        const resetAfter = result[2];

        if (remaining < minRemaining) minRemaining = remaining;
        if (resetAfter > maxResetAfter) maxResetAfter = resetAfter;
        if (!allowed) anyBlocked = true;
      }

      reply.header("X-RateLimit-Limit", options.limit);
      reply.header("X-RateLimit-Remaining", minRemaining);
      reply.header("X-RateLimit-Reset", maxResetAfter);

      if (anyBlocked) {
        reply.header("Retry-After", maxResetAfter);
        return reply.status(429).send({
          error: {
            code: "TOO_MANY_REQUESTS",
            message: "Rate limit exceeded. Please try again later.",
            requestId: request.id,
          },
        });
      }
    } catch (err) {
      request.log.error({ err }, "Valkey rate limiter error - failing closed");
      return reply.status(503).send({
        error: {
          code: "SERVICE_UNAVAILABLE",
          message: "Rate limiting service temporarily unavailable",
          requestId: request.id,
        },
      });
    }
  };
}
