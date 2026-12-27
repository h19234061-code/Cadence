import { describe, expect, it } from "vitest";
import { guideTopics, matchTopics } from "@/lib/guideTopics";

const topics = ["Topic 2: Naming Compounds", "Topic 3: Petroleum in Our Life", "Topic 4: Food in our Life"];

describe("study guide topics without AI", () => {
  it("reads topics on separate lines or one line", () => {
    expect(guideTopics("Midterm\nTopic 2: Naming Compounds\n• Topic 3: Petroleum in Our Life.\nTopic 4: Food in our Life")).toEqual(topics);
    expect(guideTopics("Topics: Topic 2: Naming Compounds Topic 3: Petroleum in Our Life; Topic 4: Food in our Life")).toEqual(topics);
    expect(guideTopics("Study all PowerPoints and worksheets.")).toEqual([]);
  });

  it("sorts files by title or repeated words, and leaves unclear ones unsorted", () => {
    expect(matchTopics("Ch 3 worksheet.docx", "", topics)).toEqual([1]);
    expect(matchTopics("Food.pptx", "", topics)).toEqual([2]);
    expect(matchTopics("Slides.pptx", "Name the compound. Naming a compound.", topics)).toEqual([0]);
    expect(matchTopics("Lab safety.docx", "Wear goggles in our life.", topics)).toEqual([]);
  });
});
