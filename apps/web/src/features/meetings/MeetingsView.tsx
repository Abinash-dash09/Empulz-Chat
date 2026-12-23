import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Calendar, ExternalLink, Loader2, Menu, RefreshCw, Video } from "lucide-react";
import type { CalendarEventDto } from "@empulz/shared";
import {
  getCalendarEventsWithSync,
  getGoogleAuthUrl,
  triggerCalendarSync,
} from "../../lib/calendar-api";
import { Button } from "../../components/ui/button";
import { extractConferenceUrl } from "./meetingService";

interface MeetingsViewProps {
  workspaceId: string;
  workspaceName: string;
  backChannelName: string;
  onBackToChannel: () => void;
  onOpenMobileSidebar: () => void;
  mobileSidebarOpen: boolean;
}

function formatEventWhen(event: CalendarEventDto): string {
  const start = new Date(event.startTime);
  const end = new Date(event.endTime);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

  const now = new Date();
  const todayKey = now.toLocaleDateString("en-CA", { timeZone: tz });
  const tomorrow = new Date(now.getTime() + 86_400_000);
  const tomorrowKey = tomorrow.toLocaleDateString("en-CA", { timeZone: tz });
  const eventKey = start.toLocaleDateString("en-CA", { timeZone: tz });

  const dayLabel =
    eventKey === todayKey
      ? "Today"
      : eventKey === tomorrowKey
        ? "Tomorrow"
        : start.toLocaleDateString(undefined, {
            weekday: "short",
            month: "short",
            day: "numeric",
            timeZone: tz,
          });

  if (event.isAllDay) {
    return `${dayLabel} · All day (${tz})`;
  }

  const timeFmt: Intl.DateTimeFormatOptions = {
    hour: "numeric",
    minute: "2-digit",
    timeZone: tz,
  };
  return `${dayLabel} · ${start.toLocaleTimeString(undefined, timeFmt)} – ${end.toLocaleTimeString(undefined, timeFmt)} (${tz})`;
}

export function MeetingsView({
  workspaceId,
  workspaceName,
  backChannelName,
  onBackToChannel,
  onOpenMobileSidebar,
  mobileSidebarOpen,
}: MeetingsViewProps) {
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);

  const eventsQuery = useQuery({
    queryKey: ["google-calendar-events"],
    queryFn: getCalendarEventsWithSync,
    staleTime: 60_000,
    retry: false,
  });

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await triggerCalendarSync().catch(() => undefined);
      await queryClient.invalidateQueries({ queryKey: ["google-calendar-events"] });
    } finally {
      setRefreshing(false);
    }
  };

  const handleConnect = async () => {
    setConnectError(null);
    try {
      const authUrl = await getGoogleAuthUrl(workspaceId);
      window.location.assign(authUrl);
    } catch {
      setConnectError("Could not start Google Calendar connection. Please try again.");
    }
  };

  const data = eventsQuery.data;
  const events = (data?.events ?? []).filter((ev) => ev.status !== "cancelled");
  const isLoading = eventsQuery.isLoading;
  const connected = data?.connected ?? false;
  const accessExpired = data?.accessExpired ?? false;
  const syncError =
    connectError ??
    data?.syncError ??
    (eventsQuery.isError ? "Failed to load Google Calendar meetings." : null);

  return (
    <main
      id="main-content"
      className="flex-1 min-w-0 lg:min-w-[480px] h-full flex flex-col bg-[var(--bg-canvas)] overflow-y-auto p-4 sm:p-6"
    >
      <div className="max-w-[760px] mx-auto w-full space-y-4">
        <div className="bg-surface border border-[var(--border-hairline)] rounded-[var(--radius-card)] p-5 shadow-[var(--shadow-sm)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              aria-expanded={mobileSidebarOpen}
              onClick={onOpenMobileSidebar}
              className="lg:hidden inline-flex items-center justify-center min-h-[44px] min-w-[44px] rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <div>
              <h1 className="font-display font-semibold text-[18px] text-text">
                Meetings · Google Calendar
              </h1>
              <p className="text-[13px] text-muted mt-0.5">
                Today&apos;s and upcoming Google Calendar meetings in {workspaceName}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {connected && (
              <Button
                size="sm"
                variant="outline"
                onClick={handleRefresh}
                disabled={refreshing || eventsQuery.isFetching}
                className="gap-1.5"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshing || eventsQuery.isFetching ? "animate-spin" : ""}`}
                />
                Refresh
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={onBackToChannel}>
              Back to #{backChannelName}
            </Button>
          </div>
        </div>

        {syncError && (
          <div
            role="alert"
            className="bg-[var(--status-danger-soft)] border border-danger/30 rounded-[var(--radius-card)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-danger"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{syncError}</span>
            </div>
            {accessExpired ? (
              <Button size="sm" variant="outline" onClick={handleConnect} className="shrink-0">
                Reconnect
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={handleRefresh} className="shrink-0">
                Retry
              </Button>
            )}
          </div>
        )}

        {isLoading ? (
          <div
            role="status"
            aria-label="Loading meetings"
            className="bg-surface border border-[var(--border-hairline)] rounded-[var(--radius-card)] p-8 flex items-center justify-center gap-2.5 text-sm text-muted"
          >
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Syncing your Google Calendar...</span>
          </div>
        ) : !connected && !eventsQuery.isError ? (
          <div className="bg-surface/60 border border-dashed border-[var(--border-hairline)] rounded-[var(--radius-modal)] p-10 text-center space-y-3">
            <Calendar className="h-8 w-8 text-muted mx-auto" aria-hidden="true" />
            <h2 className="font-display font-semibold text-[18px] text-text">
              Google Calendar not connected
            </h2>
            <p className="text-[13.5px] text-[var(--text-secondary)] max-w-sm mx-auto">
              Connect your Google Calendar to see today&apos;s and upcoming meetings directly here.
            </p>
            <Button onClick={handleConnect}>Connect Google Calendar</Button>
          </div>
        ) : events.length === 0 ? (
          <div className="bg-surface/60 border border-dashed border-[var(--border-hairline)] rounded-[var(--radius-modal)] p-10 text-center space-y-2">
            <Video className="h-8 w-8 text-muted mx-auto" aria-hidden="true" />
            <h2 className="font-display font-semibold text-[18px] text-text">
              No upcoming meetings
            </h2>
            <p className="text-[13.5px] text-[var(--text-secondary)] max-w-sm mx-auto">
              When a Google Calendar meeting is scheduled, it will appear here.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {events.map((ev) => {
              const meetUrl = extractConferenceUrl(ev);
              return (
                <div
                  key={ev.id}
                  data-testid="meeting-event-card"
                  className="bg-surface border border-[var(--border-hairline)] rounded-[var(--radius-card)] p-5 shadow-[var(--shadow-sm)] flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-medium text-muted mb-1">
                      {formatEventWhen(ev)}
                    </div>
                    <h2 className="font-display font-semibold text-[17px] text-text truncate">
                      {ev.summary}
                    </h2>
                    {ev.location && (
                      <p className="text-[12.5px] text-[var(--text-secondary)] mt-0.5 truncate">
                        {ev.location}
                      </p>
                    )}
                  </div>
                  {meetUrl && (
                    <a
                      href={meetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[var(--radius-control)] bg-forest text-primary-foreground text-[13.5px] font-medium hover:opacity-95 transition-opacity shrink-0"
                    >
                      <span>Join</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
