// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DeadlinesPostponeSection } from "@/components/dashboard/DeadlinesPostponeSection";
import type { StudyProfileId } from "@/lib/scheduler";
import { getStudyProfile, STUDY_PROFILES } from "@/lib/scheduler";

afterEach(cleanup);

function openForm(profileId?: StudyProfileId) {
  const create = vi.fn(async () => {});
  render(
    <DeadlinesPostponeSection
      deadlines={[]}
      courses={[]}
      courseMap={new Map()}
      tasks={[]}
      today="2026-12-24"
      profileId={profileId}
      postponingId={null}
      deletingId={null}
      onPostponeDeadline={async () => {}}
      onCreateDeadline={create}
    />
  );
  fireEvent.click(screen.getByRole("button", { name: /add deadline/i }));
  const title = screen.getByPlaceholderText("e.g., Midterm 2");
  const type = screen.getByDisplayValue(/^Exam \(/) as HTMLSelectElement;
  return { create, title, type };
}

const enter = (el: Element, value: string) => fireEvent.change(el, { target: { value } });

describe("add-deadline form", () => {
  it("picks FINAL for a midterm title", () => {
    const { title, type } = openForm();
    enter(title, "Midterm 2");
    expect(type.value).toBe("FINAL");
  });

  it("keeps Final project as PROJECT", () => {
    const { title, type } = openForm();
    enter(title, "Final project");
    expect(type.value).toBe("PROJECT");
  });

  it("does not override a type chosen by hand", () => {
    const { title, type } = openForm();
    enter(type, "QUIZ");
    enter(title, "Midterm 2");
    expect(type.value).toBe("QUIZ");
  });

  it("submits the suggested type", () => {
    const { create, title } = openForm();
    enter(screen.getByPlaceholderText("e.g., Linear Algebra"), "Math");
    enter(title, "Midterm 2");
    fireEvent.click(screen.getByRole("button", { name: "Add and schedule" }));
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ type: "FINAL" }));
  });

  it("shows the lead time of each study setting", () => {
    for (const id of Object.keys(STUDY_PROFILES) as StudyProfileId[]) {
      openForm(id);
      const days = getStudyProfile(id).lookbackDays.FINAL;
      expect(screen.getByText(`Midterm or final (${days}-day plan)`)).toBeTruthy();
      cleanup();
    }
  });
});
