import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  AtSign,
  BellOff,
  Bookmark,
  ChevronDown,
  ChevronRight,
  Hash,
  Inbox,
  Loader2,
  Lock,
  LogOut,
  Megaphone,
  PanelLeftClose,
  Plus,
  Search,
  Settings,
  Shield,
  ShieldPlus,
  SidebarOpen,
  Trash2,
  Users,
  Video,
  X,
  type LucideIcon,
} from "lucide-react";
import { createChannelSchema, hasRole, type ChannelCategoryDto } from "@empulz/shared";
import { useUpcomingMeeting } from "../../features/meetings/useUpcomingMeeting";
import { LightsSwitch } from "../newyear/lights-switch";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { ApiError } from "../../lib/api-client";
import { getAvatarTone } from "../../lib/avatar-colors";
import { CreateGroupDmModal } from "./dialogs/create-group-dm-modal";
import { signOut } from "../../lib/sign-out";
import {
  createChannel,
  createOrGetDm,
  createRoleRequest,
  deleteChannelCategory,
  listChannelCategories,
  listRoles,
  listWorkspaceMembers,
  reorderChannels,
  workspaceKeys,
  type ChannelDto,
  type DmChannelDto,
  type PublicOrPrivateChannelDto,
  type WorkspaceDto,
  type WorkspaceMemberDto,
} from "../../lib/workspace-api";
import { useUiStore } from "../../stores/ui";
import { useAuthStore } from "../../stores/auth";
import { getUnreadCount, useRealtimeStore } from "../../stores/realtime";
import { ChannelOrderList } from "./channel-order-list";
import { PresenceDot } from "./presence-dot";
import { QuickSwitcherModal } from "./quick-switcher-modal";
import { AvatarContent } from "../ui/avatar-content";

const PROTECTED_CATEGORY_NAMES = new Set(["start here", "everyone", "tech", "sales"]);

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  return name.trim().slice(0, 2).toUpperCase() || "U";
}

/** A new channel has position 0 and goes last, until an admin moves it. */
function getChannelRank(ch: PublicOrPrivateChannelDto): number {
  return ch.position || (ch.isDefault ? 0 : Number.MAX_SAFE_INTEGER);
}

/** Glass tile with a number or a dot when there is something new. */
function QuickTile({
  icon: Icon,
  label,
  name,
  isActive,
  onClick,
  count = 0,
  hasDot = false,
}: {
  icon: LucideIcon;
  label: string;
  /** Full name for screen readers and the tooltip */
  name: string;
  isActive: boolean;
  onClick: () => void;
  count?: number;
  hasDot?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={name}
      aria-pressed={isActive}
      title={name}
      className="glass-tile relative flex h-[54px] min-w-0 flex-col items-center justify-center gap-1 rounded-[14px] transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      <span className="text-[10.5px] font-semibold leading-none">{label}</span>
      {count > 0 && (
        <span className="absolute -top-1.5 -right-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--accent-primary)] px-1 text-[10.5px] font-bold leading-none text-white tabular-nums shadow-sm dark:text-[#2a1206]">
          {count > 99 ? "99+" : count}
        </span>
      )}
      {hasDot && (
        <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-[#ef4f5f] shadow-sm" />
      )}
    </button>
  );
}

interface ChannelSidebarProps {
  workspace: WorkspaceDto;
  channels: ChannelDto[];
  categories?: ChannelCategoryDto[];
  activeChannelId?: string;
  isLoading: boolean;
  onCloseMobile?: () => void;
  /** On phones, where the workspace rail is hidden, the workspace menu switches between these */
  otherWorkspaces?: WorkspaceDto[];
  onSwitchWorkspace?: (workspaceId: string) => void;
}

export function ChannelSidebar({
  workspace,
  channels,
  categories: categoriesProp,
  activeChannelId,
  isLoading,
  onCloseMobile,
  otherWorkspaces = [],
  onSwitchWorkspace,
}: ChannelSidebarProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const currentUser = useAuthStore((s) => s.user);
  const sidebarOpen = useUiStore((s) => s.sidebarOpen);
  const setSidebarOpen = useUiStore((s) => s.setSidebarOpen);
  const quickSwitcherOpen = useUiStore((s) => s.quickSwitcherOpen);
  const setQuickSwitcherOpen = useUiStore((s) => s.setQuickSwitcherOpen);
  const mainNavFilter = useUiStore((s) => s.mainNavFilter);
  const setMainNavFilter = useUiStore((s) => s.setMainNavFilter);
  const savedItemsOpen = useUiStore((s) => s.savedItemsOpen);
  const toggleSavedItems = useUiStore((s) => s.toggleSavedItems);
  const showToast = useUiStore((s) => s.showToast);
  const presenceMap = useRealtimeStore((s) => s.presenceByWorkspace[workspace.id]);

  const [workspaceDropdownOpen, setWorkspaceDropdownOpen] = useState(false);
  const [membersExpanded, setMembersExpanded] = useState(false);
  const { meeting, isInvited: isMeetingInvited } = useUpcomingMeeting();
  const meetingState = !isMeetingInvited
    ? null
    : meeting?.status === "in_progress"
      ? "live"
      : "upcoming";
  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({});
  const [createCategoryId, setCreateCategoryId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [deleteCategoryTarget, setDeleteCategoryTarget] = useState<ChannelCategoryDto | null>(null);
  const [isDeletingCategory, setIsDeletingCategory] = useState(false);
  const [roleRequestOpen, setRoleRequestOpen] = useState(false);
  const [selectedRoleId, setSelectedRoleId] = useState("");
  const [roleReason, setRoleReason] = useState("");
  const [isRequestingRole, setIsRequestingRole] = useState(false);
  const [roleRequestError, setRoleRequestError] = useState<string | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  const categoriesQuery = useQuery({
    queryKey: workspaceKeys.categories(workspace.id),
    queryFn: async () => {
      try {
        return await listChannelCategories(workspace.id);
      } catch {
        return [];
      }
    },
    enabled: Boolean(workspace.id) && categoriesProp === undefined,
  });

  const rolesQuery = useQuery({
    queryKey: workspaceKeys.roles(workspace.id),
    queryFn: async () => {
      try {
        return await listRoles(workspace.id);
      } catch {
        return [];
      }
    },
    enabled: Boolean(workspace.id) && roleRequestOpen,
  });

  const categories = categoriesProp ?? categoriesQuery.data ?? [];
  const isWorkspaceAdmin = hasRole(workspace.role, "admin");

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setQuickSwitcherOpen(!useUiStore.getState().quickSwitcherOpen);
      } else if (e.key === "Escape") {
        setWorkspaceDropdownOpen(false);
      }
    };
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, [setQuickSwitcherOpen]);

  useEffect(() => {
    if (!workspaceDropdownOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setWorkspaceDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [workspaceDropdownOpen]);

  // Create channel form state
  const [chanName, setChanName] = useState("");
  const [chanType, setChanType] = useState<"public" | "private">("public");
  const [chanTopic, setChanTopic] = useState("");
  const [chanError, setChanError] = useState<string | null>(null);
  const [isCreatingChannel, setIsCreatingChannel] = useState(false);

  // New DM state
  const [creatingDmUserId, setCreatingDmUserId] = useState<string | null>(null);
  const [groupDmOpen, setGroupDmOpen] = useState(false);
  const mutedChannelIds = useUiStore((s) => s.mutedChannelIds);

  const membersQuery = useQuery({
    queryKey: workspaceKeys.members(workspace.id),
    queryFn: () => listWorkspaceMembers(workspace.id),
    enabled: Boolean(workspace.id),
    retry: false,
  });

  const membersList = membersQuery.data;
  const memberById = useMemo(() => {
    const map = new Map<string, WorkspaceMemberDto>();
    for (const member of membersList ?? []) {
      map.set(member.id, member);
    }
    return map;
  }, [membersList]);

  const joinedChannels = channels.filter(
    (c): c is PublicOrPrivateChannelDto =>
      (c.type === "public" || c.type === "private") && c.isMember,
  );
  const sidebarChannels = joinedChannels
    .filter((c) => !c.archivedAt)
    .sort((a, b) => getChannelRank(a) - getChannelRank(b));
  const archivedChannels = joinedChannels.filter((c) => c.archivedAt);
  const dmChannels = channels.filter((c): c is DmChannelDto => c.type === "dm");
  const dmByMemberId = new Map(
    dmChannels.flatMap((dm) => (!dm.isGroupDm && dm.otherUser ? [[dm.otherUser.id, dm]] : [])),
  );
  // Latest chat first, then everyone not written to yet from A to Z
  const lastChatAt = (memberId: string) =>
    Date.parse(dmByMemberId.get(memberId)?.lastMessageAt ?? "") || 0;
  const sortedMembers = [...(membersList ?? [])].sort(
    (a, b) => lastChatAt(b.id) - lastChatAt(a.id) || a.displayName.localeCompare(b.displayName),
  );
  // Group chats, and chats with people who left the workspace, have no member row to open them from
  const otherDms = dmChannels.filter(
    (dm) => dm.isGroupDm || !dm.otherUser || !memberById.has(dm.otherUser.id),
  );
  const unreadDmCount = dmChannels.filter((dm) => dm.hasUnread && !mutedChannelIds[dm.id]).length;

  const activeChannels = channels.filter((c) => !c.archivedAt);
  const totalUnreadCount = activeChannels.reduce((sum, c) => sum + getUnreadCount(c), 0);
  const totalMentionCount = activeChannels.reduce((sum, c) => sum + (c.mentionCount ?? 0), 0);

  const handleReorder = async (channelIds: string[]) => {
    const key = workspaceKeys.channels(workspace.id);
    queryClient.setQueryData<ChannelDto[]>(key, (prev) =>
      prev?.map((ch) => {
        const index = channelIds.indexOf(ch.id);
        return index === -1 ? ch : { ...ch, position: index + 1 };
      }),
    );
    try {
      await reorderChannels(workspace.id, channelIds);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not move the channel", "error");
      await queryClient.invalidateQueries({ queryKey: key });
    }
  };

  /** Shows a view in the main area, or the channel again when it is already open. */
  const openView = (view: "unreads" | "mentions" | "meetings" | "files") => {
    setMainNavFilter(mainNavFilter === view ? "channel" : view);
    onCloseMobile?.();
  };

  /** On phones and tablets the sidebar covers the channel it opens. */
  const openChannel = (id: string) => {
    setMainNavFilter("channel");
    onCloseMobile?.();
    void navigate(`/w/${workspace.id}/c/${id}`);
  };

  const handleLogout = async () => {
    setWorkspaceDropdownOpen(false);
    await signOut();
    navigate("/login");
  };

  const handleCreateChannelSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCreatingChannel) return;
    setChanError(null);

    const parsed = createChannelSchema.safeParse({
      name: chanName,
      type: chanType,
      topic: chanTopic.trim() === "" ? undefined : chanTopic.trim(),
    });
    if (!parsed.success) {
      setChanError(parsed.error.issues[0]?.message ?? "Invalid channel details");
      return;
    }

    setIsCreatingChannel(true);
    try {
      const created = await createChannel(workspace.id, {
        name: parsed.data.name,
        type: parsed.data.type,
        topic: parsed.data.topic ?? null,
        ...(createCategoryId ? { categoryId: createCategoryId } : {}),
      });
      await queryClient.invalidateQueries({ queryKey: workspaceKeys.channels(workspace.id) });
      setChanName("");
      setChanTopic("");
      setChanType("public");
      setCreateCategoryId(null);
      setCreateOpen(false);
      openChannel(created.id);
    } catch (err) {
      if (err instanceof ApiError && err.statusCode === 409) {
        setChanError("A channel with this name already exists");
      } else {
        setChanError(err instanceof Error ? err.message : "Failed to create channel");
      }
    } finally {
      setIsCreatingChannel(false);
    }
  };

  const handleDeleteCategory = async () => {
    if (!deleteCategoryTarget || isDeletingCategory) return;
    setIsDeletingCategory(true);
    try {
      await deleteChannelCategory(workspace.id, deleteCategoryTarget.id);
      await queryClient.invalidateQueries({ queryKey: workspaceKeys.channels(workspace.id) });
      setDeleteCategoryTarget(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to delete section", "error");
    } finally {
      setIsDeletingCategory(false);
    }
  };

  const handleStartDm = async (userId: string) => {
    if (creatingDmUserId) return;
    setCreatingDmUserId(userId);
    try {
      const dm = await createOrGetDm(workspace.id, userId);
      await queryClient.invalidateQueries({ queryKey: workspaceKeys.channels(workspace.id) });
      openChannel(dm.id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not start direct message", "error");
    } finally {
      setCreatingDmUserId(null);
    }
  };

  /** One person or group chat. A member nobody has written to yet has no chat: a click starts it. */
  const renderChatRow = (dm?: DmChannelDto, member?: WorkspaceMemberDto) => {
    const isActive = mainNavFilter === "channel" && Boolean(dm) && dm?.id === activeChannelId;
    const isGroupDm = Boolean(dm?.isGroupDm);
    const label = isGroupDm
      ? dm?.name || dm?.members?.map((m) => m.displayName).join(", ") || "Group DM"
      : (member?.displayName ?? dm?.otherUser?.displayName ?? "Direct Message");
    const userId = member?.id ?? dm?.otherUser?.id ?? dm?.id ?? "";
    const isUnread = dm?.hasUnread === true;
    const isMuted = Boolean(dm && mutedChannelIds[dm.id]);
    const mentionCount = dm?.mentionCount ?? 0;
    const isOnline = Boolean(!isGroupDm && presenceMap?.[userId]);
    const className = `w-full flex items-center justify-between gap-2 px-2.5 py-1.5 pointer-coarse:py-2.5 rounded-[var(--radius-row)] border border-transparent text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
      isActive
        ? "glass-chip shadow-[var(--shadow-sm)] font-semibold"
        : isMuted
          ? "text-muted/60 opacity-60 hover:bg-[var(--bg-hover)]"
          : isUnread
            ? "text-text font-semibold hover:bg-[var(--bg-hover)]"
            : "text-[var(--text-secondary)] hover:text-text hover:bg-[var(--bg-hover)]"
    }`;
    const content = (
      <>
        <span className="flex items-center gap-2 min-w-0">
          {isGroupDm ? (
            <span className="relative shrink-0 flex items-center">
              <span className="w-5 h-5 rounded-md bg-[var(--accent-primary-soft)] text-primary font-bold text-[10px] flex items-center justify-center border border-primary/30">
                <Users className="h-3 w-3" />
              </span>
              {dm?.members && dm.members.length > 0 && (
                <span className="ml-0.5 px-1 rounded bg-surface border border-[var(--border-hairline)] text-[9px] text-muted">
                  {dm.members.length}
                </span>
              )}
            </span>
          ) : (
            <span className="relative shrink-0">
              <span
                className={`w-5 h-5 rounded-full font-semibold text-[10px] flex items-center justify-center ${getAvatarTone(userId)}`}
              >
                <AvatarContent userId={userId}>{getInitials(label)}</AvatarContent>
              </span>
              <span className="absolute -bottom-0.5 -right-0.5">
                <PresenceDot online={isOnline} />
              </span>
            </span>
          )}
          <span className="truncate">{label}</span>
          {userId === currentUser?.id && <span className="text-xs text-muted">(you)</span>}
          {isMuted && (
            <BellOff className="h-3 w-3 shrink-0 text-muted" aria-label="Muted conversation" />
          )}
          {member?.customStatusEmoji && (
            <span className="text-xs shrink-0" title={member.customStatusText ?? undefined}>
              {member.customStatusEmoji}
            </span>
          )}
        </span>
        {mentionCount > 0 ? (
          <span
            aria-label={`${mentionCount} unread mentions`}
            className="px-1.5 py-0.2 rounded-full bg-mention text-mention-text text-[10px] font-bold leading-4 tabular-nums shrink-0"
          >
            {mentionCount >= 100 ? "99+" : mentionCount}
          </span>
        ) : isUnread && !isActive && !isMuted ? (
          <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-primary shrink-0" />
        ) : null}
      </>
    );
    return dm ? (
      <Link
        key={dm.id}
        to={`/w/${workspace.id}/c/${dm.id}`}
        onClick={() => setMainNavFilter("channel")}
        aria-current={isActive ? "page" : undefined}
        className={className}
      >
        {content}
      </Link>
    ) : (
      <button
        key={userId}
        type="button"
        onClick={() => void handleStartDm(userId)}
        disabled={creatingDmUserId === userId}
        title={`Message ${label}`}
        className={className}
      >
        {content}
      </button>
    );
  };

  /** Everyone in the workspace; a click opens the chat with that person. */
  const directMessages = (
    <div className="group/members">
      <div className="flex items-center justify-between px-2 mb-1">
        <button
          type="button"
          onClick={() => setMembersExpanded((v) => !v)}
          aria-expanded={membersExpanded}
          className="flex items-center gap-1 text-[11.5px] font-semibold tracking-wide uppercase text-[var(--text-secondary)] hover:text-text cursor-pointer"
        >
          <span>Direct message{membersList ? ` (${membersList.length})` : ""}</span>
          {membersExpanded ? (
            <ChevronDown className="h-3 w-3" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3 w-3" aria-hidden="true" />
          )}
          {!membersExpanded && unreadDmCount > 0 && (
            <span
              aria-label={`${unreadDmCount} unread direct ${unreadDmCount === 1 ? "message" : "messages"}`}
              className="px-1.5 rounded-full bg-mention text-mention-text text-[10px] font-bold leading-4 tabular-nums"
            >
              {unreadDmCount > 99 ? "99+" : unreadDmCount}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setGroupDmOpen(true)}
          aria-label="New group message"
          title="New group message"
          className="tap-target p-1 rounded hover:bg-[var(--bg-hover)] text-muted hover:text-text opacity-80 group-hover/members:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {membersExpanded && (
        <div className="space-y-0.5 text-[13px]">
          {membersQuery.isLoading && (
            <p role="status" className="px-2.5 py-1.5 text-xs text-muted">
              Loading members...
            </p>
          )}
          {membersQuery.isError && (
            <div className="px-2.5 py-1.5 space-y-2">
              <p role="alert" className="text-xs text-danger">
                Failed to load members.
              </p>
              <Button size="sm" variant="outline" onClick={() => membersQuery.refetch()}>
                Retry
              </Button>
            </div>
          )}
          {sortedMembers.map((member) => renderChatRow(dmByMemberId.get(member.id), member))}
          {otherDms.map((dm) => renderChatRow(dm))}
        </div>
      )}
    </div>
  );

  const quickSwitcherModalNode = (
    <QuickSwitcherModal
      open={quickSwitcherOpen}
      onOpenChange={setQuickSwitcherOpen}
      workspaceId={workspace.id}
      currentUserId={currentUser?.id ?? ""}
      joinedChannels={[...joinedChannels, ...dmChannels]}
      members={membersQuery.data ?? []}
      onSelectChannel={(targetChannelId) => {
        setMainNavFilter("channel");
        navigate(`/w/${workspace.id}/c/${targetChannelId}`);
      }}
    />
  );

  if (!sidebarOpen) {
    return (
      <>
        <div className="glass-panel rounded-[20px] p-1.5 flex flex-col shrink-0">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Expand sidebar"
            onClick={() => setSidebarOpen(true)}
          >
            <SidebarOpen className="h-4 w-4" />
          </Button>
        </div>
        {quickSwitcherModalNode}
      </>
    );
  }

  return (
    <aside
      aria-label="Channels and members"
      className="w-full lg:w-[248px] shrink-0 h-full glass-sidebar flex flex-col select-none relative z-20"
    >
      {/* Workspace Header */}
      <div
        ref={dropdownRef}
        className="px-2.5 pt-3 pb-2.5 border-b border-[var(--border-hairline)] flex items-center justify-between gap-1 shrink-0 relative"
      >
        <button
          type="button"
          onClick={() => setWorkspaceDropdownOpen((open) => !open)}
          aria-expanded={workspaceDropdownOpen}
          aria-haspopup="menu"
          aria-label={`Workspace menu for ${workspace.name}`}
          className="group/ws relative flex items-center min-w-0 flex-1 py-1 px-1 rounded-[var(--radius-control)] hover:bg-[var(--bg-hover)] transition-colors text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className="font-display font-bold text-[17px] tracking-tight text-text truncate leading-tight"
                title={workspace.name}
              >
                {workspace.name}
              </span>
            </div>
            {workspace.role && membersList && (
              <div className="flex items-center gap-1.5 text-[12px] text-muted leading-tight mt-0.5 whitespace-nowrap">
                <span className="font-semibold text-primary capitalize">{workspace.role}</span>
                <span>·</span>
                <span>
                  {membersList.length} {membersList.length === 1 ? "member" : "members"}
                </span>
                <ChevronDown className="absolute right-0 bottom-1 h-3.5 w-3.5 text-muted opacity-0 transition-opacity group-hover/ws:opacity-100 pointer-coarse:opacity-100" />
              </div>
            )}
          </div>
        </button>

        {isWorkspaceAdmin && (
          <button
            type="button"
            onClick={() => {
              setCreateCategoryId(null);
              setCreateOpen(true);
            }}
            aria-label="Create new channel"
            title="Create new channel"
            className="glass-chip h-8 px-2.5 rounded-full text-[12px] font-semibold flex items-center justify-center hover:text-primary transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            New
          </button>
        )}

        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          aria-label="Collapse sidebar"
          title="Collapse sidebar"
          className="hidden lg:inline-flex h-8 w-7 -mr-1 items-center justify-center rounded-[var(--radius-row)] text-[var(--text-secondary)] hover:text-text hover:bg-[var(--bg-hover)] transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
        </button>

        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close sidebar"
            className="lg:hidden inline-flex items-center justify-center min-h-[44px] min-w-[44px] -mr-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}

        {workspaceDropdownOpen && (
          <div
            role="menu"
            aria-label="Workspace actions"
            className="absolute top-[54px] left-2.5 right-2.5 rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-surface shadow-[var(--shadow-lg)] p-1.5 z-40 space-y-0.5 text-[12.5px]"
          >
            {otherWorkspaces.length > 0 && (
              <div
                role="group"
                aria-label="Switch workspace"
                className="sm:hidden border-b border-[var(--border-hairline)] pb-1 mb-1"
              >
                {otherWorkspaces.map((ws) => (
                  <button
                    key={ws.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setWorkspaceDropdownOpen(false);
                      onSwitchWorkspace?.(ws.id);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-[var(--radius-row)] hover:bg-[var(--bg-hover)] text-text text-left cursor-pointer"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5 text-primary shrink-0" />
                    <span className="truncate">Switch to {ws.name}</span>
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setWorkspaceDropdownOpen(false);
                navigate(`/w/${workspace.id}/settings`);
              }}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-[var(--radius-row)] hover:bg-[var(--bg-hover)] text-text text-left cursor-pointer"
            >
              <Shield className="h-3.5 w-3.5 text-primary shrink-0" />
              <span>Workspace Settings (Admin)</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setWorkspaceDropdownOpen(false);
                navigate(`/w/${workspace.id}/settings`);
              }}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-[var(--radius-row)] hover:bg-[var(--bg-hover)] text-text text-left cursor-pointer"
            >
              <Users className="h-3.5 w-3.5 text-forest shrink-0" />
              <span>Invite Members</span>
            </button>
            {isWorkspaceAdmin && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setWorkspaceDropdownOpen(false);
                  setCreateCategoryId(null);
                  setCreateOpen(true);
                }}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-[var(--radius-row)] hover:bg-[var(--bg-hover)] text-text text-left cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5 text-primary shrink-0" />
                <span>Create Channel</span>
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setWorkspaceDropdownOpen(false);
                setQuickSwitcherOpen(true);
              }}
              className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-[var(--radius-row)] hover:bg-[var(--bg-hover)] text-text text-left cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Search className="h-3.5 w-3.5 text-muted shrink-0" />
                <span>Jump to channel or person</span>
              </span>
              <kbd className="font-mono text-[10px] text-muted">⌘K</kbd>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setWorkspaceDropdownOpen(false);
                setRoleRequestError(null);
                setRoleRequestOpen(true);
              }}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-[var(--radius-row)] hover:bg-[var(--bg-hover)] text-text text-left cursor-pointer"
            >
              <ShieldPlus className="h-3.5 w-3.5 text-primary shrink-0" />
              <span>Request Role</span>
            </button>
            <div className="h-px bg-[var(--border-hairline)] my-1" />
            <button
              type="button"
              role="menuitem"
              onClick={() => void handleLogout()}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-[var(--radius-row)] hover:bg-[var(--status-danger-soft)] text-danger text-left cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" />
              <span>Sign Out</span>
            </button>
            <div className="h-px bg-[var(--border-hairline)] my-1" />
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 text-[11px] text-muted">
              <Link
                to="/status"
                onClick={() => setWorkspaceDropdownOpen(false)}
                className="hover:text-text transition-colors"
              >
                System Status
              </Link>
              <Link
                to="/termsofconditions"
                onClick={() => setWorkspaceDropdownOpen(false)}
                className="hover:text-text transition-colors"
              >
                Terms
              </Link>
              <Link
                to="/privacypolicy"
                onClick={() => setWorkspaceDropdownOpen(false)}
                className="hover:text-text transition-colors"
              >
                Privacy
              </Link>
            </div>
          </div>
        )}
      </div>

      {/* Scrollable Navigation Tree */}
      <div className="flex-1 overflow-y-auto px-2 py-2.5 space-y-4">
        {/* Quick Views: Unreads, Mentions & reactions, Saved items, Meetings */}
        <div className="grid grid-cols-4 gap-1.5">
          <QuickTile
            icon={Inbox}
            label="Unreads"
            name={totalUnreadCount > 0 ? `Unreads, ${totalUnreadCount} new` : "Unreads"}
            isActive={mainNavFilter === "unreads"}
            onClick={() => openView("unreads")}
            count={totalUnreadCount}
          />
          <QuickTile
            icon={AtSign}
            label="Mentions"
            name={
              totalMentionCount > 0
                ? `Mentions & reactions, ${totalMentionCount} new`
                : "Mentions & reactions"
            }
            isActive={mainNavFilter === "mentions"}
            onClick={() => openView("mentions")}
            count={totalMentionCount}
          />
          <QuickTile
            icon={Bookmark}
            label="Saved"
            name="Saved items"
            isActive={savedItemsOpen}
            onClick={() => {
              toggleSavedItems();
              onCloseMobile?.();
            }}
          />
          <QuickTile
            icon={Video}
            label="Meet"
            name={meetingState ? `Meetings, 1 ${meetingState}` : "Meetings"}
            isActive={mainNavFilter === "meetings"}
            onClick={() => openView("meetings")}
            hasDot={meetingState !== null}
          />
        </div>
        <button
          type="button"
          onClick={() => openView("files")}
          aria-pressed={mainNavFilter === "files"}
          className={`w-full flex sm:hidden items-center px-2.5 py-1.5 pointer-coarse:py-2.5 rounded-[var(--radius-row)] text-[13.5px] border border-transparent transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
            mainNavFilter === "files"
              ? "glass-chip shadow-[var(--shadow-sm)] font-semibold"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-text"
          }`}
        >
          Files
        </button>

        {isLoading ? (
          <div role="status" aria-label="Loading channels" className="space-y-2 px-2 animate-pulse">
            <div className="h-4 bg-[var(--bg-elevated)] rounded w-1/2" />
            <div className="h-7 bg-[var(--bg-elevated)] rounded" />
            <div className="h-7 bg-[var(--bg-elevated)] rounded" />
          </div>
        ) : (
          <>
            {(() => {
              const renderChannelItem = (ch: PublicOrPrivateChannelDto) => {
                const isActive = mainNavFilter === "channel" && ch.id === activeChannelId;
                const isUnread = ch.hasUnread === true;
                const mentionCount = ch.mentionCount ?? 0;
                const isMuted = Boolean(mutedChannelIds[ch.id]);
                return (
                  <Link
                    key={ch.id}
                    to={`/w/${workspace.id}/c/${ch.id}`}
                    draggable={false}
                    onClick={() => setMainNavFilter("channel")}
                    aria-current={isActive ? "page" : undefined}
                    className={`flex items-center justify-between gap-2 px-2.5 py-1.5 pointer-coarse:py-2.5 rounded-[var(--radius-row)] border border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring ${
                      isActive
                        ? "glass-chip shadow-[var(--shadow-sm)] font-semibold"
                        : isMuted
                          ? "text-muted/60 opacity-60 hover:bg-[var(--bg-hover)]"
                          : isUnread
                            ? "text-text font-semibold hover:bg-[var(--bg-hover)]"
                            : "text-[var(--text-secondary)] hover:text-text hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      {ch.isAnnouncement ? (
                        <Megaphone
                          className={`h-3.5 w-3.5 shrink-0 ${isActive ? "text-primary" : "text-warning"}`}
                          aria-label="Announcement channel"
                        />
                      ) : ch.type === "private" ? (
                        <Lock
                          className={`h-3.5 w-3.5 shrink-0 ${isActive ? "text-primary" : "text-warning/90"}`}
                          aria-label="Private channel"
                        />
                      ) : (
                        <Hash
                          className={`h-3.5 w-3.5 shrink-0 ${isActive ? "text-primary" : "opacity-75"}`}
                          aria-hidden="true"
                        />
                      )}
                      <span className="truncate">{ch.name}</span>
                      {isMuted && (
                        <BellOff
                          className="h-3 w-3 shrink-0 text-muted"
                          aria-label="Muted channel"
                        />
                      )}
                    </span>
                    {mentionCount > 0 ? (
                      <span
                        aria-label={`${mentionCount} unread mentions`}
                        className="px-1.5 py-0.2 rounded-full bg-mention text-mention-text text-[10px] font-bold leading-4 tabular-nums shrink-0"
                      >
                        {mentionCount >= 100 ? "99+" : mentionCount}
                      </span>
                    ) : isUnread && !isActive && !isMuted ? (
                      <span
                        aria-hidden="true"
                        className="w-1.5 h-1.5 rounded-full bg-primary shrink-0"
                      />
                    ) : null}
                  </Link>
                );
              };

              // Channels for everyone share one group; the team groups (Tech, ...) come below it
              const teamCategories = categories.filter(
                (cat) => !sidebarChannels.some((ch) => ch.categoryId === cat.id && ch.isDefault),
              );
              const teamCategoryIds = new Set(teamCategories.map((cat) => cat.id));
              const groups = [
                {
                  id: "channels",
                  name: "Channels",
                  categoryId: null,
                  isCollapsedDefault: false,
                  channels: sidebarChannels.filter(
                    (ch) => !ch.categoryId || !teamCategoryIds.has(ch.categoryId),
                  ),
                },
                ...teamCategories.map((cat) => ({
                  id: cat.id,
                  name: cat.name,
                  categoryId: cat.id,
                  isCollapsedDefault: cat.isCollapsedDefault,
                  channels: sidebarChannels.filter((ch) => ch.categoryId === cat.id),
                })),
              ];

              return groups.map((group) => {
                const hideGroup =
                  !isWorkspaceAdmin && group.channels.length === 0 && joinedChannels.length > 0;
                const isCollapsed = collapsedCategories[group.id] ?? group.isCollapsedDefault;
                const mentions = group.channels.reduce((sum, c) => sum + (c.mentionCount ?? 0), 0);
                const hasUnread = group.channels.some((c) => c.hasUnread);
                const createLabel = group.categoryId
                  ? `Create channel in ${group.name}`
                  : "Create channel";

                return (
                  <React.Fragment key={group.id}>
                    {!hideGroup && (
                      <div className="group/category">
                        <div className="flex items-center justify-between px-2 mb-1">
                          <button
                            type="button"
                            aria-expanded={!isCollapsed}
                            onClick={() =>
                              setCollapsedCategories((prev) => ({
                                ...prev,
                                [group.id]: !isCollapsed,
                              }))
                            }
                            className="flex items-center gap-1 text-[11.5px] font-semibold tracking-wide uppercase text-[var(--text-secondary)] hover:text-text cursor-pointer min-w-0"
                          >
                            <span className="truncate">{group.name}</span>
                            {isCollapsed ? (
                              <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                            ) : (
                              <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
                            )}
                            {isCollapsed && mentions > 0 && (
                              <span
                                data-testid={`category-mention-badge-${group.id}`}
                                className="ml-1 px-1.5 py-0.2 rounded-full bg-mention text-mention-text text-[10px] font-bold tabular-nums"
                              >
                                {mentions >= 100 ? "99+" : mentions}
                              </span>
                            )}
                            {isCollapsed && mentions === 0 && hasUnread && (
                              <span
                                data-testid={`category-unread-dot-${group.id}`}
                                className="ml-1 h-2 w-2 rounded-full bg-primary inline-block"
                              />
                            )}
                          </button>
                          {isWorkspaceAdmin && (
                            <div className="flex items-center gap-0.5 shrink-0">
                              {group.categoryId &&
                                !PROTECTED_CATEGORY_NAMES.has(group.name.trim().toLowerCase()) &&
                                !group.channels.some((ch) => Boolean(ch.isDefault)) && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const cat = categories.find((c) => c.id === group.categoryId);
                                      if (cat) setDeleteCategoryTarget(cat);
                                    }}
                                    aria-label={`Delete section ${group.name}`}
                                    title={`Delete section ${group.name}`}
                                    className="tap-target p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-danger opacity-80 group-hover/category:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer shrink-0"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              <button
                                type="button"
                                onClick={() => {
                                  setCreateCategoryId(group.categoryId);
                                  setCreateOpen(true);
                                }}
                                aria-label={createLabel}
                                title={createLabel}
                                className="tap-target p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[var(--text-primary)] opacity-80 group-hover/category:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer shrink-0"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                        {!isCollapsed && (
                          <div className="space-y-0.5 text-[13px] pl-1">
                            <ChannelOrderList
                              channels={group.channels}
                              canReorder={isWorkspaceAdmin}
                              onReorder={(ids) => void handleReorder(ids)}
                              renderChannel={renderChannelItem}
                            />
                            {group.id === "channels" && (
                              <>
                                {joinedChannels.length === 0 && (
                                  <p className="px-2.5 py-1.5 text-xs text-muted">
                                    No channels joined yet.
                                  </p>
                                )}
                                {isWorkspaceAdmin && archivedChannels.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => setArchivedOpen(true)}
                                    className="w-full flex items-center gap-2 px-2.5 py-1.5 pointer-coarse:py-2.5 rounded-[var(--radius-row)] text-[13px] text-[var(--text-secondary)] hover:text-text hover:bg-[var(--bg-hover)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
                                  >
                                    <span>Archived channels</span>
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                    {group.id === "channels" && directMessages}
                  </React.Fragment>
                );
              });
            })()}
          </>
        )}
      </div>

      {/* Create Channel Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create channel</DialogTitle>
            <DialogDescription>
              Use lowercase letters, numbers, hyphens, or underscores (no spaces).
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreateChannelSubmit} noValidate className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="create-channel-name"
                className="block text-xs font-semibold text-[var(--text-primary)]"
              >
                Channel name
              </label>
              <input
                id="create-channel-name"
                type="text"
                value={chanName}
                onChange={(e) => setChanName(e.target.value)}
                placeholder="e.g. design-reviews"
                aria-invalid={!!chanError}
                className="w-full px-3 py-2 rounded-[var(--radius-control)] bg-background border border-[var(--border-hairline)] text-sm text-text placeholder:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
              <p className="text-[11px] text-[var(--text-muted)]">
                Must start with a lowercase letter or number. Only a-z, 0-9, -, and _ allowed.
              </p>
            </div>

            <fieldset className="space-y-1.5">
              <legend className="block text-xs font-semibold text-[var(--text-primary)]">
                Visibility
              </legend>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] cursor-pointer text-xs">
                  <input
                    type="radio"
                    name="channel-type"
                    value="public"
                    checked={chanType === "public"}
                    onChange={() => {
                      setChanType("public");
                    }}
                  />
                  <span>Public (anyone in workspace)</span>
                </label>
                <label className="flex items-center gap-2 p-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] cursor-pointer text-xs">
                  <input
                    type="radio"
                    name="channel-type"
                    value="private"
                    checked={chanType === "private"}
                    onChange={() => setChanType("private")}
                  />
                  <span>Private (invite only)</span>
                </label>
              </div>
              {chanType === "private" && (
                <p className="text-[11px] text-[var(--text-muted)] pt-1">
                  Super admins can see private channels.
                </p>
              )}
            </fieldset>

            <div className="space-y-1.5">
              <label
                htmlFor="create-channel-topic"
                className="block text-xs font-semibold text-[var(--text-primary)]"
              >
                Topic (optional)
              </label>
              <input
                id="create-channel-topic"
                type="text"
                value={chanTopic}
                onChange={(e) => setChanTopic(e.target.value)}
                placeholder="What is this channel for?"
                maxLength={250}
                className="w-full px-3 py-2 rounded-[var(--radius-control)] bg-background border border-[var(--border-hairline)] text-sm text-text placeholder:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              />
            </div>

            {chanError && (
              <p role="alert" className="text-xs text-danger font-medium">
                {chanError}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={isCreatingChannel} className="gap-1.5">
                {isCreatingChannel && <Loader2 className="h-4 w-4 animate-spin" />}
                Create channel
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Section Confirmation Dialog */}
      <Dialog
        open={Boolean(deleteCategoryTarget)}
        onOpenChange={(open) => {
          if (!open && !isDeletingCategory) setDeleteCategoryTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete section</DialogTitle>
            <DialogDescription>
              {deleteCategoryTarget
                ? `Delete section ${deleteCategoryTarget.name}? Channels inside it are not deleted. They move to Channels.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              disabled={isDeletingCategory}
              onClick={() => setDeleteCategoryTarget(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              disabled={isDeletingCategory}
              onClick={() => void handleDeleteCategory()}
            >
              {isDeletingCategory ? "Deleting..." : "Delete section"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Archived Channels Dialog */}
      <Dialog open={archivedOpen} onOpenChange={setArchivedOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Archived channels</DialogTitle>
            <DialogDescription>
              Open an archived channel to view it or unarchive it.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {archivedChannels.map((ch) => (
              <div
                key={ch.id}
                className="flex items-center justify-between gap-3 p-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
              >
                <span className="truncate text-sm text-[var(--text-muted)]">
                  #{ch.name} (archived)
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setArchivedOpen(false);
                    openChannel(ch.id);
                  }}
                >
                  Open
                </Button>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <CreateGroupDmModal
        open={groupDmOpen}
        onOpenChange={setGroupDmOpen}
        workspaceId={workspace.id}
        members={membersQuery.data ?? []}
        currentUserId={currentUser?.id ?? ""}
        onCreated={openChannel}
      />

      {/* On phones the workspace rail, which has these buttons, is hidden */}
      <div className="flex sm:hidden items-center justify-end gap-1 p-2 shrink-0">
        <LightsSwitch />
        <Link
          to="/settings/profile"
          aria-label="Profile and session settings"
          title="Settings"
          className="h-9 w-9 rounded-full text-[var(--text-secondary)] hover:text-text hover:bg-[var(--bg-hover)] flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring shrink-0"
        >
          <Settings className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>

      {/* Request Role Dialog */}
      <Dialog open={roleRequestOpen} onOpenChange={setRoleRequestOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Request Workspace Role</DialogTitle>
            <DialogDescription>
              Ask workspace administrators to assign you a custom role in {workspace.name}.
            </DialogDescription>
          </DialogHeader>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!selectedRoleId || isRequestingRole) return;
              setRoleRequestError(null);
              setIsRequestingRole(true);
              try {
                await createRoleRequest(workspace.id, {
                  roleId: selectedRoleId,
                  reason: roleReason.trim() || undefined,
                });
                showToast("Role request submitted");
                setRoleReason("");
                setSelectedRoleId("");
                setRoleRequestOpen(false);
              } catch (err) {
                setRoleRequestError(
                  err instanceof Error ? err.message : "Failed to submit role request",
                );
              } finally {
                setIsRequestingRole(false);
              }
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <label
                htmlFor="request-role-select"
                className="block text-xs font-semibold text-[var(--text-primary)]"
              >
                Role
              </label>
              <select
                id="request-role-select"
                value={selectedRoleId}
                onChange={(e) => setSelectedRoleId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)]"
              >
                <option value="">Select a role...</option>
                {(rolesQuery.data ?? []).map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="request-role-reason"
                className="block text-xs font-semibold text-[var(--text-primary)]"
              >
                Reason (optional)
              </label>
              <textarea
                id="request-role-reason"
                value={roleReason}
                onChange={(e) => setRoleReason(e.target.value)}
                rows={3}
                maxLength={500}
                placeholder="Why do you need this role?"
                className="w-full px-3 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm text-[var(--text-primary)]"
              />
            </div>

            {roleRequestError && (
              <p role="alert" className="text-xs text-danger font-medium">
                {roleRequestError}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setRoleRequestOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!selectedRoleId || isRequestingRole}>
                {isRequestingRole && <Loader2 className="h-4 w-4 animate-spin mr-1.5" />}
                Submit Request
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {quickSwitcherModalNode}
    </aside>
  );
}
