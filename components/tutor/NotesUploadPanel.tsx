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

const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024; // 4 MB limit per slide/file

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

    for (const file of Array.from(fileList)) {
      if (file.size > MAX_ATTACHMENT_BYTES) {
        setUploadError(`${file.name} exceeds 4 MB per-file limit.`);
        continue;
      }

      if (file.type.startsWith("text/") || /\.(txt|md)$/i.test(file.name)) {
        const text = await file.text();
        const prefix = notesText.trim() ? `${notesText.trim()}\n\n` : "";
        onNotesChange(`${prefix}--- ${file.name} ---\n${text.slice(0, 8000)}`);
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
      <div className={`hidden flex-col items-center rounded-2xl border border-white/[0.08] bg-[#0d121c]/90 p-2.5 lg:col-span-1 lg:flex ${className}`}>
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-zinc-300 hover:text-white"
          title="Expand Slides & Notes Panel"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
        <span className="mt-3 text-[10px] font-mono uppercase tracking-widest text-zinc-500 [writing-mode:vertical-rl]">
          Slides &amp; Notes
        </span>
      </div>
    );
  }

  return (
    <aside className={`flex flex-col gap-3 rounded-2xl border border-white/[0.08] bg-[#0d121c]/90 p-4 lg:col-span-3 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-cyan-300" />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
            Slides &amp; Study Notes
          </h2>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed(true)}
          className="hidden rounded-lg border border-white/[0.08] bg-white/[0.03] p-1 text-zinc-400 hover:text-white lg:inline-flex"
          title="Collapse Panel"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
      </div>

      <p className="text-[11px] leading-relaxed text-zinc-400">
        Upload class slide images, PDFs, or paste lecture notes. Gemini grounds every question in your material.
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
        className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-cyan-500/35 bg-cyan-500/[0.05] px-3 py-2.5 text-xs font-medium text-cyan-200 transition hover:bg-cyan-500/10"
      >
        <ImagePlus className="h-4 w-4" />
        Upload Slide Image / PDF / Notes
      </button>

      {uploadError ? (
        <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200">
          {uploadError}
        </p>
      ) : null}

      {/* Uploaded Slides / Attachments */}
      {attachments.length > 0 ? (
        <div className="space-y-2">
          <p className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
            Attached to Next Turn ({attachments.length})
          </p>
          <div className="space-y-2">
            {attachments.map((att) => (
              <div
                key={att.id}
                className="flex items-center gap-2.5 rounded-xl border border-white/[0.08] bg-[#07090e] p-2"
              >
                {att.previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={att.previewUrl}
                    alt={att.name}
                    className="h-10 w-10 shrink-0 rounded-lg border border-white/10 object-cover"
                  />
                ) : (
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-cyan-300">
                    <FileText className="h-4 w-4" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-zinc-200">{att.name}</p>
                  <p className="truncate font-mono text-[10px] text-zinc-500">
                    {att.mimeType}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveAttachment(att.id)}
                  className="rounded-md p-1 text-zinc-500 hover:bg-white/[0.06] hover:text-rose-300"
                  title="Remove attachment"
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
          <label
            htmlFor="tutor-notes-input"
            className="font-mono text-[10px] uppercase tracking-wider text-zinc-500"
          >
            Study Notes Context
          </label>
          {canSaveToCloud && onSaveNotes ? (
            <button
              type="button"
              disabled={savingNotes}
              onClick={() => void handleSaveNotes()}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-300 hover:text-cyan-200 disabled:opacity-50"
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
          placeholder="Paste key formulas, lecture outline, rubric constraints, or slide text here..."
          className="w-full flex-1 resize-y rounded-xl border border-white/[0.08] bg-[#07090e] p-3 text-base leading-relaxed text-zinc-100 placeholder:text-zinc-600 outline-none focus:border-cyan-500/40 sm:text-xs"
        />
      </div>
    </aside>
  );
}
