import { ExternalLink } from "lucide-react";

const STEPS: Array<{ title: string; body: React.ReactNode }> = [
  {
    title: "Use a personal Google account",
    body: (
      <>
        Any Gmail works, and it doesn&rsquo;t have to be the one you use for Cadence.
        School accounts often have this turned off, so if yours does, switch to a
        personal one.
      </>
    ),
  },
  {
    title: "Open Google AI Studio",
    body: (
      <>
        Go to{" "}
        <a
          href="https://aistudio.google.com/apikey"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-white underline decoration-zinc-600 underline-offset-4 hover:decoration-zinc-300"
        >
          aistudio.google.com/apikey
          <ExternalLink className="h-3 w-3 text-zinc-400" />
        </a>{" "}
        and sign in. If Google asks you to accept terms, accept them.
      </>
    ),
  },
  {
    title: "Create the key",
    body: (
      <>
        Tap <span className="text-zinc-100">Create API key</span>. If it asks you to pick a
        project, choose the option to create a new one, or the default.
      </>
    ),
  },
  {
    title: "Copy the whole key",
    body: (
      <>
        It&rsquo;s one long string of letters and numbers, usually starting with{" "}
        <span className="font-mono text-zinc-100">AIza</span>. Tap the copy icon next to it
        so you don&rsquo;t miss any characters.
      </>
    ),
  },
  {
    title: "Paste it into Cadence",
    body: <>Come back to this page, paste the key into the box, and tap Save key.</>,
  },
];

export function GeminiKeySteps() {
  return (
    <div>
      <ol className="space-y-3.5">
        {STEPS.map((step, index) => (
          <li key={step.title} className="flex gap-3">
            <span className="mt-0.5 w-4 shrink-0 text-sm text-zinc-500">{index + 1}.</span>
            <div className="min-w-0">
              <p className="text-sm font-medium text-zinc-100">{step.title}</p>
              <p className="mt-0.5 text-sm leading-relaxed text-zinc-400">{step.body}</p>
            </div>
          </li>
        ))}
      </ol>

      <div className="mt-5 space-y-2 border-t border-[#27272A] pt-4 text-xs leading-relaxed text-zinc-500">
        <p>
          Free keys have a daily limit. If the tutor says you&rsquo;ve hit it, wait a bit
          and try again.
        </p>
        <p>
          Keep your key private. If you share it by accident, delete it in AI Studio and
          make a new one. Google may also require you to be 18 or older to create a key.
        </p>
      </div>
    </div>
  );
}
