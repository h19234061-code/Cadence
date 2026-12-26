import { describe, expect, it } from "vitest";
import { fitToLimit, isCurrentReview } from "@/lib/dailyLimit";
import type { StudyTaskRecord } from "@/lib/firestore";

const review = (scheduled_date: string, due_date: string | null = null): StudyTaskRecord => ({
  id: scheduled_date, deadline_id: null, course_id: "c", scheduled_date, stage_name: "Review",
  task_type: "COLD_REVIEW", duration_mins: 10, priority: 1, status: "PENDING", evening_focus: null,
  cold_review_prompt: "", recommended_gem: "Concept Explorer", level_target: null, level_units: 0,
  is_manual_override: false, rolled_over_from: null, due_date, is_finals_recall: false,
  created_at: "", updated_at: "",
});

describe("missed reviews", () => {
  it("drop off after 3 days or once their test has passed", () => {
    const today = "2026-12-26";
    expect(isCurrentReview(review("2026-12-23"), today)).toBe(true);
    expect(isCurrentReview(review("2026-12-22"), today)).toBe(false);
    expect(isCurrentReview(review("2026-12-25", "2026-12-25"), today)).toBe(false);
    expect(fitToLimit([review("2026-12-01"), review(today)], 60, today).fits).toHaveLength(1);
  });
});
