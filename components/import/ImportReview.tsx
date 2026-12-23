"use client";

import { useState } from "react";
import { classifyTitle } from "@/lib/classify";
import type { ImportCandidate } from "@/lib/importPlan";
import type { ImportPick } from "@/lib/importRun";
import type { DeadlineType } from "@/lib/scheduler";

const TYPE_OPTIONS: Array<{ value: DeadlineType; label: string }> = [
  { value: "QUIZ", label: "Quiz" },
  { value: "EXAM", label: "Exam" },
  { value: "FINAL", label: "Midterm or final" },
  { value: "PROJECT", label: "Project" },
  { value: "ASSIGNMENT", label: "Assignment" },
];

interface Row {
  selected: boolean;
  title: string;
  type: DeadlineType;
  dueDate: string;
  courseName: string;
}

interface ImportReviewProps {
  candidates: ImportCandidate[];
  knownClasses: string[];
  busy: boolean;
  onImport: (picks: ImportPick[]) => void;
}

const fieldClass =
  "w-full rounded-lg border border-[#27272A] bg-[#09090B] px-2.5 py-1.5 text-xs text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-zinc-500 [color-scheme:dark]";

const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

/** Shows what was found and lets the person fix and choose before anything is created. */
export function ImportReview({ candidates, knownClasses, busy, onImport }: ImportReviewProps) {
  const [rows, setRows] = useState<Record<string, Row>>(() =>
    Object.fromEntries(
      candidates.map((c) => [
        c.key,
        {
          selected: c.status === "new" && c.academic,
          title: c.title,
          type: c.type,
          dueDate: c.dueDate,
          courseName: c.courseName,
        } satisfies Row,
      ])
    )
  );

  const importable = candidates.filter((c) => c.status === "new");
  const skipped = candidates.filter((c) => c.status !== "new");

  const update = (key: string, patch: Partial<Row>) =>
    setRows((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));

  const rowProblem = (row: Row): string | null =>
    !row.title.trim() ? "Needs a title" : !isDate(row.dueDate) ? "Needs a date" : null;

  const chosen = importable.filter((c) => rows[c.key]?.selected && !rowProblem(rows[c.key]));
  const setAll = (selected: boolean) =>
    setRows((prev) => {
      const next = { ...prev };
      for (const c of importable) next[c.key] = { ...next[c.key], selected };
      return next;
    });

  const handleImport = () => {
    onImport(
      chosen.map((c) => {
        const row = rows[c.key];
        return {
          key: c.key,
          title: row.title.trim(),
          type: row.type,
          dueDate: row.dueDate,
          courseName: row.courseName.trim() || "Imported",
          gem: classifyTitle(row.title.toLowerCase(), row.courseName.toLowerCase()).recommendedGem,
        };
      })
    );
  };

  if (candidates.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-[#27272A] p-4 text-center text-xs text-zinc-400">
        Nothing was found there. Check that it&rsquo;s the right calendar or text.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <datalist id="import-known-classes">
        {knownClasses.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>

      {importable.length === 0 ? (
        <p className="rounded-lg border border-dashed border-[#27272A] p-4 text-center text-xs text-zinc-400">
          Everything found is already in Cadence, already passed, or on your skip list.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-zinc-400">
              <p className="font-medium text-zinc-200">
                Found {importable.length} {importable.length === 1 ? "deadline" : "deadlines"}
              </p>
              <p>Tick the ones to import, and fix anything that looks off.</p>
            </div>
            <div className="flex gap-3 text-xs">
              <button type="button" onClick={() => setAll(true)} className="text-zinc-300 hover:text-white">
                Select all
              </button>
              <button type="button" onClick={() => setAll(false)} className="text-zinc-300 hover:text-white">
                Select none
              </button>
            </div>
          </div>

          <ul className="space-y-2.5">
            {importable.map((c) => {
              const row = rows[c.key];
              const problem = rowProblem(row);
              return (
                <li key={c.key} className="rounded-lg border border-[#27272A] bg-[#09090B] p-3">
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={row.selected}
                      onChange={(e) => update(c.key, { selected: e.target.checked })}
                      aria-label={`Import ${row.title}`}
                      className="mt-2 h-4 w-4 shrink-0 accent-zinc-100"
                    />
                    <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
                      <input
                        type="text"
                        value={row.title}
                        onChange={(e) => update(c.key, { title: e.target.value })}
                        aria-label={`Title for ${c.title}`}
                        className={`${fieldClass} sm:col-span-2`}
                      />
                      <select
                        value={row.type}
                        onChange={(e) => update(c.key, { type: e.target.value as DeadlineType })}
                        aria-label={`Type for ${c.title}`}
                        className={fieldClass}
                      >
                        {TYPE_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="date"
                        value={row.dueDate}
                        onChange={(e) => update(c.key, { dueDate: e.target.value })}
                        aria-label={`Date for ${c.title}`}
                        className={fieldClass}
                      />
                      <input
                        type="text"
                        list="import-known-classes"
                        value={row.courseName}
                        onChange={(e) => update(c.key, { courseName: e.target.value })}
                        aria-label={`Class for ${c.title}`}
                        placeholder="Class"
                        className={`${fieldClass} sm:col-span-2`}
                      />
                      {!c.academic ? (
                        <p className="text-xs text-zinc-500 sm:col-span-2">
                          Doesn&rsquo;t look like schoolwork, so it isn&rsquo;t ticked.
                        </p>
                      ) : null}
                      {problem && row.selected ? (
                        <p className="text-xs text-red-300 sm:col-span-2">{problem}</p>
                      ) : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>

          <button
            type="button"
            disabled={busy || chosen.length === 0}
            onClick={handleImport}
            className="rounded-lg bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:opacity-50"
          >
            {busy ? "Importing..." : `Import ${chosen.length} selected`}
          </button>
        </>
      )}

      {skipped.length > 0 ? (
        <details className="text-xs text-zinc-500">
          <summary className="cursor-pointer text-zinc-400 hover:text-zinc-200">
            Not importing ({skipped.length})
          </summary>
          <ul className="mt-2 space-y-1">
            {skipped.map((c) => (
              <li key={c.key}>
                <span className="text-zinc-300">{c.title}</span>, {c.reason}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
