"use client";

import { useState } from "react";
import { friendlyError } from "@/lib/friendlyError";
import { importCalendarPicks, type CalendarPick } from "@/lib/googleSync";
import { addIgnoredEventIds } from "@/lib/settings";

type ImportInput = Parameters<typeof importCalendarPicks>[0];

interface CalendarPicksProps {
  picks: CalendarPick[];
  input: ImportInput | null;
  onChange: (picks: CalendarPick[]) => void;
  onImported: (state: Awaited<ReturnType<typeof importCalendarPicks>>) => void;
  onError: (message: string) => void;
}

/** Calendar events and announced exams Sync wasn't sure about. Nothing here is added unless ticked. */
export function CalendarPicks({ picks, input, onChange, onImported, onError }: CalendarPicksProps) {
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [dates, setDates] = useState<Record<string, string>>({});
  if (!input || picks.length === 0) return null;
  const chosen = picks
    .filter((p) => selected.includes(p.eventId))
    .map((p) => ({ ...p, dueDate: dates[p.eventId] ?? p.dueDate }));

  const add = async () => {
    setBusy(true);
    try {
      onImported(await importCalendarPicks(input, chosen));
      onChange(picks.filter((p) => !selected.includes(p.eventId)));
      setSelected([]);
    } catch (err) {
      onError(friendlyError(err, "Couldn't add those events. Sync again and retry."));
    } finally {
      setBusy(false);
    }
  };

  const hide = async (pick: CalendarPick) => {
    try {
      await addIgnoredEventIds(input.uid, [pick.seriesId]);
      onChange(picks.filter((p) => p.seriesId !== pick.seriesId));
      setSelected((ids) => ids.filter((id) => id !== pick.eventId));
    } catch (err) {
      onError(friendlyError(err, "Couldn't hide that event. Please try again."));
    }
  };

  return (
    <section className="rounded-xl border border-[#27272A] bg-[#111114] p-4">
      <h2 className="text-sm font-semibold text-white">Check before adding</h2>
      <p className="mt-1 text-xs text-zinc-400">
        Exams mentioned in announcements, and calendar events that repeat or don’t look like schoolwork. Check each date, then tick what should get a study plan.
      </p>
      <ul className="mt-3 max-h-72 divide-y divide-[#27272A] overflow-y-auto">
        {picks.map((pick) => (
          <li key={pick.eventId} className="flex items-center gap-3 py-2 text-xs">
            <label className="flex min-w-0 flex-1 items-center gap-3">
              <input
                type="checkbox"
                checked={selected.includes(pick.eventId)}
                disabled={busy}
                onChange={(e) =>
                  setSelected((ids) =>
                    e.target.checked ? [...ids, pick.eventId] : ids.filter((id) => id !== pick.eventId)
                  )
                }
              />
              <span className="min-w-0">
                <span className="block truncate text-zinc-200">{pick.title}</span>
                <span className="block truncate text-zinc-500">
                  {pick.fromPost ? "From an announcement" : pick.dueDate}, {pick.calendarName}
                </span>
              </span>
            </label>
            {pick.fromPost ? (
              <input
                type="date"
                aria-label={`Date for ${pick.title}`}
                value={dates[pick.eventId] ?? pick.dueDate}
                disabled={busy}
                onChange={(e) => setDates((d) => ({ ...d, [pick.eventId]: e.target.value }))}
                className="shrink-0 rounded-lg border border-[#27272A] bg-[#09090B] px-2 py-1 text-zinc-200 [color-scheme:dark]"
              />
            ) : null}
            <button
              type="button"
              disabled={busy}
              onClick={() => void hide(pick)}
              className="shrink-0 text-zinc-400 transition hover:text-white"
            >
              Never show
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex items-center gap-3 text-xs">
        <button
          type="button"
          disabled={busy || chosen.length === 0}
          onClick={() => void add()}
          className="rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2 text-white disabled:opacity-50"
        >
          {busy ? "Adding…" : `Add selected (${chosen.length})`}
        </button>
        <button type="button" disabled={busy} onClick={() => onChange([])} className="text-zinc-400 hover:text-white">
          Close
        </button>
      </div>
    </section>
  );
}
