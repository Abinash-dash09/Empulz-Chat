import { formatChannelLinksInText } from "@empulz/shared";
import { resolveClientChannelLinks } from "./channel-links";
import { splitTextAndGif } from "./gif-message";
import type { MessageDto } from "./message-cache";
import { playNotificationSound } from "./notification-sound";
import { queryClient } from "./query-client";
import {
  getChannelNotificationPreference,
  workspaceKeys,
  type ChannelDto,
  type ChannelNotificationPreferenceDto,
} from "./workspace-api";
import { useUiStore } from "../stores/ui";

const PREVIEW_MAX_LENGTH = 140;
const DEFAULT_PREFERENCE: ChannelNotificationPreferenceDto = { level: "all", mutedUntil: null };

/** One line of plain text. One-time messages never reveal what they say. */
export function getMessagePreview(msg: MessageDto): string {
  if (msg.isOneTimeView) return "Sent a one-time message";
  const { text: rawBody, gifUrl } = splitTextAndGif(msg.body);
  const body = formatChannelLinksInText(
    rawBody,
    resolveClientChannelLinks(undefined, rawBody, msg.channelLinks),
  );
  const text = body
    .replace(/```/g, " ")
    .replace(/^\s*(?:#{1,3}|>|[-*]|\d+\.)\s+/gm, "")
    .replace(/\*\*|__|~~|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (text) {
    return text.length > PREVIEW_MAX_LENGTH ? `${text.slice(0, PREVIEW_MAX_LENGTH)}…` : text;
  }
  if (gifUrl) return "Sent a GIF";
  return msg.attachments?.length ? "Sent a file" : "Sent a message";
}

async function loadPreference(
  workspaceId: string,
  channelId: string,
): Promise<ChannelNotificationPreferenceDto> {
  try {
    return await queryClient.fetchQuery({
      queryKey: workspaceKeys.channelNotificationPreference(workspaceId, channelId),
      queryFn: () => getChannelNotificationPreference(workspaceId, channelId),
      staleTime: 5 * 60 * 1000,
      retry: false,
    });
  } catch {
    return DEFAULT_PREFERENCE;
  }
}

async function isAllowedToNotify(
  workspaceId: string,
  channelId: string,
  isMentioned: boolean,
): Promise<boolean> {
  const pref = (await loadPreference(workspaceId, channelId)) ?? DEFAULT_PREFERENCE;
  if (pref.level === "nothing") return false;
  if (pref.level === "mentions_only") return isMentioned;
  if (pref.level === "muted") {
    return Boolean(pref.mutedUntil && new Date(pref.mutedUntil).getTime() <= Date.now());
  }
  return true;
}

/** A mention in a thread has no popup, only the sound. */
export async function playMentionInThreadSound(
  workspaceId: string,
  channelId: string,
): Promise<void> {
  if (await isAllowedToNotify(workspaceId, channelId, true)) playNotificationSound(true);
}

/**
 * Plays the sound and shows "<name>: <message>", unless the user's settings for the channel say no.
 * A message the user is already looking at gets only the sound.
 */
export async function showIncomingMessagePopup(
  workspaceId: string,
  channelId: string,
  msg: MessageDto,
  currentUserId: string,
  isLookingAtIt = false,
): Promise<void> {
  const isMentioned = Boolean(
    msg.mentions?.includes(currentUserId) || (msg.specialMentions?.length ?? 0) > 0,
  );
  if (!(await isAllowedToNotify(workspaceId, channelId, isMentioned))) return;
  playNotificationSound(isMentioned);
  if (isLookingAtIt) return;

  const channel = queryClient
    .getQueryData<ChannelDto[]>(workspaceKeys.channels(workspaceId))
    ?.find((ch) => ch.id === channelId);

  useUiStore.getState().addMessagePopup({
    id: msg.id,
    workspaceId,
    channelId,
    authorId: msg.authorId,
    authorName: msg.author?.displayName || "Someone",
    channelLabel: channel && channel.type !== "dm" ? `#${channel.name}` : null,
    preview: getMessagePreview(msg),
  });
}
