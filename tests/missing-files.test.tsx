// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import MissingFiles from "@/app/study/MissingFiles";
import { saveMissing } from "@/lib/missingFiles";

const save = vi.hoisted(() => vi.fn());
vi.mock("@/features/vault/repository", () => ({ saveVaultItems: save }));

beforeEach(() => {
  // Node 25 has its own localStorage that hides jsdom's.
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
  save.mockReset().mockResolvedValue({ ok: true, value: {} });
});
afterEach(cleanup);

const show = (saved: string[] = []) =>
  render(<MissingFiles uid="u" courseId="c" savedSources={new Set(saved)} onAdded={() => {}} />);

it("asks for a Sync when this device has no record", () => {
  show();
  expect(screen.getByText(/can’t tell yet/)).toBeTruthy();
});

it("saves pasted text and takes the file off the list", async () => {
  saveMissing("u", "c", [{ id: "f1", name: "Scan.pdf", why: "no text found" }], false);
  show();
  fireEvent.click(screen.getByText("Add it"));
  fireEvent.change(screen.getByLabelText("Text of Scan.pdf"), { target: { value: "Alkanes" } });
  fireEvent.click(screen.getByText("Save text"));
  await waitFor(() => expect(screen.getByText("No missing files left on the list.")).toBeTruthy());
  expect(save.mock.calls[0][1][0]).toMatchObject({ title: "Scan.pdf", text: "Alkanes", externalSourceId: "classroom-file:f1" });
});

it("leaves out files already in the class", () => {
  saveMissing("u", "c", [{ id: "f1", name: "Scan.pdf", why: "x" }], false);
  show(["classroom-file:f1"]);
  expect(screen.queryByText("Scan.pdf")).toBeNull();
});
