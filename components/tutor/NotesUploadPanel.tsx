"use client";

import { extractPages } from "@/features/vault/extract";
import { splitNotes } from "@/lib/splitNotes";
import { shrinkPhoto } from "@/lib/materials";
import { AI_IMAGE_TYPES, UNREADABLE_IMAGE } from "@/lib/model";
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

/** A material saved in the class library, as shown in the panel. */
export interface SavedMaterialItem {
  id: string;
  name: string;
  kind: "file" | "note";
  sizeBytes: number;
  /** True when it is attached to the test or quiz being studied. */
  forThisItem: boolean;
}

export interface UploadToSave {
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataBase64?: string;
  text?: string;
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
  /** The class library. Leave undefined to hide the saved-materials features. */
  savedMaterials?: SavedMaterialItem[];
  /** Brings a saved material into this session. Resolves to an error message, or null on success. */
  onUseSavedMaterial?: (id: string) => Promise<string | null>;
  /** Saves an upload to the class library. Resolves to an error message, or null on success. */
  onSaveUpload?: (item: UploadToSave) => Promise<string | null>;
  /** Saves the current notes to the class library. Resolves to an error message, or null on success. */
  onSaveNotesText?: (text: string) => Promise<string | null>;
  /** Name of the class uploads are saved to, or null when no class is chosen yet. */
  saveTargetLabel?: string | null;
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

function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round((bytes / (1024 * 1024)) * 10) / 10} MB`;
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
  savedMaterials,
  onUseSavedMaterial,
  onSaveUpload,
  onSaveNotesText,
  saveTargetLabel = null,
}: NotesUploadPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [savingNotes, setSavingNotes] = useState(false);
  const [savingToClass, setSavingToClass] = useState(false);
  const [usingId, setUsingId] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const libraryEnabled = savedMaterials !== undefined;

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const fileList = input.files;
    if (!fileList || fileList.length === 0) return;
    setUploadError(null);
    setInfo(null);

    const added: UploadedSlideAttachment[] = [];
    const toSave: UploadToSave[] = [];
    const longNotes: string[] = [];
    let runningCount = attachments.length;
    let runningBytes = attachments.reduce(
      (sum, att) => sum + Math.floor(att.dataBase64.length * 0.75),
      0
    );

    for (const picked of Array.from(fileList)) {
      // Phone photos are usually over the limit, so they are made smaller first.
      const file = await shrinkPhoto(picked).catch(() => picked);
      // A large PDF can't be sent whole, so its text is saved to the class as notes.
      const isPdf = file.type === "application/pdf";
      if (file.type.startsWith("image/") && !AI_IMAGE_TYPES.includes(file.type)) {
        setUploadError(`${file.name}: ${UNREADABLE_IMAGE}`);
        continue;
      }
      if (file.size > MAX_ATTACHMENT_BYTES && isPdf && onSaveUpload && saveTargetLabel) {
        setInfo(`Reading ${file.name}...`);
        try {
          const { parts, cut } = splitNotes((await extractPages(file)).join("\n"));
          parts.forEach((text, i) =>
            toSave.push({
              name: `${file.name.slice(0, 90)} (part ${i + 1} of ${parts.length})`,
              mimeType: "text/plain",
              sizeBytes: text.length,
              text,
            })
          );
          longNotes.push(
            `${file.name}: saved as text only, without diagrams.${cut ? " The end didn't fit." : ""} Tap Use on a saved part to add it here.`
          );
        } catch (err) {
          setUploadError(`${file.name}: ${err instanceof Error ? err.message : "couldn't be read."}`);
        }
        setInfo(null);
        continue;
      }
      if (file.size > MAX_ATTACHMENT_BYTES) {
        setUploadError(`${file.name} is over 2.5 MB. Try a smaller file or fewer pages.`);
        continue;
      }

      if (file.type.startsWith("text/") || /\.(txt|md)$/i.test(file.name)) {
        const text = await file.text();
        const prefix = notesText.trim() ? `${notesText.trim()}\n\n` : "";
        onNotesChange(`${prefix}--- ${file.name} ---\n${text.slice(0, 8000)}`);
        toSave.push({
          name: file.name,
          mimeType: "text/plain",
          sizeBytes: file.size,
          text: text.slice(0, 20_000),
        });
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
        const mimeType = file.type || "application/octet-stream";
        added.push({
          id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          mimeType,
          dataBase64,
          previewUrl: isImage ? `data:${mimeType};base64,${dataBase64}` : undefined,
        });
        toSave.push({ name: file.name, mimeType, sizeBytes: file.size, dataBase64 });
        runningCount += 1;
        runningBytes += file.size;
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : `Failed to process ${file.name}`);
      }
    }

    if (added.length > 0) {
      onAddAttachments(added);
    }
    input.value = "";

    // Everything uploaded is also saved to the class library, so it can be reused later.
    if (onSaveUpload && saveTargetLabel && toSave.length > 0) {
      let savedCount = 0;
      for (const item of toSave) {
        const problem = await onSaveUpload(item);
        if (problem) {
          setUploadError(problem);
        } else {
          savedCount += 1;
        }
      }
      if (savedCount > 0) {
        setInfo(
          [`Saved ${savedCount} ${savedCount === 1 ? "item" : "items"} to ${saveTargetLabel}.`, ...longNotes].join(" ")
        );
      }
    }
  };

  const handleUseSaved = async (item: SavedMaterialItem) => {
    if (!onUseSavedMaterial) return;
    setUploadError(null);
    setInfo(null);

    if (item.kind === "file") {
      const usedBytes = attachments.reduce(
        (sum, att) => sum + Math.floor(att.dataBase64.length * 0.75),
        0
      );
      if (attachments.length >= MAX_ATTACHMENTS) {
        setUploadError(`You can attach up to ${MAX_ATTACHMENTS} files per message.`);
        return;
      }
      if (usedBytes + item.sizeBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
        setUploadError(
          "That would be too much to send together. Remove a file first, or send them in separate messages."
        );
        return;
      }
    }

    setUsingId(item.id);
    try {
      const problem = await onUseSavedMaterial(item.id);
      if (problem) {
        setUploadError(problem);
      } else {
        setInfo(`Added ${item.name}.`);
      }
    } finally {
      setUsingId(null);
    }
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

  const handleSaveNotesToClass = async () => {
    if (!onSaveNotesText) return;
    setSavingToClass(true);
    setUploadError(null);
    setInfo(null);
    try {
      const problem = await onSaveNotesText(notesText);
      if (problem) {
        setUploadError(problem);
      } else {
        setInfo(`Saved your notes to ${saveTargetLabel ?? "the class"}.`);
      }
    } finally {
      setSavingToClass(false);
    }
  };

  const isAlreadyIn = (item: SavedMaterialItem): boolean =>
    item.kind === "file"
      ? attachments.some((a) => a.name === item.name)
      : notesText.includes(`--- ${item.name} ---`);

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
        {libraryEnabled && saveTargetLabel
          ? ` Everything you add is saved to ${saveTargetLabel} so you can reuse it.`
          : ""}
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

      {libraryEnabled && !saveTargetLabel ? (
        <p className="text-xs text-zinc-500">
          Pick a class above to save what you add for next time.
        </p>
      ) : null}

      {uploadError ? (
        <p
          role="alert"
          className="rounded-lg border border-red-900/50 bg-red-950/30 px-2.5 py-1.5 text-xs text-red-300"
        >
          {uploadError}
        </p>
      ) : null}
      {info ? <p className="text-xs text-zinc-400">{info}</p> : null}

      {/* Saved class library */}
      {libraryEnabled && saveTargetLabel ? (
        <div className="space-y-2">
          <p className="text-xs text-zinc-500">
            Saved for {saveTargetLabel} ({savedMaterials.length})
          </p>
          {savedMaterials.length === 0 ? (
            <p className="rounded-lg border border-dashed border-[#27272A] px-3 py-2.5 text-xs text-zinc-500">
              Nothing saved yet. Whatever you add here is saved automatically.
            </p>
          ) : (
            <ul className="max-h-48 space-y-1.5 overflow-y-auto overscroll-contain pr-0.5">
              {savedMaterials.map((item) => {
                const already = isAlreadyIn(item);
                return (
                  <li
                    key={item.id}
                    className="flex items-center gap-2 rounded-lg border border-[#27272A] bg-[#09090B] px-2.5 py-2"
                  >
                    <FileText className="h-4 w-4 shrink-0 text-zinc-500" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-zinc-200">{item.name}</p>
                      <p className="truncate text-[11px] text-zinc-500">
                        {item.kind === "note" ? "Note" : "File"}, {sizeLabel(item.sizeBytes)}
                        {item.forThisItem ? ", for this one" : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={already || usingId === item.id}
                      onClick={() => void handleUseSaved(item)}
                      className="shrink-0 rounded-md border border-[#27272A] px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:bg-[#18181B] hover:text-white disabled:cursor-default disabled:opacity-50"
                      aria-label={`${already ? "Added" : "Use"} ${item.name}`}
                    >
                      {usingId === item.id ? "Adding..." : already ? "Added" : "Use"}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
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
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="tutor-notes-input" className="text-xs text-zinc-500">
            Your notes
          </label>
          <div className="flex items-center gap-3">
            {onSaveNotesText && saveTargetLabel && notesText.trim() ? (
              <button
                type="button"
                disabled={savingToClass}
                onClick={() => void handleSaveNotesToClass()}
                className="text-xs font-medium text-zinc-300 transition hover:text-white disabled:opacity-50"
              >
                {savingToClass ? "Saving..." : "Save to class"}
              </button>
            ) : null}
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
