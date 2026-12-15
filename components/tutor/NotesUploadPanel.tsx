"use client";

import { useRef, useState } from "react";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FileText,
  ImagePlus,
  Loader2,
  Save,
  Trash2,
} from "lucide-react";

export interface UploadedSlideAttachment {
  id: string;
  name: string;
  mimeType: string;
  dataBase64: string;
  previewUrl?: string;
}

interface NotesUploadPanelProps {
  notesText: string;
  onNotesChange: (next: string) => void;
  onSaveNotes?: () => Promise<void>;
  attachments: UploadedSlideAttachment[];
  onAddAttachments: (files: UploadedSlideAttachment[]) => void;
  onRemoveAttachment: (id: string) => void;
  canSaveToCloud: boolean;
  className?: string;
}

// These match the limits in /api/chat (4 files, ~3.5 MB of encoded data per message).
// Base64 adds about a third to a file's size, so 2.5 MB of files stays under that cap.
const MAX_ATTACHMENT_BYTES = 2.5 * 1024 * 1024; // per file
const MAX_TOTAL_ATTACHMENT_BYTES = 2.5 * 1024 * 1024; // all attached files together
const MAX_ATTACHMENTS = 4;

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export function NotesUploadPanel({
  notesText,
  onNotesChange,
  onSaveNotes,
  attachments,
  onAddAttachments,
  onRemoveAttachment,
  canSaveToCloud,
  className = "",
}: NotesUploadPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [savingNotes, setSavingNotes] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setUploadError(null);

    const added: UploadedSlideAttachment[] = [];
    let runningCount = attachments.length;
    let runningBytes = attachments.reduce(
      (sum, att) => sum + Math.floor(att.dataBase64.length * 0.75),
      0
    );

    for (const file of Array.from(fileList)) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        setUploadError(`${file.name} is over 2.5 MB. Try a smaller file or fewer pages.`);
        continue;
      }

      if (file.type.startsWith("text/") || /\.(txt|md)$/i.test(file.name)) {
        const text = await file.text();
        const prefix = notesText.trim() ? `${notesText.trim()}\n\n` : "";
        onNotesChange(`${prefix}--- ${file.name} ---\n${text.slice(0, 8000)}`);
        continue;
      }

      if (runningCount >= MAX_ATTACHMENTS) {
        setUploadError(`You can attach up to ${MAX_ATTACHMENTS} files per message.`);
        break;
      }
      if (runningBytes + file.size > MAX_TOTAL_ATTACHMENT_BYTES) {
        setUploadError(
          "Those files are too big to send together. Attach fewer, or send them in separate messages."
        );
        continue;
      }

      try {
        const dataBase64 = await readFileAsBase64(file);
        const isImage = file.type.startsWith("image/");
        added.push({
          id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          mimeType: file.type || "application/octet-stream",
          dataBase64,
          previewUrl: isImage ? `data:${file.type};base64,${dataBase64}` : undefined,
        });
        runningCount += 1;
        runningBytes += file.size;
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : `Failed to process ${file.name}`);
      }
    }

    if (added.length > 0) {
      onAddAttachments(added);
    }
    e.target.value = "";
  };

  const handleSaveNotes = async () => {
    if (!onSaveNotes) return;
    setSavingNotes(true);
    try {
      await onSaveNotes();
    } finally {
      setSavingNotes(false);
    }
  };

  if (collapsed) {
    return (
      <div
        className={`hidden flex-col items-center rounded-xl border border-[#27272A] bg-[#111114] p-2.5 lg:col-span-1 lg:flex ${className}`}
      >
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#27272A] text-zinc-300 hover:bg-[#18181B] hover:text-white"
          title="Expand slides and notes"
          aria-label="Expand slides and notes"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
        <span className="mt-3 text-xs text-zinc-500 [writing-mode:vertical-rl]">
          Slides &amp; notes
        </span>
      </div>
    );
  }

  return (
    <aside
      className={`flex flex-col gap-3 rounded-xl border border-[#27272A] bg-[#111114] p-4 lg:col-span-3 ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-zinc-400" />
          <h2 className="text-sm font-semibold text-white">Slides &amp; notes</h2>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed(true)}
          className="hidden rounded-md border border-[#27272A] p-1 text-zinc-400 hover:bg-[#18181B] hover:text-white lg:inline-flex"
          title="Collapse panel"
          aria-label="Collapse panel"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
      </div>

      <p className="text-xs leading-relaxed text-zinc-400">
        Add slide photos, PDFs, or your notes. The tutor builds its questions from your own
        material.
      </p>

      {/* File Upload Trigger */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,.pdf,.txt,.md"
        multiple
        onChange={(e) => void handleFilePick(e)}
        className="hidden"
      />
      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-[#27272A] px-3 py-2.5 text-xs font-medium text-zinc-200 transition hover:bg-[#18181B] hover:text-white"
      >
        <ImagePlus className="h-4 w-4 text-zinc-400" />
        Add slides, PDF, or notes
      </button>

      {uploadError ? (
        <p
          role="alert"
          className="rounded-lg border border-red-900/50 bg-red-950/30 px-2.5 py-1.5 text-xs text-red-300"
        >
          {uploadError}
        </p>
      ) : null}

      {/* Uploaded Slides / Attachments */}
      {attachments.length > 0 ? (
        <div className="space-y-2">
          <p className="text-xs text-zinc-500">
            Sending with your next message ({attachments.length})
          </p>
          <div className="space-y-2">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="flex items-center gap-2.5 rounded-lg border border-[#27272A] bg-[#09090B] p-2"
              >
                {att.previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={att.previewUrl}
                    alt={att.name}
                    className="h-10 w-10 shrink-0 rounded-md border border-[#27272A] object-cover"
                  />
                ) : (
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-[#27272A] bg-[#18181B] text-zinc-400">
                    <FileText className="h-4 w-4" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-zinc-200">{att.name}</p>
                  <p className="truncate text-[11px] text-zinc-500">{att.mimeType}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveAttachment(att.id)}
                  className="rounded-md p-1.5 text-zinc-500 hover:bg-[#18181B] hover:text-white"
                  title="Remove file"
                  aria-label={`Remove ${att.name}`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Study Notes Textarea */}
      <div className="flex flex-1 flex-col gap-2">
        <div className="flex items-center justify-between">
          <label htmlFor="tutor-notes-input" className="text-xs text-zinc-500">
            Your notes
          </label>
          {canSaveToCloud && onSaveNotes ? (
            <button
              type="button"
              disabled={savingNotes}
              onClick={() => void handleSaveNotes()}
              className="inline-flex items-center gap-1 text-xs font-medium text-zinc-300 transition hover:text-white disabled:opacity-50"
            >
              {savingNotes ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Save className="h-3 w-3" />
              )}
              Save
            </button>
          ) : null}
        </div>
        <textarea
          id="tutor-notes-input"
          rows={7}
          value={notesText}
          onChange={(e) => onNotesChange(e.target.value)}
          placeholder="Paste formulas, an outline, a rubric, or slide text..."
          className="w-full flex-1 resize-y rounded-lg border border-[#27272A] bg-[#09090B] p-3 text-base leading-relaxed text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-zinc-500 sm:text-xs"
        />
      </div>
    </aside>
  );
}
