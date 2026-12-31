"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { FileText, Loader2, Trash2 } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { AuthStatusBanner } from "@/components/AuthStatusBanner";
import { friendlyError } from "@/lib/friendlyError";
import {
  attachMaterialToItem,
  deleteMaterial,
  detachMaterialFromItem,
  fetchMaterials,
  formatBytes,
  MATERIAL_MAX_FILE_BYTES,
  MATERIAL_TOTAL_LIMIT_BYTES,
  MaterialError,
  saveFileMaterial,
  shrinkPhoto,
  saveNoteMaterial,
  usedBytes,
  type MaterialRecord,
} from "@/lib/materials";
import { AI_IMAGE_TYPES, UNREADABLE_IMAGE } from "@/lib/model";
import { fetchCoursesLite, fetchDeadlinesLite, type DeadlineLite } from "@/lib/tutorContext";

const TYPE_LABEL: Record<string, string> = {
  QUIZ: "Quiz",
  EXAM: "Exam",
  FINAL: "Midterm or final",
  PROJECT: "Project",
  ASSIGNMENT: "Assignment",
};

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Couldn't read ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

function MaterialsInner() {
  const { user } = useAuth();
  const searchParams = useSearchParams();
  const courseParam = searchParams.get("course");
  const deadlineParam = searchParams.get("deadline");

  const [courses, setCourses] = useState<Array<{ id: string; name: string }>>([]);
  const [deadlines, setDeadlines] = useState<DeadlineLite[]>([]);
  const [baseLoadedUid, setBaseLoadedUid] = useState<string | null>(null);
  const [courseId, setCourseId] = useState<string>("");
  const [viewDeadlineId, setViewDeadlineId] = useState<string>(deadlineParam ?? "");
  const [materialsByCourse, setMaterialsByCourse] = useState<Record<string, MaterialRecord[]>>({});
  const [allUsedBytes, setAllUsedBytes] = useState(0);

  const [targetDeadlineId, setTargetDeadlineId] = useState<string>(deadlineParam ?? "");
  const [noteTitle, setNoteTitle] = useState("");
  const [noteText, setNoteText] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Classes and deadlines
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    Promise.all([fetchCoursesLite(user.uid), fetchDeadlinesLite(user.uid)])
      .then(([courseList, deadlineList]) => {
        if (cancelled) return;
        setCourses(courseList);
        setDeadlines(deadlineList);
        const fromDeadline = deadlineList.find((d) => d.id === deadlineParam)?.course_id;
        const wanted = courseParam ?? fromDeadline ?? "";
        setCourseId(courseList.some((c) => c.id === wanted) ? wanted : courseList[0]?.id ?? "");
        setBaseLoadedUid(user.uid);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(friendlyError(err, "Couldn't load your classes. Please try again."));
        setBaseLoadedUid(user.uid);
      });
    return () => {
      cancelled = true;
    };
  }, [user, courseParam, deadlineParam]);

  // Saved materials for the chosen class, and total storage used across all classes
  useEffect(() => {
    if (!user || !courseId) return;
    let cancelled = false;
    Promise.all([fetchMaterials(user.uid, courseId), fetchMaterials(user.uid)])
      .then(([forClass, everything]) => {
        if (cancelled) return;
        setMaterialsByCourse((prev) => ({ ...prev, [courseId]: forClass }));
        setAllUsedBytes(usedBytes(everything));
      })
      .catch((err) => {
        if (cancelled) return;
        setError(friendlyError(err, "Couldn't load your materials. Please try again."));
      });
    return () => {
      cancelled = true;
    };
  }, [user, courseId]);

  const loadingBase = Boolean(user) && baseLoadedUid !== user?.uid;
  const materials = useMemo(() => materialsByCourse[courseId] ?? [], [materialsByCourse, courseId]);
  const loadingMaterials = Boolean(courseId) && materialsByCourse[courseId] === undefined;
  const classDeadlines = useMemo(
    () => deadlines.filter((d) => d.course_id === courseId),
    [deadlines, courseId]
  );
  const deadlineTitle = (id: string) => classDeadlines.find((d) => d.id === id)?.title ?? null;

  const selectedItem = classDeadlines.find((d) => d.id === viewDeadlineId) ?? null;
  const shownMaterials = selectedItem
    ? materials.filter((m) => m.deadline_ids.includes(selectedItem.id))
    : materials;
  const otherMaterials = selectedItem
    ? materials.filter((m) => !m.deadline_ids.includes(selectedItem.id))
    : [];

  const setMaterials = (updater: (prev: MaterialRecord[]) => MaterialRecord[]) =>
    setMaterialsByCourse((prev) => ({ ...prev, [courseId]: updater(prev[courseId] ?? []) }));

  const problemText = (err: unknown, fallback: string) =>
    err instanceof MaterialError ? err.message : friendlyError(err, fallback);

  const handleFiles = async (fileList: FileList | null) => {
    if (!user || !courseId || !fileList || fileList.length === 0) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    const target = targetDeadlineId || null;
    let saved = 0;
    for (const original of Array.from(fileList)) {
      let file = original;
      try {
        file = await shrinkPhoto(original);
        if (file.size > MATERIAL_MAX_FILE_BYTES) {
          throw new MaterialError(`${file.name} is over 2.5 MB. Try fewer pages or a smaller file.`);
        }
        const isText = file.type.startsWith("text/") || /\.(txt|md)$/i.test(file.name);
        const isFile = file.type.startsWith("image/") || file.type === "application/pdf";
        if (file.type.startsWith("image/") && !AI_IMAGE_TYPES.includes(file.type)) {
          throw new MaterialError(`${file.name}: ${UNREADABLE_IMAGE}`);
        }
        if (!isText && !isFile) {
          throw new MaterialError(`${file.name}: add photos, PDFs, or text files.`);
        }
        const record = isText
          ? await saveNoteMaterial({
              uid: user.uid,
              courseId,
              deadlineId: target,
              name: file.name,
              text: (await file.text()).slice(0, 20_000),
            })
          : await saveFileMaterial({
              uid: user.uid,
              courseId,
              deadlineId: target,
              name: file.name,
              mimeType: file.type,
              sizeBytes: file.size,
              dataBase64: await readAsBase64(file),
            });
        setMaterials((prev) => [record, ...prev]);
        setAllUsedBytes((prev) => prev + record.size_bytes);
        saved += 1;
      } catch (err) {
        setError(problemText(err, `Couldn't save ${file.name}. Please try again.`));
      }
    }
    if (saved > 0) setMessage(`Saved ${saved} ${saved === 1 ? "item" : "items"}.`);
    if (fileInputRef.current) fileInputRef.current.value = "";
    setBusy(false);
  };

  const handleSaveNote = async () => {
    if (!user || !courseId) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const record = await saveNoteMaterial({
        uid: user.uid,
        courseId,
        deadlineId: targetDeadlineId || null,
        name: noteTitle,
        text: noteText,
      });
      setMaterials((prev) => [record, ...prev]);
      setAllUsedBytes((prev) => prev + record.size_bytes);
      setNoteTitle("");
      setNoteText("");
      setMessage("Saved your note.");
    } catch (err) {
      setError(problemText(err, "Couldn't save that note. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  const handleAttach = async (material: MaterialRecord, deadlineId: string) => {
    if (!user || !deadlineId) return;
    setError(null);
    setMessage(null);
    try {
      await attachMaterialToItem(user.uid, material.id, deadlineId);
      setMaterials((prev) =>
        prev.map((m) =>
          m.id === material.id && !m.deadline_ids.includes(deadlineId)
            ? { ...m, deadline_ids: [...m.deadline_ids, deadlineId] }
            : m
        )
      );
    } catch (err) {
      setError(problemText(err, "Couldn't attach that. Please try again."));
    }
  };

  const handleDetach = async (material: MaterialRecord, deadlineId: string) => {
    if (!user) return;
    setError(null);
    setMessage(null);
    try {
      await detachMaterialFromItem(user.uid, material.id, deadlineId);
      setMaterials((prev) =>
        prev.map((m) =>
          m.id === material.id
            ? { ...m, deadline_ids: m.deadline_ids.filter((id) => id !== deadlineId) }
            : m
        )
      );
    } catch (err) {
      setError(problemText(err, "Couldn't remove that. Please try again."));
    }
  };

  const handleDelete = async (material: MaterialRecord) => {
    if (!user) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await deleteMaterial(user.uid, material);
      setMaterials((prev) => prev.filter((m) => m.id !== material.id));
      setAllUsedBytes((prev) => Math.max(0, prev - material.size_bytes));
      setConfirmDeleteId(null);
      setMessage(`Deleted ${material.name}.`);
    } catch (err) {
      setError(problemText(err, "Couldn't delete that. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  const fieldClass =
    "w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-xs text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-zinc-500";
  const sectionClass = "rounded-xl border border-[#27272A] bg-[#111114] p-5";

  const renderRow = (material: MaterialRecord) => {
    const attachedTitles = material.deadline_ids
      .map((id) => ({ id, title: deadlineTitle(id) }))
      .filter((x): x is { id: string; title: string } => x.title !== null);
    const attachable = classDeadlines.filter((d) => !material.deadline_ids.includes(d.id));
    const attachedToSelected = selectedItem ? material.deadline_ids.includes(selectedItem.id) : false;

    return (
      <li key={material.id} className="rounded-lg border border-[#27272A] bg-[#09090B] p-3.5">
        <div className="flex items-start gap-3">
          <FileText className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-zinc-100">{material.name}</p>
            <p className="mt-0.5 text-xs text-zinc-500">
              {material.kind === "note" ? "Note" : material.mime_type === "application/pdf" ? "PDF" : "Photo"}
              , {formatBytes(material.size_bytes)}
              {material.created_at
                ? `, added ${new Date(material.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`
                : ""}
            </p>
            {material.kind === "note" ? (
              <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-zinc-400">
                {material.text}
              </p>
            ) : null}
            {attachedTitles.length > 0 ? (
              <p className="mt-1.5 text-xs text-zinc-400">
                For: {attachedTitles.map((x) => x.title).join(", ")}
              </p>
            ) : (
              <p className="mt-1.5 text-xs text-zinc-500">In the class library only</p>
            )}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {selectedItem ? (
            attachedToSelected ? (
              <button
                type="button"
                onClick={() => void handleDetach(material, selectedItem.id)}
                className="rounded-md border border-[#27272A] px-2.5 py-1 text-xs text-zinc-300 transition hover:bg-[#18181B] hover:text-white"
              >
                Remove from {selectedItem.title}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleAttach(material, selectedItem.id)}
                className="rounded-md border border-[#27272A] px-2.5 py-1 text-xs text-zinc-300 transition hover:bg-[#18181B] hover:text-white"
              >
                Attach to {selectedItem.title}
              </button>
            )
          ) : attachable.length > 0 ? (
            <select
              aria-label={`Attach ${material.name} to`}
              value=""
              onChange={(e) => void handleAttach(material, e.target.value)}
              className="rounded-md border border-[#27272A] bg-[#09090B] px-2 py-1 text-xs text-zinc-300 outline-none focus:border-zinc-500"
            >
              <option value="">Attach to...</option>
              {attachable.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.title}
                </option>
              ))}
            </select>
          ) : null}

          {confirmDeleteId === material.id ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDelete(material)}
                className="rounded-md bg-red-900/70 px-2.5 py-1 text-xs font-medium text-red-100 transition hover:bg-red-900 disabled:opacity-50"
              >
                Yes, delete it
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="text-xs text-zinc-400 transition hover:text-white"
              >
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDeleteId(material.id)}
              className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-zinc-500 transition hover:text-red-300"
              aria-label={`Delete ${material.name}`}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-[#27272A] pb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">Materials</h1>
        <p className="mt-1 max-w-2xl text-sm text-zinc-400">
          Save slides, PDFs, photos, and notes for each class. Attach them to a test or quiz, and
          reuse them for other tests in the same class. In the tutor, tap Use to bring any of them
          into a session.
        </p>
      </div>

      <AuthStatusBanner />

      {message ? (
        <div className="rounded-xl border border-[#27272A] bg-[#111114] px-4 py-3 text-xs text-zinc-200">
          {message}
        </div>
      ) : null}
      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-red-900/50 bg-red-950/30 px-4 py-3 text-xs text-red-300"
        >
          {error}
        </div>
      ) : null}

      {!user ? null : loadingBase ? (
        <div className="flex items-center justify-center rounded-xl border border-[#27272A] bg-[#111114] p-10 text-xs text-zinc-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          Loading...
        </div>
      ) : courses.length === 0 ? (
        <section className={sectionClass}>
          <p className="text-sm font-medium text-zinc-200">No classes yet</p>
          <p className="mt-1 text-xs text-zinc-400">
            Materials are saved per class. Sync or add a deadline first, and your classes will show
            up here.
          </p>
        </section>
      ) : (
        <>
          <section className={sectionClass}>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="material-class" className="mb-1 block text-xs text-zinc-400">
                  Class
                </label>
                <select
                  id="material-class"
                  value={courseId}
                  onChange={(e) => {
                    setCourseId(e.target.value);
                    setViewDeadlineId("");
                    setTargetDeadlineId("");
                    setConfirmDeleteId(null);
                  }}
                  className={fieldClass}
                >
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="material-view" className="mb-1 block text-xs text-zinc-400">
                  Show
                </label>
                <select
                  id="material-view"
                  value={viewDeadlineId}
                  onChange={(e) => setViewDeadlineId(e.target.value)}
                  className={fieldClass}
                >
                  <option value="">Everything for this class</option>
                  {classDeadlines.map((d) => (
                    <option key={d.id} value={d.id}>
                      Only {d.title} ({TYPE_LABEL[d.type] ?? d.type})
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <p className="mt-3 text-xs tabular-nums text-zinc-500">
              {formatBytes(allUsedBytes)} of {formatBytes(MATERIAL_TOTAL_LIMIT_BYTES)} used across
              all your classes.
            </p>
          </section>

          <section className={sectionClass}>
            <h2 className="text-sm font-semibold text-white">Add material</h2>
            <div className="mt-3">
              <label htmlFor="material-target" className="mb-1 block text-xs text-zinc-400">
                Save it for
              </label>
              <select
                id="material-target"
                value={targetDeadlineId}
                onChange={(e) => setTargetDeadlineId(e.target.value)}
                className={fieldClass}
              >
                <option value="">The whole class (attach it to tests later)</option>
                {classDeadlines.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title} ({TYPE_LABEL[d.type] ?? d.type})
                  </option>
                ))}
              </select>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,.pdf,.txt,.md"
              multiple
              onChange={(e) => void handleFiles(e.target.files)}
              className="hidden"
              aria-label="Choose files"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="mt-3 w-full rounded-lg border border-dashed border-[#27272A] px-3 py-3 text-xs font-medium text-zinc-200 transition hover:bg-[#18181B] hover:text-white disabled:opacity-50"
            >
              {busy ? "Saving..." : "Add photos, PDFs, or text files (up to 2.5 MB each)"}
            </button>

            <div className="mt-4 border-t border-[#27272A] pt-4">
              <p className="text-xs font-medium text-zinc-300">Or write a note</p>
              <label htmlFor="note-title" className="sr-only">
                Note title
              </label>
              <input
                id="note-title"
                type="text"
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="Title, e.g. Chapter 3 formulas"
                className={`${fieldClass} mt-2`}
              />
              <label htmlFor="note-text" className="sr-only">
                Note text
              </label>
              <textarea
                id="note-text"
                rows={4}
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder="Paste or type your notes..."
                className={`${fieldClass} mt-2 resize-y text-base sm:text-xs`}
              />
              <button
                type="button"
                disabled={busy || !noteText.trim()}
                onClick={() => void handleSaveNote()}
                className="mt-2 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:opacity-50"
              >
                Save note
              </button>
            </div>
          </section>

          <section className={sectionClass}>
            <h2 className="text-sm font-semibold text-white">
              {selectedItem ? `For ${selectedItem.title}` : "Class library"}{" "}
              <span className="font-normal text-zinc-500">({shownMaterials.length})</span>
            </h2>
            {loadingMaterials ? (
              <p className="mt-3 text-xs text-zinc-500">Loading...</p>
            ) : shownMaterials.length === 0 ? (
              <p className="mt-3 rounded-lg border border-dashed border-[#27272A] p-4 text-center text-xs text-zinc-500">
                {selectedItem
                  ? "Nothing attached yet. Add something above, or attach one from the class below."
                  : "Nothing saved for this class yet. Add slides, PDFs, photos, or notes above."}
              </p>
            ) : (
              <ul className="mt-3 space-y-2.5">{shownMaterials.map(renderRow)}</ul>
            )}

            {selectedItem && otherMaterials.length > 0 ? (
              <div className="mt-6">
                <h3 className="text-xs font-medium text-zinc-300">
                  Also saved for this class ({otherMaterials.length})
                </h3>
                <ul className="mt-2.5 space-y-2.5">{otherMaterials.map(renderRow)}</ul>
              </div>
            ) : null}
          </section>
        </>
      )}
    </div>
  );
}

export default function MaterialsPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <div className="h-24 animate-pulse rounded-xl border border-[#27272A] bg-[#111114]" />
          <div className="h-64 animate-pulse rounded-xl border border-[#27272A] bg-[#111114]" />
        </div>
      }
    >
      <MaterialsInner />
    </Suspense>
  );
}
