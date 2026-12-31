import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileArchive,
  FileText,
  Loader2,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  isInlineSafeMimeType,
  isPlayableAudioMimeType,
  isPlayableVideoMimeType,
  isPreviewImageMimeType,
} from "@empulz/shared";
import { HEALTH_BASE_URL } from "../../lib/env";
import { rememberDownload } from "../../lib/downloads";
import type { AttachmentDto, CachedMessage } from "../../lib/message-cache";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";

export function sanitizeAttachmentUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    if (trimmed.startsWith("/api/v1/") && HEALTH_BASE_URL !== "/api") {
      return `${HEALTH_BASE_URL}${trimmed}`;
    }
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** "report.pdf" -> "PDF", null when the name has no extension. */
function attachmentFormat(fileName: string): string | null {
  return /\.([a-z0-9]{1,8})$/i.exec(fileName)?.[1]?.toUpperCase() ?? null;
}

export interface ImagePreview {
  images: AttachmentDto[];
  startId: string;
}

/** Collects previewable, non-infected, safe-URL photos from visible confirmed messages in display order. */
export function collectMessagePhotos(
  messages: ReadonlyArray<
    Pick<CachedMessage, "id" | "deletedAt" | "optimisticStatus" | "attachments">
  >,
  hiddenMessageIds?: readonly string[],
): AttachmentDto[] {
  const hidden = hiddenMessageIds?.length ? new Set(hiddenMessageIds) : null;
  const photos: AttachmentDto[] = [];
  for (const msg of messages) {
    if (
      msg.deletedAt ||
      msg.optimisticStatus === "pending" ||
      msg.optimisticStatus === "failed" ||
      hidden?.has(msg.id)
    ) {
      continue;
    }
    for (const att of msg.attachments ?? []) {
      if (
        isPreviewImageMimeType(att.mimeType) &&
        att.quarantineStatus !== "infected" &&
        sanitizeAttachmentUrl(att.url)
      ) {
        photos.push(att);
      }
    }
  }
  return photos;
}

export interface ImageLightboxProps {
  images: AttachmentDto[];
  startId?: string;
  currentId?: string;
  onSelectId?: (id: string) => void;
  hasMoreOlder?: boolean;
  isLoadingOlder?: boolean;
  onLoadOlder?: () => void;
  workspaceId?: string;
  onClose: () => void;
}

/** Full-screen photo viewer with prev/next navigation, keyboard/swipe support, zoom, and download. */
export function ImageLightbox({
  images,
  startId,
  currentId,
  onSelectId,
  hasMoreOlder = false,
  isLoadingOlder = false,
  onLoadOlder,
  workspaceId,
  onClose,
}: ImageLightboxProps) {
  const [internalId, setInternalId] = useState<string>(() => startId ?? images[0]?.id ?? "");
  const activeId = currentId ?? internalId;
  const [zoom, setZoom] = useState(100);
  const [prevActiveId, setPrevActiveId] = useState(activeId);
  if (activeId !== prevActiveId) {
    setPrevActiveId(activeId);
    if (zoom !== 100) setZoom(100);
  }

  const touchStartRef = useRef<{ x: number; y: number; active: boolean } | null>(null);
  const dialogContentRef = useRef<HTMLDivElement>(null);

  const currentIndex = images.findIndex((image) => image.id === activeId);
  const image = currentIndex >= 0 ? images[currentIndex] : undefined;
  const url = image && sanitizeAttachmentUrl(image.url);

  const canPrev = currentIndex > 0 || (currentIndex === 0 && hasMoreOlder && Boolean(onLoadOlder));
  const canNext = currentIndex >= 0 && currentIndex < images.length - 1;

  // Keep keyboard focus inside the dialog if an arrow button unmounts while focused
  useEffect(() => {
    const content = dialogContentRef.current;
    if (!content) return;
    const activeEl = document.activeElement;
    if (activeEl && activeEl !== document.body && !content.contains(activeEl)) {
      return;
    }
    if (!content.contains(activeEl)) {
      content.focus({ preventScroll: true });
    }
  }, [canPrev, canNext, activeId]);

  if (!image || !url) return null;

  const selectId = (nextId: string) => {
    if (onSelectId) {
      onSelectId(nextId);
    } else {
      setInternalId(nextId);
    }
    setZoom(100);
  };

  const goPrev = () => {
    if (currentIndex > 0) {
      const target = images[currentIndex - 1];
      if (target) selectId(target.id);
    } else if (currentIndex === 0 && hasMoreOlder && onLoadOlder && !isLoadingOlder) {
      onLoadOlder();
    }
  };

  const goNext = () => {
    if (currentIndex >= 0 && currentIndex < images.length - 1) {
      const target = images[currentIndex + 1];
      if (target) selectId(target.id);
    }
  };

  const arrowClass =
    "absolute top-1/2 -translate-y-1/2 flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-wait focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring";

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        ref={dialogContentRef}
        tabIndex={-1}
        className="max-w-3xl focus:outline-none"
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") {
            if (!canPrev || isLoadingOlder) return;
            event.preventDefault();
            goPrev();
          } else if (event.key === "ArrowRight") {
            if (!canNext) return;
            event.preventDefault();
            goNext();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle className="truncate text-sm">{image.fileName}</DialogTitle>
          <DialogDescription>{formatAttachmentSize(image.fileSize)}</DialogDescription>
          <span className="sr-only" aria-live="polite">
            {image.fileName}, {formatAttachmentSize(image.fileSize)}
          </span>
        </DialogHeader>
        <div className="space-y-3">
          <div
            className="relative"
            onTouchStart={(event) => {
              if ((!canPrev && !canNext) || zoom !== 100 || event.touches.length !== 1) {
                touchStartRef.current = null;
                return;
              }
              const touch = event.touches[0]!;
              touchStartRef.current = { x: touch.clientX, y: touch.clientY, active: true };
            }}
            onTouchMove={(event) => {
              if (event.touches.length > 1) {
                touchStartRef.current = null;
              }
            }}
            onTouchEnd={(event) => {
              const start = touchStartRef.current;
              touchStartRef.current = null;
              if (
                !start?.active ||
                (!canPrev && !canNext) ||
                zoom !== 100 ||
                event.changedTouches.length !== 1
              ) {
                return;
              }
              const touch = event.changedTouches[0]!;
              const dx = touch.clientX - start.x;
              const dy = touch.clientY - start.y;
              if (Math.abs(dx) >= 50 && Math.abs(dx) > Math.abs(dy)) {
                if (dx < 0) {
                  if (canNext) goNext();
                } else if (canPrev && !isLoadingOlder) {
                  goPrev();
                }
              }
            }}
            onTouchCancel={() => {
              touchStartRef.current = null;
            }}
          >
            <div className="flex h-[60vh] items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 overflow-auto">
              <img
                key={image.id}
                src={url}
                alt={image.fileName}
                style={{ transform: `scale(${zoom / 100})`, transition: "transform 150ms ease" }}
                className="max-h-full max-w-full object-contain rounded"
              />
            </div>
            {canPrev && (
              <button
                type="button"
                aria-label="Previous photo"
                aria-busy={isLoadingOlder || undefined}
                disabled={isLoadingOlder}
                onClick={goPrev}
                className={`${arrowClass} left-2`}
              >
                {isLoadingOlder ? (
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                ) : (
                  <ChevronLeft className="h-5 w-5" aria-hidden="true" />
                )}
              </button>
            )}
            {canNext && (
              <button
                type="button"
                aria-label="Next photo"
                onClick={goNext}
                className={`${arrowClass} right-2`}
              >
                <ChevronRight className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
          </div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Button
                size="icon"
                variant="outline"
                aria-label="Zoom out"
                onClick={() => setZoom((z) => Math.max(75, z - 25))}
                className="h-8 w-8"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </Button>
              <span className="text-xs text-[var(--text-secondary)] w-12 text-center tabular-nums">
                {zoom}%
              </span>
              <Button
                size="icon"
                variant="outline"
                aria-label="Zoom in"
                onClick={() => setZoom((z) => Math.min(200, z + 25))}
                className="h-8 w-8"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </Button>
              <Button
                size="icon"
                variant="outline"
                aria-label="Reset zoom"
                onClick={() => setZoom(100)}
                className="h-8 w-8"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </Button>
            </div>
            <a
              href={url}
              download={image.fileName}
              onClick={() => rememberDownload(workspaceId, image)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] px-3 py-1.5 text-xs font-medium text-white transition-colors"
            >
              <Download className="h-3.5 w-3.5" />
              Download
            </a>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface MessageAttachmentsProps {
  attachments: AttachmentDto[];
  workspaceId?: string;
  hasText: boolean;
  /** All photos that can be opened, and the clicked one */
  onPreviewImage?: (preview: ImagePreview) => void;
}

export function MessageAttachments({
  attachments,
  workspaceId,
  hasText,
  onPreviewImage,
}: MessageAttachmentsProps) {
  const [expanded, setExpanded] = useState(false);
  const [internalPreview, setInternalPreview] = useState<ImagePreview | null>(null);

  if (attachments.length === 0) return null;

  const imageAttachments = attachments.filter((att) => isPreviewImageMimeType(att.mimeType));
  const openPreview = (att: AttachmentDto) =>
    (onPreviewImage ?? setInternalPreview)({
      images: imageAttachments.filter(
        (image) => image.quarantineStatus !== "infected" && sanitizeAttachmentUrl(image.url),
      ),
      startId: att.id,
    });
  const videoAttachments = attachments.filter((att) => isPlayableVideoMimeType(att.mimeType));
  const audioAttachments = attachments.filter((att) => isPlayableAudioMimeType(att.mimeType));
  const fileAttachments = attachments.filter(
    (att) =>
      !isPreviewImageMimeType(att.mimeType) &&
      !isPlayableVideoMimeType(att.mimeType) &&
      !isPlayableAudioMimeType(att.mimeType),
  );

  const hiddenCount = !expanded && imageAttachments.length > 6 ? imageAttachments.length - 6 : 0;
  const visibleImages = hiddenCount > 0 ? imageAttachments.slice(0, 6) : imageAttachments;

  return (
    <div className={hasText ? "mt-2 space-y-2" : "space-y-2"} aria-label="Message attachments">
      {imageAttachments.length === 1 && (
        <div className="flex flex-wrap gap-2.5">
          {imageAttachments.map((att) => {
            if (att.quarantineStatus === "infected") {
              return (
                <div
                  key={att.id}
                  data-testid="attachment-quarantined"
                  className="flex items-center gap-2 rounded-lg border border-danger/30 bg-[var(--status-danger-soft)] px-3 py-2 text-xs text-danger"
                >
                  <span className="font-medium blur-[2px] select-none">{att.fileName}</span>
                  <span className="font-semibold">Quarantined (blocked)</span>
                </div>
              );
            }
            const previewUrl = sanitizeAttachmentUrl(att.thumbnailUrl || att.url);
            if (!previewUrl) return null;
            return (
              <button
                key={att.id}
                type="button"
                aria-label={`Preview ${att.fileName}`}
                onClick={() => openPreview(att)}
                className="group/img relative overflow-hidden rounded-lg border border-[var(--border-hairline)] hover:border-primary/50 bg-[var(--bg-elevated)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors"
              >
                <img
                  src={previewUrl}
                  alt={att.fileName}
                  loading="lazy"
                  data-testid="attachment-image"
                  className="max-h-52 w-full sm:w-auto max-w-full sm:max-w-xs object-cover transition-transform duration-200 group-hover/img:scale-[1.03]"
                />
              </button>
            );
          })}
        </div>
      )}

      {imageAttachments.length >= 2 && (
        <div
          data-testid="attachment-image-grid"
          className="grid grid-cols-2 sm:grid-cols-3 gap-2 w-[360px] sm:w-[420px] max-w-full"
        >
          {visibleImages.map((att, idx) => {
            const isOverflowTile = idx === 5 && hiddenCount > 0;
            if (att.quarantineStatus === "infected") {
              if (isOverflowTile) {
                return (
                  <button
                    key={att.id}
                    type="button"
                    data-testid="attachment-image-more"
                    aria-label={`Show ${hiddenCount} more photos`}
                    onClick={() => setExpanded(true)}
                    className="relative aspect-square overflow-hidden rounded-lg border border-danger/30 bg-[var(--status-danger-soft)] flex flex-col items-center justify-center p-2 text-xs text-danger cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    <span className="text-base font-bold">+{hiddenCount}</span>
                  </button>
                );
              }
              return (
                <div
                  key={att.id}
                  data-testid="attachment-quarantined"
                  className="aspect-square flex flex-col items-center justify-center gap-1 rounded-lg border border-danger/30 bg-[var(--status-danger-soft)] p-2 text-center text-[11px] text-danger"
                >
                  <span className="font-medium blur-[2px] select-none truncate max-w-full">
                    {att.fileName}
                  </span>
                  <span className="font-semibold">Quarantined (blocked)</span>
                </div>
              );
            }
            const previewUrl = sanitizeAttachmentUrl(att.thumbnailUrl || att.url);
            if (!previewUrl) return null;
            if (isOverflowTile) {
              return (
                <button
                  key={att.id}
                  type="button"
                  data-testid="attachment-image-more"
                  aria-label={`Show ${hiddenCount} more photos (${att.fileName})`}
                  onClick={() => setExpanded(true)}
                  className="group/img relative aspect-square overflow-hidden rounded-lg border border-[var(--border-hairline)] hover:border-primary/50 bg-[var(--bg-elevated)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors"
                >
                  <img
                    src={previewUrl}
                    alt={att.fileName}
                    loading="lazy"
                    data-testid="attachment-image"
                    className="h-full w-full object-cover"
                  />
                  <div className="absolute inset-0 bg-black/55 flex items-center justify-center">
                    <span className="text-lg font-bold text-white">+{hiddenCount}</span>
                  </div>
                </button>
              );
            }
            return (
              <button
                key={att.id}
                type="button"
                aria-label={`Preview ${att.fileName}`}
                onClick={() => openPreview(att)}
                className="group/img relative aspect-square overflow-hidden rounded-lg border border-[var(--border-hairline)] hover:border-primary/50 bg-[var(--bg-elevated)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors"
              >
                <img
                  src={previewUrl}
                  alt={att.fileName}
                  loading="lazy"
                  data-testid="attachment-image"
                  className="h-full w-full object-cover transition-transform duration-200 group-hover/img:scale-[1.03]"
                />
              </button>
            );
          })}
        </div>
      )}

      {videoAttachments.length > 0 && (
        <div className="flex flex-col gap-2">
          {videoAttachments.map((att) => {
            if (att.quarantineStatus === "infected") {
              return (
                <div
                  key={att.id}
                  data-testid="attachment-quarantined"
                  className="flex items-center gap-2 rounded-lg border border-danger/30 bg-[var(--status-danger-soft)] px-3.5 py-2.5 text-xs text-danger max-w-full sm:max-w-sm"
                >
                  <span className="font-medium blur-[2px] select-none truncate">
                    {att.fileName}
                  </span>
                  <span className="font-semibold shrink-0">Quarantined (blocked)</span>
                </div>
              );
            }
            const safeUrl = sanitizeAttachmentUrl(att.url);
            if (!safeUrl) return null;
            return (
              <div
                key={att.id}
                data-testid="attachment-video"
                className="w-[448px] max-w-full space-y-1"
              >
                <video
                  controls
                  preload="metadata"
                  src={safeUrl}
                  aria-label={att.fileName}
                  className="max-h-72 w-full rounded-lg border border-[var(--border-hairline)] bg-black"
                />
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span className="truncate">{att.fileName}</span>
                  <a
                    href={safeUrl}
                    download={att.fileName}
                    onClick={() => rememberDownload(workspaceId, att)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:underline shrink-0 ml-2"
                  >
                    Download
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {audioAttachments.length > 0 && (
        <div className="flex flex-col gap-2">
          {audioAttachments.map((att) => {
            if (att.quarantineStatus === "infected") {
              return (
                <div
                  key={att.id}
                  data-testid="attachment-quarantined"
                  className="flex items-center gap-2 rounded-lg border border-danger/30 bg-[var(--status-danger-soft)] px-3.5 py-2.5 text-xs text-danger max-w-full sm:max-w-sm"
                >
                  <span className="font-medium blur-[2px] select-none truncate">
                    {att.fileName}
                  </span>
                  <span className="font-semibold shrink-0">Quarantined (blocked)</span>
                </div>
              );
            }
            const safeUrl = sanitizeAttachmentUrl(att.url);
            if (!safeUrl) return null;
            return (
              <div
                key={att.id}
                data-testid="attachment-audio"
                className="flex flex-col gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 w-[384px] max-w-full"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-[var(--text-primary)] truncate">
                    {att.fileName}
                  </span>
                  <a
                    href={safeUrl}
                    download={att.fileName}
                    onClick={() => rememberDownload(workspaceId, att)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] text-[var(--text-muted)] hover:underline shrink-0"
                  >
                    Download
                  </a>
                </div>
                <audio
                  controls
                  preload="metadata"
                  src={safeUrl}
                  aria-label={att.fileName}
                  className="w-full h-9"
                />
              </div>
            );
          })}
        </div>
      )}

      {fileAttachments.length > 0 && (
        <div className="flex flex-wrap gap-2.5">
          {fileAttachments.map((att) => {
            if (att.quarantineStatus === "infected") {
              return (
                <div
                  key={att.id}
                  data-testid="attachment-quarantined"
                  className="flex items-center gap-2 h-[58px] w-[260px] rounded-lg border border-danger/30 bg-[var(--status-danger-soft)] px-3.5 text-xs text-danger max-w-full"
                >
                  <span className="font-medium blur-[2px] select-none truncate">
                    {att.fileName}
                  </span>
                  <span className="font-semibold shrink-0">Quarantined (blocked)</span>
                </div>
              );
            }
            const safeUrl = sanitizeAttachmentUrl(att.url);
            const FileIcon = att.mimeType === "application/zip" ? FileArchive : FileText;
            // The server sends every other type as a download, a browser cannot show it
            const opensInTab = isInlineSafeMimeType(att.mimeType);
            return (
              <div
                key={att.id}
                data-testid="attachment-file-card"
                className="relative flex items-center gap-3 h-[58px] w-[260px] rounded-lg border border-[var(--border-hairline)] hover:border-primary/50 bg-[var(--bg-elevated)] px-3.5 text-xs max-w-full transition-colors"
              >
                <div className="p-2 rounded-lg bg-[var(--accent-primary-soft)] border border-primary/25 text-primary shrink-0">
                  <FileIcon className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div
                    title={att.fileName}
                    className="font-medium text-[var(--text-primary)] truncate"
                  >
                    {safeUrl ? (
                      <a
                        href={safeUrl}
                        download={opensInTab ? undefined : att.fileName}
                        onClick={opensInTab ? undefined : () => rememberDownload(workspaceId, att)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-focus-ring"
                      >
                        {att.fileName}
                      </a>
                    ) : (
                      att.fileName
                    )}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {[formatAttachmentSize(att.fileSize), attachmentFormat(att.fileName)]
                      .filter(Boolean)
                      .join(" • ")}
                  </div>
                </div>
                {safeUrl && (
                  <a
                    href={safeUrl}
                    download={att.fileName}
                    onClick={() => rememberDownload(workspaceId, att)}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Download ${att.fileName}`}
                    className="tap-target relative z-[1] inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            );
          })}
        </div>
      )}

      {internalPreview && (
        <ImageLightbox
          {...internalPreview}
          workspaceId={workspaceId}
          onClose={() => setInternalPreview(null)}
        />
      )}
    </div>
  );
}
