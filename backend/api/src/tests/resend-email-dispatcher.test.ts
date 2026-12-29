import { describe, expect, it, vi } from "vitest";
import { createResendEmailDispatcher } from "../auth/email-queue.js";
import { buildApp } from "../app.js";
import { createMemoryValkeyClient } from "../realtime/memory-valkey.js";
import { parseEnv, serverEnvSchema } from "@empulz/shared";

const BASE_TEST_ENV = {
  NODE_ENV: "test",
  PORT: "4000",
  WEB_ORIGIN: "http://localhost:5173",
  DATABASE_URL: "postgresql://user:pass@localhost:5432/empulz",
  JWT_ACCESS_SECRET: "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6",
  JWT_REFRESH_SECRET: "z9y8x7w6v5u4t3s2r1q0p9o8n7m6l5k4",
  APP_ENCRYPTION_KEY: "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
};

describe("Resend EmailDispatcher & app wiring", () => {
  it("retries twice on 429/5xx with the same random Idempotency-Key (never raw token) and never logs secrets", async () => {
    const calls: Array<{ headers: Record<string, string>; body: string }> = [];
    const fakeFetch: typeof fetch = vi.fn(async (_url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ headers, body: String(init?.body ?? "") });
      if (calls.length === 1) {
        return new Response("rate limited", { status: 429 });
      }
      if (calls.length === 2) {
        return new Response("server error", { status: 503 });
      }
      return new Response(JSON.stringify({ id: "email-1" }), { status: 200 });
    }) as unknown as typeof fetch;

    const warnLogs: unknown[] = [];
    const errorLogs: unknown[] = [];
    const dispatcher = createResendEmailDispatcher({
      apiKey: "re_secret_key_never_logged",
      emailFrom: "noreply@empulz.test",
      fetchFn: fakeFetch,
      retryDelayMs: 0,
      logger: {
        warn: (obj) => warnLogs.push(obj),
        error: (obj) => errorLogs.push(obj),
      },
    });

    const rawToken = "super_raw_verify_token_123456";
    await dispatcher.enqueue({
      type: "verify_email",
      email: "alice@empulz.test",
      displayName: "Alice",
      token: rawToken,
      verificationUrl: `http://localhost:5173/verify-email?token=${rawToken}`,
    });

    expect(calls).toHaveLength(3);
    const key0 = calls[0]!.headers["Idempotency-Key"];
    expect(key0).toBeTruthy();
    expect(key0).not.toContain(rawToken);
    expect(calls[1]!.headers["Idempotency-Key"]).toBe(key0);
    expect(calls[2]!.headers["Idempotency-Key"]).toBe(key0);
    expect(calls[0]!.headers["Authorization"]).toBe("Bearer re_secret_key_never_logged");

    const serializedLogs = JSON.stringify([...warnLogs, ...errorLogs]);
    expect(serializedLogs).not.toContain("re_secret_key_never_logged");
    expect(serializedLogs).not.toContain(rawToken);
    expect(serializedLogs).not.toContain("http://localhost:5173/verify-email");
  });

  it("does not retry non-429 4xx errors", async () => {
    const fakeFetch: typeof fetch = vi.fn(async () => {
      return new Response("bad request", { status: 400 });
    }) as unknown as typeof fetch;

    const dispatcher = createResendEmailDispatcher({
      apiKey: "re_test_key",
      emailFrom: "noreply@empulz.test",
      fetchFn: fakeFetch,
      retryDelayMs: 0,
    });

    await expect(
      dispatcher.enqueue({
        type: "reset_password",
        email: "alice@empulz.test",
        displayName: "Alice",
        token: "tok_1234567890abcdef",
        resetUrl: "http://localhost:5173/reset-password?token=tok_1234567890abcdef",
      }),
    ).rejects.toThrow(/400/);
    expect(fakeFetch).toHaveBeenCalledTimes(1);
  });

  it("chooses Resend dispatcher in buildApp even with the in-memory Valkey shim", async () => {
    const fakeFetch = vi.fn(
      async (_url: string | URL) => new Response(JSON.stringify({ id: "ok" }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fakeFetch);
    try {
      const config = parseEnv(serverEnvSchema, {
        ...BASE_TEST_ENV,
        RESEND_API_KEY: "re_test_shim_key",
        EMAIL_FROM: "noreply@empulz.test",
      });
      const valkey = createMemoryValkeyClient();
      const app = await buildApp({
        db: {
          query: async (sql: string) => {
            if (sql.includes("FROM users")) {
              return {
                rows: [{ id: "u-1", email: "alice@empulz.test", display_name: "Alice" }],
              };
            }
            return { rows: [] };
          },
        },
        valkey,
        config,
      });

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/auth/forgot-password",
        headers: { origin: "http://localhost:5173" },
        payload: { email: "alice@empulz.test" },
      });
      expect(res.statusCode).toBe(200);
      await vi.waitFor(() => {
        expect(fakeFetch).toHaveBeenCalledTimes(1);
      });
      expect(String(fakeFetch.mock.calls[0]?.[0])).toBe("https://api.resend.com/emails");
      await app.close();
      await valkey.quit();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
