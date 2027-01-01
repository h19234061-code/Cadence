import { describe, expect, it } from "vitest";
import { memoryOf } from "@/lib/adaptiveReview";
import { dueCards, plusDays, reviewCard, type CardGrade, type StudyCard } from "@/lib/cards";

const today = "2026-03-15";
const tomorrow = "2026-03-16";
const fresh: StudyCard = { id: "new", course_id: "c", question: "q", answer: "a", interval_days: 0, due: today, last: null };
const FIELDS = ["difficulty", "lapses", "lastGrade", "lastReviewed", "reps", "stability"];

/** A refresh. Firestore returns fields in its own order, so reverse it to prove order is irrelevant. */
const reload = <T>(value: T): T =>
  JSON.parse(JSON.stringify(value), (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v,
  ) as T;

/** Paths holding something setDoc rejects by default, or that would not come back unchanged. */
function unstorable(value: unknown, path = "card"): string[] {
  if (value === null || typeof value === "string" || typeof value === "boolean") return [];
  if (typeof value === "number") return Number.isFinite(value) ? [] : [path];
  if (Array.isArray(value)) return value.flatMap((v, i) => unstorable(v, `${path}[${i}]`));
  if (typeof value === "object" && Object.getPrototypeOf(value)?.constructor?.name === "Object") {
    return Object.entries(value).flatMap(([k, v]) => unstorable(v, `${path}.${k}`));
  }
  return [path];
}

const old = { ...fresh, interval_days: 14, last: "GOT" as const };
const legacy: Array<{ name: string; card: StudyCard; lapses: number }> = [
  { name: "reviewed, no memory field", card: { ...old, id: "gap", misses: 2 }, lapses: 2 },
  { name: "missed, no gap", card: { ...fresh, id: "missed", last: "MISSED", misses: 1 }, lapses: 1 },
  {
    name: "first version of the memory field",
    card: {
      ...old,
      id: "v1",
      learning: { stabilityDays: 27, difficulty: 6, successfulReviews: 4, lapses: 2, lastReviewed: "2026-03-01", lastGrade: "GOT" },
    } as unknown as StudyCard,
    lapses: 2,
  },
];

describe("legacy cards", () => {
  it.each(legacy)("$name: loading changes nothing", ({ card }) => {
    const loaded = reload(card);
    const memory = memoryOf(loaded);
    expect(loaded).toEqual(card);
    expect(Object.keys(memory!).sort()).toEqual(FIELDS);
    expect(unstorable(memory)).toEqual([]);
    expect(dueCards([loaded], today)).toHaveLength(1);
  });

  it.each(legacy)("$name: the first review saves complete memory, and one lapse at most", ({ card, lapses }) => {
    const first = reviewCard(reload(card), "MISSED", today);
    expect(unstorable(first)).toEqual([]);
    expect(Object.keys(first.learning!).sort()).toEqual(FIELDS);
    expect(first.learning!.lapses).toBe(lapses + 1);
    expect(first.due).toBe(tomorrow);

    let saved = reload(first);
    for (const grade of ["GOT", "MISSED", "PARTLY", "GOT"] as const) {
      saved = reload(reviewCard(saved, grade, today));
      expect(saved.learning).toEqual(first.learning);
      expect(saved.due).toBe(tomorrow);
    }
  });

  it("keeps a never-reviewed card without memory", () => {
    expect(memoryOf(reload(fresh))).toBeUndefined();
  });
});

describe("saved cards are values Firestore accepts", () => {
  const runs: Array<{ mark?: "RED" | "YELLOW"; testDay?: string }> = [{}, { mark: "RED" }, { mark: "YELLOW" }, { testDay: "2026-03-18" }];

  it.each(runs)("through passes and failures (%o)", ({ mark, testDay }) => {
    let card: StudyCard = mark ? { ...fresh, mark } : fresh;
    let day = today;
    for (const grade of ["GOT", "GOT", "PARTLY", "GOT", "MISSED", "GOT", "GOT"] as CardGrade[]) {
      const next = reviewCard(card, grade, day, testDay);
      expect(unstorable(next)).toEqual([]);
      expect(reload(next)).toStrictEqual(next);
      card = reload(next);
      day = card.due;
    }
  });
});

describe("refreshing in the middle of a session", () => {
  it.each(["PARTLY", "MISSED"] as const)("keeps a %s card's memory and brings it back first tomorrow", (grade) => {
    const answered = reviewCard(fresh, grade, today);
    const deck = reload([answered, { ...fresh, id: "waiting" }]);
    expect(deck[0]).toEqual(answered);
    // The in-session retry queue is not saved on the card, so a rebuilt queue leaves it for tomorrow.
    expect(dueCards(deck, today).map((c) => c.id)).toEqual(["waiting"]);
    expect(dueCards(deck, tomorrow).map((c) => c.id)).toEqual(["new", "waiting"]);
  });

  it("does not move due dates or drop memory for cards that were passed", () => {
    const passed = reviewCard(fresh, "GOT", today);
    const loaded = reload(passed);
    expect(loaded).toEqual(passed);
    expect(dueCards([loaded], plusDays(passed.due, -1))).toEqual([]);
    expect(dueCards([loaded], passed.due)).toHaveLength(1);
  });
});
