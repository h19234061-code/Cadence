"use client";

import { useMemo, useState } from "react";
import {
  createDeadlineWithSchedule,
  fetchDashboardSnapshot,
  type CourseRecord,
} from "@/lib/firestore";
import { classifyTitle, pickSubjectGem } from "@/lib/classify";
import { pickCourseColor } from "@/lib/courseColors";
import { currentSchoolYear } from "@/lib/schoolYear";
import { getStudyProfile } from "@/lib/scheduler";
import { fetchStudyProfileId } from "@/lib/settings";
import {
  fetchMoodleAssignments,
  fetchMoodleCourses,
  normaliseMoodleBaseUrl,
  type MoodleAssignment,
  type MoodleCourse,
} from "@/lib/moodle";
import { useTodayIsoDate } from "@/lib/useToday";

interface MoodleSyncPanelProps {
  uid: string;
}

interface MoodlePreviewItem extends MoodleAssignment {
  courseName: string;
  eventId: string;
  dueDate: string;
}

function dateFromUnix(value?: number): string {
  if (!value || !Number.isFinite(value) || value <= 0) return "";
  return new Date(value * 1000).toISOString().slice(0, 10);
}

export function MoodleSyncPanel({ uid }: MoodleSyncPanelProps) {
  const today = useTodayIsoDate();
  const [site, setSite] = useState("");
  const [token, setToken] = useState("");
  const [preview, setPreview] = useState<MoodlePreviewItem[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectedItems = useMemo(
    () => preview.filter((item) => selected.includes(item.eventId)),
    [preview, selected]
  );

  const handlePreview = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    setPreview([]);
    setSelected([]);
    try {
      const baseUrl = normaliseMoodleBaseUrl(site);
      const courses = await fetchMoodleCourses(baseUrl, token);
      if (courses.length === 0) {
        setMessage("Connected, but Moodle returned no enrolled courses.");
        return;
      }
      const assignments = await fetchMoodleAssignments(baseUrl, token, courses.map((course) => course.id));
      const courseNames = new Map(courses.map((course) => [course.id, course.fullname]));
      const sourceKey = `${new URL(baseUrl).host}${new URL(baseUrl).pathname}`.replace(/[^a-zA-Z0-9_-]/g, "_");
      const items = assignments
        .filter((assignment) => courseNames.has(assignment.course))
        .map((assignment) => ({
          ...assignment,
          courseName: courseNames.get(assignment.course)!,
          eventId: `moodle_${sourceKey}_${assignment.id}`,
          dueDate: dateFromUnix(assignment.duedate),
        }));
      setPreview(items);
      setSelected(items.map((item) => item.eventId));
      setMessage(`Connected: found ${courses.length} courses and ${items.length} assignments.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't connect to Moodle. Check the site and token.");
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const [snapshot, savedProfile] = await Promise.all([
        fetchDashboardSnapshot(uid),
        fetchStudyProfileId(uid),
      ]);
      const state = {
        courses: [...snapshot.courses],
        deadlines: [...snapshot.deadlines],
        tasks: [...snapshot.tasks],
      };
      const profile = getStudyProfile(savedProfile);
      let imported = 0;
      let skipped = 0;

      for (const item of selectedItems) {
        if (state.deadlines.some((deadline) => deadline.google_event_id === item.eventId)) {
          skipped += 1;
          continue;
        }

        let course = state.courses.find((entry) => entry.id === `course_moodle_${item.course}`);
        const isNewCourse = !course;
        if (!course) {
          const stamp = new Date().toISOString();
          const sourceCourse: MoodleCourse = { id: item.course, fullname: item.courseName };
          course = {
            id: `course_moodle_${sourceCourse.id}`,
            name: sourceCourse.fullname,
            color: pickCourseColor(state.courses.length),
            active_school_year: currentSchoolYear(),
            recommended_gem: pickSubjectGem(sourceCourse.fullname.toLowerCase()) ?? "Concept Explorer",
            created_at: stamp,
            updated_at: stamp,
          } satisfies CourseRecord;
          state.courses.push(course);
        }

        const classified = classifyTitle(item.name.toLowerCase(), item.courseName.toLowerCase());
        const created = await createDeadlineWithSchedule({
          uid,
          course,
          isNewCourse,
          deadlineTitle: item.name,
          deadlineType: classified.type,
          dueDate: item.dueDate,
          isTbd: !item.dueDate,
          googleEventId: item.eventId,
          googleDueDate: item.dueDate || undefined,
          recommendedGem: classified.recommendedGem,
          existingDeadlines: state.deadlines,
          existingTasks: state.tasks,
          weaknessLogs: snapshot.weaknessLogs,
          today,
          profile,
        });
        state.deadlines.push(created.deadline);
        state.tasks = created.tasks;
        imported += 1;
      }

      setMessage(`Imported ${imported} assignments${skipped ? `; skipped ${skipped} already imported` : ""}. Your study plan has been updated.`);
      setPreview((items) => items.filter((item) => !selected.includes(item.eventId)));
      setSelected([]);
      setToken("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't import the selected assignments. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-xl border border-[#27272A] bg-[#111114] p-5">
      <h2 className="text-sm font-semibold text-white">Moodle</h2>
      <p className="mt-1 text-xs leading-relaxed text-zinc-400">
        Connect a Moodle site to preview enrolled courses and import assignments into your study plan.
        Your token stays in this page&apos;s memory and is not saved by Cadence. It is sent directly to Moodle.
      </p>
      <div className="mt-4 space-y-3">
        <div>
          <label htmlFor="moodle-site" className="mb-1 block text-xs text-zinc-300">Moodle site address</label>
          <input
            id="moodle-site"
            type="url"
            autoComplete="url"
            value={site}
            onChange={(event) => setSite(event.target.value)}
            placeholder="https://school.example.edu/moodle"
            disabled={busy}
            className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2.5 text-base text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-zinc-500 sm:text-xs"
          />
        </div>
        <div>
          <label htmlFor="moodle-token" className="mb-1 block text-xs text-zinc-300">Moodle web service token</label>
          <input
            id="moodle-token"
            type="password"
            autoComplete="off"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            placeholder="Paste your Moodle token"
            disabled={busy}
            className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2.5 text-base text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-zinc-500 sm:text-xs"
          />
        </div>
        <button
          type="button"
          disabled={busy || !site.trim() || !token.trim()}
          onClick={() => void handlePreview()}
          className="rounded-lg bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:opacity-50"
        >
          {busy ? "Connecting..." : "Connect and preview"}
        </button>
      </div>

      {error ? <p role="alert" className="mt-3 text-xs text-red-300">{error}</p> : null}
      {message ? <p role="status" className="mt-3 text-xs text-zinc-300">{message}</p> : null}

      {preview.length > 0 ? (
        <div className="mt-4 border-t border-[#27272A] pt-4">
          <p className="text-xs text-zinc-400">Choose the assignments to add. Items without a due date are added as unscheduled deadlines.</p>
          <div className="mt-2 max-h-72 overflow-y-auto divide-y divide-[#27272A]">
            {preview.map((item) => (
              <label key={item.eventId} className="flex items-start gap-3 py-2.5 text-xs">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 accent-zinc-100"
                  checked={selected.includes(item.eventId)}
                  disabled={busy}
                  onChange={(event) => setSelected((ids) =>
                    event.target.checked ? [...ids, item.eventId] : ids.filter((id) => id !== item.eventId)
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-zinc-200">{item.name}</span>
                  <span className="mt-0.5 block text-zinc-500">{item.courseName} · {item.dueDate || "No due date"}</span>
                </span>
              </label>
            ))}
          </div>
          <button
            type="button"
            disabled={busy || selectedItems.length === 0}
            onClick={() => void handleImport()}
            className="mt-3 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:opacity-50"
          >
            {busy ? "Importing..." : `Import selected (${selectedItems.length})`}
          </button>
        </div>
      ) : null}
    </section>
  );
}
