import { useState } from "react";
import { Download, FileArchive, FileText, ZoomIn, ZoomOut } from "lucide-react";
import {
  isPlayableAudioMimeType,
  isPlayableVideoMimeType,
  isPreviewImageMimeType,
} from "@empulz/shared";
import { HEALTH_BASE_URL } from "../../lib/env";
import { rememberDownload } from "../../lib/downloads";
import type { AttachmentDto } from "../../lib/message-cache";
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

interface MessageAttachmentsProps {
  attachments: AttachmentDto[];
  workspaceId?: string;
  hasText: boolean;
  onPreviewImage?: (attachment: AttachmentDto) => void;
}

export function MessageAttachments({
  attachments,
  workspaceId,
  hasText,
  onPreviewImage,
}: MessageAttachmentsProps) {
  const [expanded, setExpanded] = useState(false);
  const [internalLightbox, setInternalLightbox] = useState<AttachmentDto | null>(null);
  const [internalZoom, setInternalZoom] = useState(100);

  if (attachments.length === 0) return null;

  const openPreview = (att: AttachmentDto) => {
    if (onPreviewImage) {
      onPreviewImage(att);
      return;
    }
    setInternalZoom(100);
    setInternalLightbox(att);
  };

  const imageAttachments = attachments.filter((att) => isPreviewImageMimeType(att.mimeType));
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
          className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-w-[360px] sm:max-w-[420px]"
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
                className="max-w-full sm:max-w-md space-y-1"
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
                className="flex flex-col gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 max-w-full sm:max-w-sm"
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
            const FileIcon = att.mimeType === "application/zip" ? FileArchive : FileText;
            return (
              <div
                key={att.id}
                data-testid="attachment-file-card"
                className="flex items-center gap-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3.5 py-2.5 text-xs max-w-full sm:max-w-sm"
              >
                <div className="p-2 rounded-lg bg-[var(--accent-primary-soft)] border border-primary/25 text-primary shrink-0">
                  <FileIcon className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-[var(--text-primary)] truncate">
                    {att.fileName}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {formatAttachmentSize(att.fileSize)}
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
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            );
          })}
        </div>
      )}

      {!onPreviewImage && (
        <Dialog
          open={Boolean(internalLightbox)}
          onOpenChange={(open) => {
            if (!open) setInternalLightbox(null);
          }}
        >
          <DialogContent className="max-w-3xl">
            <DialogHeader>
              <DialogTitle className="truncate text-sm">{internalLightbox?.fileName}</DialogTitle>
              <DialogDescription className="text-xs">
                {internalLightbox ? formatAttachmentSize(internalLightbox.fileSize) : ""}
              </DialogDescription>
            </DialogHeader>
            {internalLightbox && sanitizeAttachmentUrl(internalLightbox.url) && (
              <div className="space-y-3">
                <div className="flex items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3 overflow-auto max-h-[65vh]">
                  <img
                    src={sanitizeAttachmentUrl(internalLightbox.url)!}
                    alt={internalLightbox.fileName}
                    style={{
                      transform: `scale(${internalZoom / 100})`,
                      transition: "transform 150ms ease",
                    }}
                    className="max-h-[60vh] max-w-full object-contain rounded"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setInternalZoom((z) => Math.max(50, z - 25))}
                      aria-label="Zoom out"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </Button>
                    <span className="text-xs tabular-nums text-[var(--text-muted)] w-12 text-center">
                      {internalZoom}%
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setInternalZoom((z) => Math.min(250, z + 25))}
                      aria-label="Zoom in"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  <a
                    href={sanitizeAttachmentUrl(internalLightbox.url)!}
                    download={internalLightbox.fileName}
                    onClick={() => rememberDownload(workspaceId, internalLightbox)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download
                  </a>
                </div>
              </div>
            )}
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
