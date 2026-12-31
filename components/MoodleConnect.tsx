"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import {
  createDeadlineWithSchedule,
  fetchDashboardSnapshot,
  type CourseRecord,
} from "@/lib/firestore";
import { fetchMoodleAssignments, fetchMoodleCourses, MoodleError, normaliseMoodleBaseUrl } from "@/lib/moodle";
import { classifyTitle } from "@/lib/classify";
import { currentSchoolYear } from "@/lib/schoolYear";
import { pickCourseColor } from "@/lib/courseColors";
import { useTodayIsoDate } from "@/lib/useToday";

interface MoodleConnectProps {
  uid: string;
}

function courseIdForMoodle(id: number): string {
  return `moodle_course_${id}`;
}

function dueDateFor(timestamp: number | undefined): string {
  if (!timestamp || !Number.isFinite(timestamp) || timestamp <= 0) return "";
  const date = new Date(timestamp * 1000);
  if (Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Moodle credentials are deliberately component state only: they are never written to
 * Firestore, localStorage, sessionStorage, URLs, or logs. Closing or refreshing loses them.
 */
export function MoodleConnect({ uid }: MoodleConnectProps) {
  const today = useTodayIsoDate();
  const [site, setSite] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const importAssignments = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const baseUrl = normaliseMoodleBaseUrl(site);
      const courses = await fetchMoodleCourses(baseUrl, token);
      if (courses.length === 0) {
        setMessage("Connected, but Moodle returned no enrolled courses.");
        setToken("");
        return;
      }

      const assignments = await fetchMoodleAssignments(baseUrl, token, courses.map((course) => course.id));
      const courseById = new Map(courses.map((course) => [course.id, course]));
      const snapshot = await fetchDashboardSnapshot(uid);
      const existingIds = new Set(snapshot.deadlines.map((deadline) => deadline.google_event_id).filter(Boolean));
      let imported = 0;
      let skipped = 0;
      let stateDeadlines = snapshot.deadlines;
      let stateTasks = snapshot.tasks;
      let stateCourses = snapshot.courses;

      for (const assignment of assignments) {
        const sourceCourse = courseById.get(assignment.course);
        if (!sourceCourse || assignment.id <= 0) {
          skipped += 1;
          continue;
        }
        const sourceId = `moodle_${sourceCourse.id}_${assignment.id}`;
        if (existingIds.has(sourceId)) {
          skipped += 1;
          continue;
        }

        const cleanName = sourceCourse.fullname.trim() || sourceCourse.shortname || `Moodle course ${sourceCourse.id}`;
        const courseId = courseIdForMoodle(sourceCourse.id);
        let course = stateCourses.find((item) => item.id === courseId);
        const isNewCourse = !course;
        if (!course) {
          course = {
            id: courseId,
            name: cleanName,
            color: pickCourseColor(stateCourses.length),
            active_school_year: currentSchoolYear(),
            recommended_gem: classifyTitle(assignment.name.toLowerCase(), cleanName.toLowerCase()).recommendedGem,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          } satisfies CourseRecord;
          stateCourses = [...stateCourses, course];
        }

        const classification = classifyTitle(assignment.name.toLowerCase(), cleanName.toLowerCase());
        const dueDate = dueDateFor(assignment.duedate);
        const created = await createDeadlineWithSchedule({
          uid,
          course,
          isNewCourse,
          deadlineTitle: assignment.name,
          deadlineType: classification.type,
          dueDate,
          isTbd: !dueDate,
          googleEventId: sourceId,
          googleDueDate: dueDate || undefined,
          recommendedGem: classification.recommendedGem,
          existingDeadlines: stateDeadlines,
          existingTasks: stateTasks,
          weaknessLogs: snapshot.weaknessLogs,
          today,
        });
        stateDeadlines = [...stateDeadlines, created.deadline];
        stateTasks = created.tasks;
        existingIds.add(sourceId);
        imported += 1;
      }

      setMessage(
        imported === 0 && skipped === 0
          ? "Connected successfully. There are no Moodle assignments to import."
          : `Imported ${imported} Moodle assignment${imported === 1 ? "" : "s"}.${skipped ? ` Skipped ${skipped} already-imported or invalid item${skipped === 1 ? "" : "s"}.` : ""}`
      );
      setToken("");
    } catch (err) {
      setError(
        err instanceof MoodleError
          ? err.message
          : "Couldn't connect to Moodle or import assignments. Check the site, token, and Moodle CORS settings."
      );
    } finally {
      setToken("");
      setBusy(false);
    }
  };

  return (
    <section className="rounded-xl border border-[#27272A] bg-[#111114] p-5">
      <h2 className="text-sm font-semibold text-white">Moodle</h2>
      <p className="mt-1 text-xs leading-relaxed text-zinc-400">
        Import assignments from your Moodle courses. Use a read-only Moodle web service token.
        Your token is held in memory only, sent directly to Moodle over HTTPS, and cleared after
        an import. Cadence never saves it.
      </p>

      <form
        className="mt-4 space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void importAssignments();
        }}
      >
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
            required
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
            placeholder="Paste your read-only token"
            disabled={busy}
            required
            maxLength={4096}
            className="w-full rounded-lg border border-[#27272A] bg-[#09090B] px-3 py-2.5 text-base text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-zinc-500 sm:text-xs"
          />
        </div>
        <button
          type="submit"
          disabled={busy || !site.trim() || !token.trim()}
          className="inline-flex items-center rounded-lg bg-zinc-100 px-4 py-2 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:opacity-50"
        >
          {busy ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Connecting and importing...</> : "Connect and import assignments"}
        </button>
      </form>

      {message ? <p role="status" className="mt-3 text-xs text-zinc-300">{message}</p> : null}
      {error ? <p role="alert" className="mt-3 text-xs text-red-300">{error}</p> : null}
      <p className="mt-3 text-xs text-zinc-500">
        Moodle must enable REST Web Services and allow this Cadence site in its CORS settings.
        The token is cleared when this operation finishes; enter it again for a later import.
      </p>
    </section>
  );
}
