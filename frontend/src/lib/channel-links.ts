import { extractChannelLinkIds, type ChannelLinkDto } from "@empulz/shared";
import { queryClient } from "./query-client";
import { workspaceKeys, type ChannelDto } from "./workspace-api";

/**
 * Enriches server-provided `channelLinks` using the browser's cached channel list
 * (`workspaceKeys.channels(workspaceId)`), which contains only channels the current
 * user has access to. This lets live WS broadcasts (which omit private channel names)
 * immediately render `#name` for authorized members while still showing `#private-channel`
 * for non-members.
 */
export function resolveClientChannelLinks(
  workspaceId: string | undefined,
  body: string | null | undefined,
  channelLinks?: ChannelLinkDto[],
): ChannelLinkDto[] | undefined {
  const channels = workspaceId
    ? queryClient.getQueryData<ChannelDto[]>(workspaceKeys.channels(workspaceId))
    : undefined;
  const byClientId = new Map<string, ChannelDto>();
  for (const ch of channels ?? []) {
    if (ch.type !== "dm" && ch.name) {
      byClientId.set(ch.id.toLowerCase(), ch);
    }
  }

  if (byClientId.size === 0) {
    return channelLinks;
  }

  const byServerId = new Map<string, ChannelLinkDto>();
  for (const link of channelLinks ?? []) {
    byServerId.set(link.id.toLowerCase(), link);
  }

  const ids = body ? extractChannelLinkIds(body) : [];
  const allKeys = new Set<string>([...byServerId.keys(), ...ids]);
  if (allKeys.size === 0) {
    return channelLinks;
  }

  const resolved: ChannelLinkDto[] = [];
  for (const key of allKeys) {
    const srv = byServerId.get(key);
    if (srv?.accessible && srv.name) {
      resolved.push(srv);
      continue;
    }
    const local = byClientId.get(key);
    if (local && local.name) {
      resolved.push({ id: local.id, name: local.name, accessible: true });
      continue;
    }
    if (srv) {
      resolved.push(srv);
    }
  }
  return resolved.length > 0 ? resolved : channelLinks;
}
