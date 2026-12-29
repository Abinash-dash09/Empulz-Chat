import type { PoolClient } from "pg";
import { extractChannelLinkIds, type ChannelLinkDto, type WorkspaceRole } from "@empulz/shared";
import { canAccessChannel } from "../authz/index.js";

type DatabaseClient = PoolClient;

/**
 * Resolves `<#channelId>` tokens across message bodies for a specific viewer.
 * Never returns the real channel name if the channel is deleted, is a DM,
 * or the viewer lacks read access.
 */
export async function resolveChannelLinksForViewer(
  client: DatabaseClient,
  params: {
    workspaceId: string;
    userId: string;
    workspaceRole: WorkspaceRole;
  },
  bodies: Array<string | null | undefined>,
): Promise<Map<string, ChannelLinkDto>> {
  const result = new Map<string, ChannelLinkDto>();
  const allIds = new Set<string>();
  for (const body of bodies) {
    if (!body) continue;
    for (const id of extractChannelLinkIds(body)) {
      allIds.add(id);
    }
  }
  if (allIds.size === 0) return result;

  const idList = Array.from(allIds);
  const chRes = await client.query<{ id: string; name: string | null; type: string }>(
    `SELECT id, name, type
     FROM channels
     WHERE workspace_id = $1 AND id = ANY($2::uuid[])`,
    [params.workspaceId, idList],
  );

  const byId = new Map(chRes.rows.map((r) => [r.id.toLowerCase(), r]));
  for (const id of idList) {
    const ch = byId.get(id);
    if (!ch || ch.type === "dm" || !ch.name) {
      result.set(id, { id, name: null, accessible: false });
      continue;
    }

    if (ch.type === "private") {
      const memRes = await client.query(
        `SELECT 1 FROM channel_members WHERE workspace_id = $1 AND channel_id = $2 AND user_id = $3`,
        [params.workspaceId, ch.id, params.userId],
      );
      if (memRes.rows.length === 0) {
        result.set(id, { id: ch.id, name: null, accessible: false });
        continue;
      }
    }

    const access = await canAccessChannel(
      client,
      { userId: params.userId, workspaceRole: params.workspaceRole },
      ch.id,
      "read",
    );
    if (access.allowed) {
      result.set(id, { id: ch.id, name: ch.name, accessible: true });
    } else {
      result.set(id, { id: ch.id, name: null, accessible: false });
    }
  }

  return result;
}

/**
 * Resolves `<#channelId>` tokens for workspace-wide WS broadcasts.
 * Only exposes names of public channels; private/deleted channels are marked inaccessible
 * so their names are never leaked over shared workspace WS channels.
 */
export async function resolvePublicChannelLinks(
  client: DatabaseClient,
  workspaceId: string,
  bodies: Array<string | null | undefined>,
): Promise<Map<string, ChannelLinkDto>> {
  const result = new Map<string, ChannelLinkDto>();
  const allIds = new Set<string>();
  for (const body of bodies) {
    if (!body) continue;
    for (const id of extractChannelLinkIds(body)) {
      allIds.add(id);
    }
  }
  if (allIds.size === 0) return result;

  const idList = Array.from(allIds);
  const chRes = await client.query<{ id: string; name: string | null; type: string }>(
    `SELECT id, name, type
     FROM channels
     WHERE workspace_id = $1 AND id = ANY($2::uuid[])`,
    [workspaceId, idList],
  );
  const byId = new Map(chRes.rows.map((r) => [r.id.toLowerCase(), r]));
  for (const id of idList) {
    const ch = byId.get(id);
    if (ch && ch.type === "public" && ch.name) {
      result.set(id, { id: ch.id, name: ch.name, accessible: true });
    } else {
      result.set(id, { id, name: null, accessible: false });
    }
  }
  return result;
}

export function pickChannelLinksForBody(
  body: string | null | undefined,
  resolvedMap: Map<string, ChannelLinkDto>,
): ChannelLinkDto[] | undefined {
  if (!body || resolvedMap.size === 0) return undefined;
  const ids = extractChannelLinkIds(body);
  if (ids.length === 0) return undefined;
  return ids.map((id) => resolvedMap.get(id) ?? { id, name: null, accessible: false });
}
