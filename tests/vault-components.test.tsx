// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { VaultDraft, VaultFile } from "@/features/vault/types";

const mockRecordDrill = vi.fn<
  (uid: string, files: VaultFile[], confidenceScore: number, flagged: boolean) => Promise<{ ok: true; value: undefined }>
>(async () => ({ ok: true as const, value: undefined }));
const mockSaveVaultItems = vi.fn<
  (
    uid: string,
    drafts: VaultDraft[],
    ignoreCap?: boolean
  ) => Promise<{ ok: true; value: { addedCount: number; updatedCount: number; skippedDuplicates: number; blockedByBacklog: number } }>
>();
const mockFetchClassFiles = vi.fn<
  (uid: string, classId: string) => Promise<{ ok: true; value: VaultFile[] }>
>(async () => ({
  ok: true as const,
  value: [] as VaultFile[],
}));
const mockMoveToClass = vi.fn<
  (uid: string, fileId: string, classId: string) => Promise<{ ok: true; value: undefined }>
>(async () => ({ ok: true as const, value: undefined }));
const mockFetchDeadlinesLite = vi.fn(async () => [
  { id: "d1", course_id: "c1", title: "Final", type: "FINAL", due_date: new Date(Date.now() + 10 * 86_400_000).toLocaleDateString("en-CA"), is_tbd: false },
  { id: "d2", course_id: "c2", title: "Quiz", type: "QUIZ", due_date: new Date().toLocaleDateString("en-CA"), is_tbd: false },
]);
const mockFetchCoursesLite = vi.fn(async () => [
  { id: "c1", name: "Calculus" },
  { id: "c2", name: "Physics" },
]);

const mockAddWeaknessLogs = vi.fn<(params: { courseId: string; entries: Array<{ concept: string }> }) => Promise<[]>>(
  async () => []
);

vi.mock("@/lib/firestore", () => ({
  addWeaknessLogs: (params: { courseId: string; entries: Array<{ concept: string }> }) => mockAddWeaknessLogs(params),
}));

vi.mock("@/components/AuthProvider", () => ({
  useAuth: () => ({ user: { uid: "u1" } }),
}));

vi.mock("@/lib/geminiKey", () => ({
  useGeminiKey: () => "test-gemini-key",
}));

vi.mock("@/lib/tutorContext", () => ({
  fetchDeadlinesLite: () => mockFetchDeadlinesLite(),
  fetchCoursesLite: () => mockFetchCoursesLite(),
}));

vi.mock("@/features/vault/repository", () => ({
  recordDrill: (uid: string, files: VaultFile[], confidenceScore: number, flagged: boolean) =>
    mockRecordDrill(uid, files, confidenceScore, flagged),
  saveVaultItems: (uid: string, drafts: VaultDraft[], ignoreCap?: boolean) =>
    mockSaveVaultItems(uid, drafts, ignoreCap),
  fetchClassFiles: (uid: string, classId: string) => mockFetchClassFiles(uid, classId),
  moveToClass: (uid: string, fileId: string, classId: string) => mockMoveToClass(uid, fileId, classId),
}));

import { ColdGateModal } from "@/features/vault/components/ColdGateModal";
import { PriorityQueue } from "@/features/vault/components/PriorityQueue";
import { QuickPaste } from "@/features/vault/components/QuickPaste";
import { VaultTab } from "@/features/vault/components/VaultTab";

const makeFile = (overrides: Partial<VaultFile>): VaultFile => ({
  id: "f1",
  title: "Sheet",
  text: "Content",
  classId: "c1",
  topicSlug: "derivatives",
  sourceType: "pdf",
  materialRole: "worksheets",
  visualRefs: [],
  schedule: null,
  scope: "",
  externalSourceId: null,
  contentHash: "h",
  truncated: false,
  decayState: "fresh",
  difficultyTier: "foundational",
  createdAt: "2026-12-20T00:00:00Z",
  updatedAt: "2026-12-20T00:00:00Z",
  ...overrides,
});

describe("ColdGateModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("runs revision mode scoped to a single topic and records drill result", async () => {
    const deriv = makeFile({ id: "f1", topicSlug: "derivatives", materialRole: "worksheets", text: "d/dx x^2" });
    const integ = makeFile({ id: "f2", topicSlug: "integrals", materialRole: "worksheets", text: "integral x dx" });
    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ questions: [{ question: "Differentiate x^2", answer: "2x" }] }))
    );
    vi.stubGlobal("fetch", fetchMock);

    const onClose = vi.fn();
    render(<ColdGateModal uid="u1" files={[deriv, integ]} classId="c1" topicSlug="derivatives" onClose={onClose} />);
    expect(screen.getByRole("heading", { name: "Cold Gate: derivatives" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Start 10-minute drill" }));
    await screen.findByText("Differentiate x^2");

    const init = fetchMock.mock.calls[0]?.[1];
    const body = JSON.parse(String(init?.body)) as { material: string; mixed: boolean };
    expect(body.mixed).toBe(false);
    expect(body.material).toContain("d/dx x^2");
    expect(body.material).not.toContain("integral x dx");

    for (const box of screen.getAllByRole("textbox")) fireEvent.change(box, { target: { value: "my answer" } });
    fireEvent.click(screen.getByRole("button", { name: "Show answers" }));
    fireEvent.click(screen.getByRole("button", { name: "Missed" }));
    fireEvent.click(screen.getByRole("button", { name: "Save score" }));

    await waitFor(() => expect(mockRecordDrill).toHaveBeenCalledWith("u1", [deriv], 0, true));
    expect(onClose).toHaveBeenCalled();
  });

  it("runs practice_test interleaving topics, hides topic labels during attempt, and re-flags missed topics post-submit", async () => {
    const deriv = makeFile({
      id: "f1",
      title: "Mock A",
      topicSlug: "derivatives",
      materialRole: "past_papers",
      text: "Deriv problem",
      visualRefs: [{ id: "v1", pageNumber: 2, captionOrLabel: "Figure 1: Tangent", sourceHint: "mock.pdf" }],
    });
    const integ = makeFile({
      id: "f2",
      title: "Mock B",
      topicSlug: "integrals",
      materialRole: "past_papers",
      text: "Integ problem",
    });
    const rubric = makeFile({
      id: "r1",
      title: "Grading key",
      topicSlug: "integrals",
      materialRole: "rubrics",
      text: "Show +C",
    });

    const fetchMock = vi.fn<typeof fetch>(async () =>
      new Response(
        JSON.stringify({
          questions: [
            { question: "Question one", answer: "Answer one", topic: "derivatives" },
            { question: "Question two", answer: "Answer two", topic: "integrals" },
          ],
        })
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    const onClose = vi.fn();
    render(<ColdGateModal uid="u1" files={[deriv, integ, rubric]} classId="c1" onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Start 10-minute drill" }));

    await screen.findByText("Question one");
    const init = fetchMock.mock.calls[0]?.[1];
    const body = JSON.parse(String(init?.body)) as { material: string; mixed: boolean };
    expect(body.mixed).toBe(true);
    expect(body.material).toContain("## derivatives");
    expect(body.material).toContain("## integrals");

    // Topic labels and rubrics must stay hidden during the attempt.
    expect(screen.queryByText(/Topic:/)).toBeNull();
    expect(screen.queryByText("Rubric: Grading key")).toBeNull();
    expect(screen.queryByRole("button", { name: "Show Original Visual" })).toBeNull();

    // Reveal answers and mark derivatives Got it (100%), integrals Missed (0%).
    for (const box of screen.getAllByRole("textbox")) fireEvent.change(box, { target: { value: "my answer" } });
    fireEvent.click(screen.getByRole("button", { name: "Show answers" }));
    expect(screen.getByText("Topic: derivatives")).toBeTruthy();
    expect(screen.getByText("Topic: integrals")).toBeTruthy();
    expect(screen.getByText("Rubric: Grading key")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Show Original Visual" }));
    expect(screen.getByText("Mock A, page 2: Figure 1: Tangent")).toBeTruthy();

    const gotButtons = screen.getAllByRole("button", { name: "Got it" });
    const missedButtons = screen.getAllByRole("button", { name: "Missed" });
    fireEvent.click(gotButtons[0]);
    fireEvent.click(missedButtons[1]);

    expect(screen.getByText("derivatives: 100%")).toBeTruthy();
    expect(screen.getByText("integrals: 0%")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Save score" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());

    expect(mockRecordDrill).toHaveBeenCalledWith("u1", [deriv], 1, false);
    expect(mockRecordDrill).toHaveBeenCalledWith("u1", [integ, rubric], 0, true);
    expect(mockAddWeaknessLogs).toHaveBeenLastCalledWith(
      expect.objectContaining({ courseId: "c1", entries: [expect.objectContaining({ concept: "Question two" })] })
    );
  });
});

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key: string) => data.get(key) ?? null,
    key: (index: number) => [...data.keys()][index] ?? null,
    removeItem: (key: string) => {
      data.delete(key);
    },
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

describe("PriorityQueue, QuickPaste, and VaultTab cap/snooze", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("localStorage", createMemoryStorage());
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("renders PriorityQueue with due_tomorrow_warning and budget deferral", async () => {
    const files = [
      makeFile({ id: "f1", classId: "c1", topicSlug: "series", materialRole: "worksheets" }),
      makeFile({ id: "f2", classId: "c2", topicSlug: "optics", materialRole: "notes" }),
    ];
    const onDrill = vi.fn();
    render(
      <PriorityQueue
        uid="u1"
        files={files}
        courses={[
          { id: "c1", name: "Calculus" },
          { id: "c2", name: "Physics" },
        ]}
        onDrill={onDrill}
      />
    );

    await screen.findByText("Something else is due tomorrow");
    const budget = screen.getByLabelText("Minutes today") as HTMLInputElement;
    fireEvent.change(budget, { target: { value: "10" } });
    expect(screen.getByText("Deferred by Budget (1)")).toBeTruthy();

    fireEvent.click(screen.getAllByRole("button", { name: "Drill" })[0]);
    expect(onDrill).toHaveBeenCalledWith({ classId: "c1", topicSlug: "series" });
  });

  it("merges topic aliases into localStorage in QuickPaste and strips visuals", async () => {
    const onSave = vi.fn<(draft: VaultDraft) => Promise<boolean>>(async () => true);
    render(
      <QuickPaste
        topics={[{ classId: "c1", slug: "linear-algebra" }]}
        courses={[{ id: "c1", name: "Math" }]}
        onSave={onSave}
      />
    );

    fireEvent.change(screen.getByLabelText("Class"), { target: { value: "c1" } });
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Midterm 2025" } });
    fireEvent.change(screen.getByLabelText("Topic"), { target: { value: "LA" } });
    fireEvent.click(screen.getByRole("button", { name: "linear-algebra" }));

    expect(JSON.parse(localStorage.getItem("cadence.vault.aliases") ?? "{}")).toEqual({
      la: "linear-algebra",
    });

    fireEvent.change(screen.getByLabelText("Text"), {
      target: { value: "![plot](data:image/png;base64,AAAA)\nSolve Ax=b" },
    });
    expect(screen.getByText(/visual\(s\) stripped/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save to vault" }));

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    const draft = onSave.mock.calls[0][0];
    expect(draft.materialRole).toBe("past_papers");
    expect(draft.topic).toBe("linear-algebra");
    expect(draft.text).toBe("Solve Ax=b");
    expect(draft.visualRefs).toHaveLength(1);
  });

  it("opens triage drawer when No Class cap blocks save and supports 24h snooze", async () => {
    const unassigned = Array.from({ length: 15 }, (_, i) =>
      makeFile({ id: `u_${i}`, title: `Loose ${i}`, classId: "unassigned", topicSlug: "general" })
    );
    mockFetchClassFiles.mockImplementation(async (_uid: string, classId: string) => ({
      ok: true as const,
      value: classId === "unassigned" ? unassigned : [],
    }));
    mockSaveVaultItems
      .mockResolvedValueOnce({
        ok: true,
        value: { addedCount: 0, updatedCount: 0, skippedDuplicates: 0, blockedByBacklog: 1 },
      })
      .mockResolvedValueOnce({
        ok: true,
        value: { addedCount: 1, updatedCount: 0, skippedDuplicates: 0, blockedByBacklog: 0 },
      });

    render(<VaultTab />);
    await screen.findByText("15 items have no class.");

    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Extra note" } });
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "Some loose text" } });
    fireEvent.click(screen.getByRole("button", { name: "Save to vault" }));

    const dialog = await screen.findByRole("dialog", { name: "Triage No Class" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Snooze limit for 24 hours" }));
    expect(Number(localStorage.getItem("cadence.vault.snoozeUntil"))).toBeGreaterThan(Date.now());

    fireEvent.click(screen.getByRole("button", { name: "Save to vault" }));
    await waitFor(() => expect(mockSaveVaultItems).toHaveBeenCalledTimes(2));
    expect(mockSaveVaultItems.mock.calls[1][2]).toBe(true);
  });
});
