import { describe, expect, it } from "vitest";
import { suggestTypeFromTitle } from "@/lib/classify";

describe("suggestTypeFromTitle", () => {
  it.each([
    ["Midterm 2", "FINAL"],
    ["Final project", "PROJECT"],
    ["End of Semester1 Exam Study Guide", "FINAL"],
    ["Mid-year examination", "FINAL"],
    ["End of year exam", "FINAL"],
    ["Unit 3 test", "EXAM"],
    ["Pop quiz", "QUIZ"],
    ["Picnic", null],
  ])("%s -> %s", (title, type) => {
    expect(suggestTypeFromTitle(title)).toBe(type);
  });
});
