import { fileURLToPath } from "node:url";
import pg from "pg";
import { assertLocalhost, loadEnvIfPresent } from "./seed.js";

export const MAX_SUPER_ADMINS = 4;

export interface GrantSuperAdminResult {
  userId: string;
  email: string;
  alreadySuperAdmin: boolean;
  workspacesUpdated: number;
}

/**
 * Grants global super admin (`users.is_super_admin = true`) to an existing
 * non-deleted account by email, enforces the maximum of 4 super admins,
 * ensures 'superadmin' membership in all existing workspaces, and records
 * an audit log — all within a single database transaction.
 */
export async function grantSuperAdminByEmail(
  rawEmail: string,
  targetUrl?: string,
): Promise<GrantSuperAdminResult> {
  loadEnvIfPresent();
  const connectionString = targetUrl ?? process.env.DATABASE_MIGRATION_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_MIGRATION_URL environment variable is required to grant super admin.",
    );
  }

  assertLocalhost(connectionString);

  const normalizedEmail = rawEmail.trim().toLowerCase();
  if (!normalizedEmail || !normalizedEmail.includes("@")) {
    throw new Error("A valid email address is required.");
  }

  const client = new pg.Client({ connectionString });
  await client.connect();

  try {
    await client.query("BEGIN");

    // Lock existing super admins to prevent concurrent grants from exceeding MAX_SUPER_ADMINS
    const existingSupersRes = await client.query<{ id: string }>(
      `SELECT id FROM users WHERE is_super_admin = true AND deleted_at IS NULL FOR UPDATE`,
    );

    const userRes = await client.query<{
      id: string;
      email: string;
      is_super_admin: boolean;
    }>(
      `SELECT id, email, is_super_admin
       FROM users
       WHERE LOWER(email) = $1 AND deleted_at IS NULL
       FOR UPDATE`,
      [normalizedEmail],
    );

    const user = userRes.rows[0];
    if (!user) {
      throw new Error(`Account not found for email: ${normalizedEmail}`);
    }

    const alreadySuperAdmin = Boolean(user.is_super_admin);
    if (!alreadySuperAdmin && existingSupersRes.rows.length >= MAX_SUPER_ADMINS) {
      throw new Error(
        `Cannot grant super admin: maximum of ${MAX_SUPER_ADMINS} super admins already reached.`,
      );
    }

    if (!alreadySuperAdmin) {
      await client.query(`UPDATE users SET is_super_admin = true WHERE id = $1`, [user.id]);
    }

    const wsRes = await client.query<{ id: string }>(`SELECT id FROM workspaces`);
    for (const ws of wsRes.rows) {
      await client.query(
        `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at)
         VALUES ($1, $2, 'superadmin', now())
         ON CONFLICT (workspace_id, user_id)
         DO UPDATE SET role = 'superadmin'`,
        [ws.id, user.id],
      );
    }

    // Account-level audit log (workspace_id IS NULL)
    await client.query(
      `INSERT INTO audit_logs (workspace_id, actor_id, actor_type, action, target_type, target_id, metadata)
       VALUES (NULL, $1, 'system', 'user.superadmin_granted', 'user', $2, $3::jsonb)`,
      [
        user.id,
        user.id,
        JSON.stringify({
          email: user.email,
          alreadySuperAdmin,
          workspacesUpdated: wsRes.rows.length,
        }),
      ],
    );

    await client.query("COMMIT");

    return {
      userId: user.id,
      email: user.email,
      alreadySuperAdmin,
      workspacesUpdated: wsRes.rows.length,
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    await client.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const emailArg = process.argv[2];
  if (!emailArg) {
    // eslint-disable-next-line no-console
    console.error("Usage: pnpm db:grant-superadmin <email>");
    process.exit(1);
  }

  grantSuperAdminByEmail(emailArg)
    .then((result) => {
      // eslint-disable-next-line no-console
      console.log(
        `Granted super admin to ${result.email} (${result.userId}); updated ${result.workspacesUpdated} workspace(s).`,
      );
      process.exit(0);
    })
    .catch((err: unknown) => {
      // eslint-disable-next-line no-console
      console.error("Failed to grant super admin:", err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
