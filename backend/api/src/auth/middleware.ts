import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import type { DatabaseDependency } from "../app.js";
import { verifyAccessToken } from "./jwt.js";

declare module "fastify" {
  interface FastifyRequest {
    principal?: {
      userId: string;
      sessionId: string;
      emailVerified?: boolean;
    };
  }
}

const emailVerificationRequiredByApp = new WeakMap<FastifyInstance, boolean>();

export function setEmailVerificationRequired(app: FastifyInstance, required: boolean): void {
  emailVerificationRequiredByApp.set(app, required);
  app.addHook("onRegister", (child) => {
    emailVerificationRequiredByApp.set(child, required);
  });
}

const EMAIL_VERIFICATION_EXEMPT_PATHS = new Set([
  "/api/v1/me",
  "/api/v1/auth/logout",
  "/api/v1/auth/verify-email/request",
  "/api/v1/auth/verify-email/confirm",
]);

export function createRequireAuth(db: DatabaseDependency, jwtSecret: string) {
  return async function requireAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return reply.status(401).send({
        error: {
          code: "UNAUTHORIZED",
          message: "Missing or invalid authorization header",
          requestId: request.id,
        },
      });
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      return reply.status(401).send({
        error: {
          code: "UNAUTHORIZED",
          message: "Bearer token missing",
          requestId: request.id,
        },
      });
    }

    let principal: { userId: string; sessionId: string };
    try {
      principal = await verifyAccessToken(token, jwtSecret);
    } catch {
      return reply.status(401).send({
        error: {
          code: "UNAUTHORIZED",
          message: "Invalid or expired access token",
          requestId: request.id,
        },
      });
    }

    // Verify in database that session exists, is not revoked/expired, and user is not deleted
    const sessionRes = await db.query(
      `SELECT s.id, s.user_id, u.email_verified_at
       FROM sessions s
       INNER JOIN users u ON u.id = s.user_id
       WHERE s.id = $1
         AND s.user_id = $2
         AND s.revoked_at IS NULL
         AND s.expires_at > now()
         AND u.deleted_at IS NULL`,
      [principal.sessionId, principal.userId],
    );

    const row = sessionRes.rows?.[0] as
      { id: string; user_id: string; email_verified_at: Date | null } | undefined;
    if (!row) {
      return reply.status(401).send({
        error: {
          code: "UNAUTHORIZED",
          message: "Session is revoked or expired",
          requestId: request.id,
        },
      });
    }

    const emailVerified = Boolean(row.email_verified_at);
    request.principal = {
      ...principal,
      emailVerified,
    };

    const routePath = request.routeOptions?.url ?? request.url.split("?")[0] ?? "";
    if (
      emailVerificationRequiredByApp.get(request.server) === true &&
      !emailVerified &&
      !EMAIL_VERIFICATION_EXEMPT_PATHS.has(routePath)
    ) {
      return reply.status(403).send({
        error: {
          code: "EMAIL_NOT_VERIFIED",
          message: "Please verify your email address to continue",
          requestId: request.id,
        },
      });
    }
  };
}
