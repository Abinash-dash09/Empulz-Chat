import { useAuthStore } from "../stores/auth";
import { disconnectRealtime } from "../stores/realtime";
import { useUiStore } from "../stores/ui";
import { clearAllMessageCaches } from "./message-cache";
import { queryClient } from "./query-client";
import { clearLastWorkspaceId } from "./workspace-api";

/** Ends the session on the server and clears everything this browser cached for the user. */
export async function signOut(): Promise<void> {
  disconnectRealtime();
  await useAuthStore.getState().logout();
  clearAllMessageCaches(queryClient);
  useUiStore.getState().clearPendingInviteToken();
  clearLastWorkspaceId();
  useUiStore.getState().dismissToast();
  queryClient.clear();
}
