import type { DeadlineRecord, StudyTaskRecord } from "@/lib/firestore";
import { addDays } from "@/lib/scheduler";

/** Saved sessions that fit on no day, so they are never silently missing from the plan. */
export function UnscheduledPanel({
  tasks,
  deadlines,
  today,
}: {
  tasks: StudyTaskRecord[];
  deadlines: DeadlineRecord[];
  today: string;
}) {
  const byId = new Map(deadlines.map((d) => [d.id, d]));
  const items = tasks.filter((t) => {
    if (!t.unscheduled || t.status !== "PENDING") return false;
    if (!t.deadline_id) return addDays(t.scheduled_date, 6) >= today;
    const deadline = byId.get(t.deadline_id);
    return Boolean(deadline && deadline.due_date >= today);
  });
  if (items.length === 0) return null;

  return (
    <details className="rounded-xl border border-[#27272A] bg-[#111114] p-4 text-xs text-zinc-300">
      <summary className="cursor-pointer font-semibold text-amber-200">
        Doesn&apos;t fit ({items.length})
      </summary>
      <p className="mt-2 text-zinc-400">
        Saved, but not on any day under your daily limits. They are tried again when your plan is
        next updated.
      </p>
      <ul className="mt-2 space-y-1">
        {items.map((t) => {
          const deadline = t.deadline_id ? byId.get(t.deadline_id) : undefined;
          return (
            <li key={t.id}>
              {deadline ? `${deadline.title} (${deadline.due_date}): ` : ""}
              {t.stage_name}, {t.duration_mins} min
            </li>
          );
        })}
      </ul>
    </details>
  );
}
