import { fileURLToPath } from "node:url";
import pg from "pg";
import type { Redis } from "ioredis";
import { isRedisTlsUrl, type ServerEnv } from "@empulz/shared";
import { getConfig } from "./config.js";
import { buildApp } from "./app.js";
import { createValkeyClient } from "./realtime/valkey.js";
import { createMemoryValkeyClient } from "./realtime/memory-valkey.js";

function isLocalhostHostname(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return normalized === "localhost" || normalized === "127.0.0.1" || normalized === "::1";
}

export function createConfiguredValkeyClient(
  config: Pick<ServerEnv, "NODE_ENV" | "REDIS_ENABLED" | "VALKEY_URL">,
  rawValkeyUrl?: string,
): Redis {
  if (!config.REDIS_ENABLED) {
    return createMemoryValkeyClient();
  }

  if (config.NODE_ENV === "production") {
    if (!rawValkeyUrl || rawValkeyUrl.trim() === "") {
      throw new Error(
        "VALKEY_URL is required in production when REDIS_ENABLED=true (must be a non-localhost rediss:// URL)",
      );
    }
    const candidate = config.VALKEY_URL.trim();
    if (!isRedisTlsUrl(candidate)) {
      throw new Error("VALKEY_URL must use rediss:// (TLS) in production when REDIS_ENABLED=true");
    }
    let parsed: URL;
    try {
      parsed = new URL(candidate);
    } catch {
      throw new Error("VALKEY_URL is invalid");
    }
    if (isLocalhostHostname(parsed.hostname)) {
      throw new Error(
        "VALKEY_URL must not point to localhost in production when REDIS_ENABLED=true",
      );
    }
  }

  return createValkeyClient(config.VALKEY_URL);
}

export async function startServer() {
  const config = getConfig();

  const db = new pg.Pool({
    connectionString: config.DATABASE_URL,
    max: config.DB_POOL_MAX ?? 20,
  });

  const valkey = createConfiguredValkeyClient(config, process.env.VALKEY_URL);
  valkey.on("error", (err) => {
    // eslint-disable-next-line no-console
    console.error("API Valkey connection error:", err);
  });

  const app = await buildApp({ db, valkey, config });

  const host = config.HOST ?? "0.0.0.0";

  await app.listen({ port: config.PORT, host });
  app.log.info(`Server listening on http://${host}:${config.PORT}`);

  let isShuttingDown = false;

  async function shutdown(signal: string) {
    if (isShuttingDown) return;
    isShuttingDown = true;
    app.log.info({ signal }, "Received shutdown signal, initiating graceful shutdown");

    // Force exit timer: 10s max
    const forceExitTimer = setTimeout(() => {
      app.log.error("Graceful shutdown timed out after 10s. Forcing exit.");
      process.exit(1);
    }, 10_000);
    forceExitTimer.unref();

    try {
      await app.close();
      await db.end();
      await valkey.quit();
      app.log.info("Graceful shutdown complete.");
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, "Error during graceful shutdown");
      process.exit(1);
    }
  }

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  return { app, db, valkey, shutdown };
}

// Direct execution
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startServer().catch((err) => {
    // eslint-disable-next-line no-console
    console.error("Fatal startup error:", err);
    process.exit(1);
  });
}
