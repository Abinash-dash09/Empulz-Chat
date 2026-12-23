#!/usr/bin/env node
/* global console, process, URL */
/* eslint-disable no-console */
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const EXAMPLE_PATH = path.join(ROOT_DIR, ".env.example");
const LOCAL_ENV_PATH = path.join(ROOT_DIR, ".env.local");

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

function ensureLocalEnvFile() {
  if (fs.existsSync(LOCAL_ENV_PATH)) {
    return;
  }
  if (!fs.existsSync(EXAMPLE_PATH)) {
    throw new Error(".env.example not found; cannot generate .env.local");
  }

  let content = fs.readFileSync(EXAMPLE_PATH, "utf8");
  const replacements = new Map([
    ["JWT_ACCESS_SECRET", crypto.randomBytes(32).toString("base64")],
    ["JWT_REFRESH_SECRET", crypto.randomBytes(32).toString("base64")],
    ["APP_ENCRYPTION_KEY", crypto.randomBytes(32).toString("base64")],
    ["LOGIN_DEMO_ENABLED", "true"],
    ["AUTO_VERIFY_EMAIL", "true"],
    ["MAILPIT_HOST", "127.0.0.1"],
    ["STORAGE_DRIVER", "local"],
  ]);

  for (const [key, val] of replacements) {
    const lineRegex = new RegExp(`^#?\\s*${key}=.*$`, "m");
    if (lineRegex.test(content)) {
      content = content.replace(lineRegex, `${key}=${val}`);
    } else {
      content += `\n${key}=${val}\n`;
    }
  }

  fs.writeFileSync(LOCAL_ENV_PATH, content, { mode: 0o600 });
  console.log("Generated .env.local from .env.example with fresh local-only secrets.");
}

function assertUrlIsLocal(name, rawUrl) {
  if (!rawUrl) {
    throw new Error(`Refusing to start: ${name} is missing in .env.local`);
  }
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Refusing to start: ${name} is not a valid URL`);
  }
  if (!LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error(
      `Refusing to start: ${name} host "${parsed.hostname}" is not local (must be localhost, 127.0.0.1, or ::1).`,
    );
  }
}

function assertAllLocal(envMap) {
  assertUrlIsLocal("DATABASE_URL", envMap.DATABASE_URL);
  assertUrlIsLocal("DATABASE_MIGRATION_URL", envMap.DATABASE_MIGRATION_URL);
  assertUrlIsLocal("VALKEY_URL", envMap.VALKEY_URL);
  const smtpHost = envMap.MAILPIT_HOST || "127.0.0.1";
  if (!LOCAL_HOSTS.has(smtpHost)) {
    throw new Error(
      `Refusing to start: MAILPIT_HOST "${smtpHost}" is not local (must be localhost, 127.0.0.1, or ::1).`,
    );
  }
}

function buildSanitizedEnv(envMap) {
  return {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    TMPDIR: process.env.TMPDIR ?? "/tmp",
    EMPULZ_SKIP_DOTENV: "1",
    ...envMap,
  };
}

function runSyncOrThrow(cmd, args, env) {
  const res = spawnSync(cmd, args, {
    cwd: ROOT_DIR,
    env,
    stdio: "inherit",
  });
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(" ")}`);
  }
}

function main() {
  ensureLocalEnvFile();
  const parsed = parseEnv(fs.readFileSync(LOCAL_ENV_PATH, "utf8"));
  assertAllLocal(parsed);

  const isolatedEnv = buildSanitizedEnv(parsed);

  console.log("Local guard passed (Postgres, Valkey, SMTP all local). Starting Docker Compose...");
  runSyncOrThrow(
    "docker",
    [
      "compose",
      "--env-file",
      LOCAL_ENV_PATH,
      "up",
      "-d",
      "--wait",
      "postgres",
      "valkey",
      "mailpit",
    ],
    isolatedEnv,
  );

  console.log("Running local database migrations and demo seeds...");
  runSyncOrThrow("pnpm", ["--filter", "@empulz/api", "db:migrate"], isolatedEnv);
  runSyncOrThrow("pnpm", ["--filter", "@empulz/api", "db:seed:demo"], isolatedEnv);
  if (parsed.LOGIN_DEMO_ENABLED === "true") {
    runSyncOrThrow("pnpm", ["--filter", "@empulz/api", "login-demo:seed"], isolatedEnv);
  }

  console.log("Starting local API (http://localhost:4000) and Web (http://localhost:5173)...");
  const child = spawn(
    "pnpm",
    ["--parallel", "--filter", "@empulz/api", "--filter", "@empulz/web", "dev"],
    {
      cwd: ROOT_DIR,
      env: isolatedEnv,
      stdio: "inherit",
    },
  );

  const forwardSignal = (sig) => {
    child.kill(sig);
  };
  process.on("SIGINT", () => forwardSignal("SIGINT"));
  process.on("SIGTERM", () => forwardSignal("SIGTERM"));
  child.on("exit", (code) => {
    process.exit(code ?? 0);
  });
}

try {
  main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
