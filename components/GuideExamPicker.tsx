"use client";

import { useState } from "react";
import { isStudyGuide } from "@/lib/classify";
import { setGuideExam, type CourseRecord, type DeadlineRecord } from "@/lib/firestore";
import { friendlyError } from "@/lib/friendlyError";

const TESTS = new Set(["QUIZ", "EXAM", "FINAL"]);

/** Lets you say which test each posted study guide is for. */
export function GuideExamPicker({ uid, today, deadlines, courseMap, onChange, onError }: {
  uid: string;
  today: string;
  deadlines: DeadlineRecord[];
  courseMap: Map<string, CourseRecord>;
  onChange: (guideId: string, examId: string) => void;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState("");
  const testsFor = (courseId: string) =>
    deadlines.filter((d) => d.course_id === courseId && TESTS.has(d.type) && (!d.due_date || d.due_date >= today));
  const guides = deadlines.filter(
    (d) => /^gc[ma]_/.test(d.google_event_id ?? "") && isStudyGuide(d.title) && testsFor(d.course_id).length > 0
  );
  if (guides.length === 0) return null;

  const pick = async (guideId: string, examId: string) => {
    setBusy(guideId);
    try {
      await setGuideExam(uid, guideId, examId);
      onChange(guideId, examId);
    } catch (err) {
      onError(friendlyError(err, "Couldn't save that choice. Please try again."));
    }
    setBusy("");
  };

  return (
    <section className="space-y-2 rounded-xl border border-[#27272A] bg-[#111114] p-5 text-xs">
      <h2 className="text-sm font-semibold text-white">Study guides</h2>
      <p className="text-zinc-400">Pick the test each guide is for, then sync again.</p>
      {guides.map((g) => (
        <label key={g.id} className="flex flex-wrap items-center justify-between gap-2 text-zinc-200">
          <span>{courseMap.get(g.course_id)?.name}: {g.title}</span>
          <select
            value={g.covers_deadline_id ?? ""}
            disabled={busy === g.id}
            onChange={(e) => void pick(g.id, e.target.value)}
            className="rounded-lg border border-[#27272A] bg-[#09090B] px-2 py-1 text-zinc-200 [color-scheme:dark]"
          >
            <option value="">No test picked</option>
            {testsFor(g.course_id).map((t) => (
              <option key={t.id} value={t.id}>{t.title}{t.due_date ? ` (${t.due_date})` : ""}</option>
            ))}
          </select>
        </label>
      ))}
    </section>
  );
}
