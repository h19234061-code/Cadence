"use client";

import Link from "next/link";
import { useState } from "react";
import { extractPages } from "@/features/vault/extract";
import { saveVaultItems } from "@/features/vault/repository";
import { suggestMaterialRole } from "@/features/vault/roles";
import { approveScan, setHidden, useMissing, type MissingItem } from "@/lib/missingFiles";

const BUTTON = "rounded-lg border border-[#27272A] px-3 py-2 text-xs text-zinc-200 hover:bg-[#18181B] disabled:opacity-50";

interface Props {
  uid: string;
  courseId: string;
  /** Classroom sources already in this class, so a file added on any device drops off. */
  savedSources: Set<string>;
  onAdded: () => void;
}

/** What Sync couldn't save for this class, so "ready" never hides missing material. */
export default function MissingFiles({ uid, courseId, savedSources, onAdded }: Props) {
  const record = useMissing(uid, courseId);
  const [open, setOpen] = useState("");
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!record) {
    return (
      <p className="text-xs text-amber-200">
        This device can’t tell yet if files are missing. <Link href="/" className="underline">Tap Sync</Link> once.
      </p>
    );
  }
  const unsaved = record.items.filter((i) => !savedSources.has(`classroom-file:${i.id}`));
  const items = unsaved.filter((i) => !record.hidden.includes(i.id));
  const hidden = unsaved.length - items.length;
  const hide = (id: string) => setHidden(uid, courseId, [...record.hidden, id]);

  const add = async (item: MissingItem, read: () => Promise<string>) => {
    setBusy(true);
    setError("");
    try {
      const text = (await read()).trim();
      if (!text) throw new Error("There’s no text to save.");
      const result = await saveVaultItems(uid, [
        {
          title: item.name, text, classId: courseId, topic: "Unsorted", sourceType: "notes",
          materialRole: suggestMaterialRole(item.name), visualRefs: [], schedule: null, scope: "",
          externalSourceId: `classroom-file:${item.id}`,
        },
      ]);
      if (!result.ok) throw new Error(result.error.message);
      hide(item.id);
      setOpen("");
      setPasted("");
      onAdded();
    } catch (err) {
      setError(err instanceof Error ? err.message : "It couldn’t be saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 rounded-xl border border-[#27272A] bg-[#111114] p-4">
      <p className={`text-sm ${items.length || record.incomplete ? "text-amber-200" : "text-zinc-300"}`}>
        {items.length
          ? `${items.length} class ${items.length === 1 ? "item is" : "items are"} missing from your study material.`
          : "No missing files left on the list."}
      </p>
      <p className="text-xs text-zinc-400">
        Last checked {new Date(record.at).toLocaleDateString()}.
        {record.incomplete && " Some Classroom posts didn’t load, so Sync again."}
      </p>
      {items.length > 0 && (
        <details>
          <summary className="text-xs text-zinc-200">Show and add them</summary>
          {items.map((item) => (
            <div key={item.id} className="mt-3 space-y-2">
              <p className="break-words text-sm text-zinc-100">{item.name}</p>
              <p className="text-xs text-zinc-400">{item.why}</p>
              <div className="flex flex-wrap gap-2">
                <button className={BUTTON} disabled={busy} onClick={() => { setOpen(open === item.id ? "" : item.id); setPasted(""); setError(""); }}>
                  Add it
                </button>
                {item.scan && !record.approved.includes(item.id) && (
                  <button className={BUTTON} disabled={busy} onClick={() => approveScan(uid, courseId, item.id)}>
                    Let AI read it
                  </button>
                )}
                <button className={BUTTON} disabled={busy} onClick={() => hide(item.id)}>Don’t need it</button>
              </div>
              {item.scan && record.approved.includes(item.id) && (
                <p className="text-xs text-zinc-300">Approved. At your next Sync, Google’s AI reads it with your key.</p>
              )}
              {open === item.id && (
                <>
                  <textarea
                    aria-label={`Text of ${item.name}`}
                    className="w-full rounded-lg border border-[#27272A] bg-[#09090B] p-2 text-sm text-zinc-100"
                    rows={4}
                    placeholder="Paste its text here"
                    value={pasted}
                    onChange={(e) => setPasted(e.target.value)}
                  />
                  <button className={BUTTON} disabled={busy || !pasted.trim()} onClick={() => void add(item, async () => pasted)}>
                    Save text
                  </button>
                  <input
                    type="file"
                    aria-label={`Choose a file for ${item.name}`}
                    className="block text-xs text-zinc-400"
                    accept=".pdf,.pptx,.ppsx,.docx,.txt,.md"
                    disabled={busy}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) void add(item, async () => (await extractPages(file)).join("\n"));
                    }}
                  />
                  {error && <p role="alert" className="text-xs text-amber-200">{error}</p>}
                </>
              )}
            </div>
          ))}
        </details>
      )}
      {hidden > 0 && (
        <button className="text-xs text-zinc-400 underline" onClick={() => setHidden(uid, courseId, [])}>
          Show {hidden} you hid or added
        </button>
      )}
    </div>
  );
}
