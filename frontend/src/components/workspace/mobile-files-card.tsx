import { useQuery } from "@tanstack/react-query";
import { ChevronRight, FileArchive, FileText, FolderOpen, Image } from "lucide-react";
import { countSharedFiles, type SharedItemType } from "../../lib/messages-api";
import { useUiStore } from "../../stores/ui";

// light-dark() follows the theme chosen in the app; "dark:" would follow the phone setting
const GROUPS = [
  {
    type: "docs",
    label: "Documents",
    hint: "PDF, DOCX, TXT",
    icon: FileText,
    color: "text-[light-dark(#c2410c,#f0a35e)]",
  },
  {
    type: "media",
    label: "Images & Media",
    hint: "Photos and videos",
    icon: Image,
    color: "text-[light-dark(#6d28d9,#a594f9)]",
  },
  {
    type: "other",
    label: "Other Files",
    hint: "ZIP and other formats",
    icon: FileArchive,
    color: "text-[light-dark(#0369a1,#7db8f0)]",
  },
] as const;

const ROW_CLASS =
  "flex w-full items-center rounded-xl text-left transition-colors cursor-pointer hover:bg-[var(--bg-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring";

/** Files in the phone menu, where the workspace rail and its Files button are hidden. */
export function MobileFilesCard({ isVisible, onOpen }: { isVisible: boolean; onOpen: () => void }) {
  const openFiles = useUiStore((s) => s.openFiles);
  // Counted again each time the menu opens; without an answer the card just has no number
  const { data: count } = useQuery({
    queryKey: ["shared-files-count"],
    queryFn: countSharedFiles,
    enabled: isVisible,
    staleTime: 0,
    retry: false,
  });

  const open = (type: SharedItemType) => {
    openFiles(type);
    onOpen();
  };

  return (
    <section
      aria-label="Files"
      className="glass-card rounded-2xl border border-[var(--border-hairline)] p-2 sm:hidden"
    >
      <button
        type="button"
        onClick={() => open("all")}
        aria-label={count === undefined ? "All files" : `All files, ${count} in total`}
        className={`${ROW_CLASS} gap-3 p-1.5`}
      >
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-primary-soft)] text-primary">
          <FolderOpen className="h-5 w-5" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold text-text">Files</span>
          <span className="block truncate text-xs text-[var(--text-muted)]">
            Shared files &amp; documents
          </span>
        </span>
        {count !== undefined && (
          <span className="shrink-0 rounded-full border border-[var(--border-subtle)] px-2 py-0.5 text-xs font-semibold tabular-nums text-[var(--text-secondary)]">
            {count}
          </span>
        )}
        <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
      </button>
      <div className="mx-1.5 my-2 h-px bg-[var(--border-hairline)]" />
      {GROUPS.map(({ type, label, hint, icon: Icon, color }) => (
        <button
          key={type}
          type="button"
          onClick={() => open(type)}
          className={`${ROW_CLASS} gap-3 px-1.5 py-2`}
        >
          <Icon className={`h-4 w-4 shrink-0 ${color}`} aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-text">{label}</span>
            <span className="block truncate text-xs text-[var(--text-muted)]">{hint}</span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
        </button>
      ))}
    </section>
  );
}
