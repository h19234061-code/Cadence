import { describe, expect, it } from "vitest";
import { examMentions } from "../lib/examAnnouncements";

const post = (text: string, id = "1", updateTime = "2026-12-20T10:00:00Z") => ({
  id, text, title: text.split("\n")[0], updateTime,
});
const run = (posts: ReturnType<typeof post>[], deadlines: Parameters<typeof examMentions>[0]["deadlines"] = []) =>
  examMentions({
    classes: [{ courseName: "Econ - Section A", posts }],
    courses: [{ id: "c1", name: "Econ" }],
    deadlines, ignoredIds: new Set<string>(), today: "2026-12-27",
  });

describe("exam announcements", () => {
  it("suggests a midterm with its date", () => {
    expect(run([post("Dear all, the midterm is on January 12.")])).toEqual([
      { eventId: "gca_1", title: "Econ Midterm", dueDate: "2027-01-12", courseName: "Econ - Section A", sure: true },
    ]);
  });
  it("offers an undated one, but not grade news or past exams", () => {
    expect(run([post("The midterm is next Tuesday.")])[0].dueDate).toBe("");
    expect(run([post("Midterm grades are posted.")])).toEqual([]);
    expect(run([post("Quiz on December 22.")])).toEqual([]);
  });
  it("asks first when the post is not clear", () => {
    for (const text of [
      "The midterm is moved to January 19.",
      "Midterm January 12, review January 8.",
      "Quiz and midterm info: January 12.",
      "The midterm is next Tuesday.",
    ]) expect(run([post(text)])[0].sure).toBe(false);
  });
  it("skips an exam already planned and keeps one entry per exam", () => {
    const planned = [{ course_id: "c1", title: "Econ midterm", type: "FINAL", due_date: "2027-01-12" }];
    expect(run([post("Midterm on January 12.")], planned)).toEqual([]);
    expect(run([post("Midterm on January 12.", "1"), post("Reminder: midterm January 12", "2"), post("Study for the midterm!", "3")]))
      .toMatchObject([{ eventId: "gca_2", dueDate: "2027-01-12" }]);
  });
});
