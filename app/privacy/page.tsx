import Link from "next/link";

export const metadata = {
  title: "Privacy | Cadence",
};

const sections = [
  {
    title: "What Cadence reads from Google",
    body: "When you tap Sync, Cadence reads your upcoming Google Calendar events (up to about six months ahead), plus your Google Classroom classes, assignments, class materials and announcements (class materials and exam-related announcements are saved to your Vault). Cadence also asks for read access to Google Drive. It uses it to open files attached to your class materials and match them to your study guides: their text is sent to Gemini with your key, and matched text is saved to your account. It can only read them. It never changes, creates, or deletes anything in your Google account.",
  },
  {
    title: "What Cadence stores",
    body: "Your classes, deadlines, study plan, tutor chats, mistake log, saved materials and cards are saved in Google Firebase (Cloud Firestore) under your account, with a copy kept in this browser so it works offline until you sign out. Small request-limit counters (counts and time windows) are stored separately to enforce AI limits. Security rules restrict each person to their own data in Cadence's known collections.",
  },
  {
    title: "The AI tutor",
    body: "Messages, notes, and files you send to the tutor go to Google's Gemini service using your own Gemini key, and the reply comes back to you. Your key is kept unencrypted in your browser tab until you close it or sign out, and passed through Cadence\'s server to Google with each request without being stored. Cadence is only for invited accounts, and Cadence keeps a count of your AI requests to limit them. Cadence does not keep your messages on its own server, but your chat history is saved to your account so you can pick up later. Google's own terms and privacy policy apply to Gemini, and prompts sent with a free key may be used by Google to improve its products, so don't send anything private. Google may also require you to be 18 or older to create a key.",
  },
  {
    title: "What Cadence doesn't do",
    body: "It has no ads, it doesn't sell or share your data, and it doesn't include analytics or tracking tools. Like any website, the company that hosts it may keep basic request logs.",
  },
  {
    title: "Your choices",
    body: "In Settings, \"Delete my data\" erases everything Cadence stores about you and removes your sign-in. You can also take back Cadence's access to your Google account at any time at myaccount.google.com/permissions.",
  },
  {
    title: "Questions",
    body: "Use \"Send feedback\" in Settings and you'll reach the person who runs this app.",
  },
];

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div className="border-b border-[#27272A] pb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">Privacy</h1>
        <p className="mt-1 text-sm text-zinc-400">
          Cadence is a study planner. Here is what it does with your information, in plain words.
        </p>
      </div>

      {sections.map((section) => (
        <section key={section.title}>
          <h2 className="text-sm font-semibold text-white">{section.title}</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-zinc-400">{section.body}</p>
        </section>
      ))}

      <p className="border-t border-[#27272A] pt-5 text-xs text-zinc-500">
        Last updated December 2026.{" "}
        <Link href="/settings" className="text-zinc-300 underline underline-offset-4 hover:text-white">
          Back to Settings
        </Link>
      </p>
    </div>
  );
}
