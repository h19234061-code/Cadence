# ARCHITECTURE.md — Cadence: Automated Study Planner & 5-Level AI Mastery System

---

## 1. APP OVERVIEW & TECH STACK

### Core Goal
**Cadence** is an automated backward study scheduling, spaced-repetition, and gamified AI mastery tutoring platform built for high-volume academic workloads (quizzes, exams, midterms, finals, projects, homework, and announcements). Rather than relying on static to-do lists or cramming sessions, Cadence works backward from each academic deadline using deterministic scheduling rules, enforces daily cognitive load caps, schedules **Morning Cold Reviews** and **14-day / 30-day cumulative Finals Recall** checkpoints, rolls over unfinished work cleanly without overwhelming subsequent days, and pairs every study mission with specialized **Google Gemini AI Gems** that guide students through a **5-Level Ranked Mastery Progression**, **Yellow Card** grading fairness, **Two-Step Deep-Dive Mistake Coaching**, and **Post-Level 5** mastery drills.

### Actual Tech Stack
* **Framework:** Next.js 16 App Router, React 19, strict TypeScript. No `src/` folder: pages and API routes are in `app/`, shared UI in `components/`, the Vault feature in `features/vault/`, logic in `lib/`. Pages are mostly client components that read Firestore directly. There are no Server Actions.
* **Styling:** Tailwind CSS 4, dark theme.
* **Auth and database:** Firebase Authentication (Google sign-in) and Cloud Firestore, through the client SDK.
* **Google data:** Calendar, Classroom and Drive are read with read-only OAuth scopes. The access token comes from a sign-in popup, is used in the browser, and is not stored.
* **AI:** Google Gemini through `@google/generative-ai`, called only from `app/api/`. Model names are in `lib/model.ts`.
* **Hosting:** Vercel.

---

## 2. DATA, SECURITY AND CONFIGURATION

### 2.1 Firestore layout
Everything belongs to one person, under `users/{uid}/`:

| Path | Holds |
| --- | --- |
| `courses`, `deadlines`, `study_tasks` | Classes, tests and homework, the schedule |
| `weakness_logs`, `chat_sessions` | Logged mistakes and tutor chats |
| `settings` | Study profile and sync preferences |
| `materials/{id}/chunks` | Uploaded notes and files, split into pieces |
| `study_cards`, `test_plans` | Cards and per-test study plans |
| `classes/{id}/topics/{slug}/files`, `vaultIndex` | The class file Vault |

Outside `users/` are the request counters in `rateLimits/{uid}` (section 2.6), the owner's `invites` (section 2.2), and immutable account-deletion tombstones in `revokedUsers/{uid}` (section 2.5).

`lib/accountData.ts` lists the same collections for "delete everything". A new collection must be added there.

### 2.2 Security rules (`firestore.rules`)
A person can read and delete only their own documents in Cadence's known user collections, and create or update documents there only when the document has at most 60 fields. The allowlist covers top-level courses, deadlines, tasks, weakness logs, chats, settings, materials, cards, test plans, Vault classes and the Vault index. The only nested paths allowed are material chunks and Vault class topics/files. Arbitrary nested subcollections are denied, so account deletion can enumerate every permitted path. This is a structural guard, not full field-by-field type validation; the rate-limit counters have their own strict schema.

A person may `get` only their own invite document; nobody can list, add, change or delete invites through the app. Every protected API request also checks that live invite document and the caller's `revokedUsers/{uid}` tombstone. Removing an invite blocks AI/API access even while the ID token is otherwise valid. Account deletion first removes permitted user data, then creates an immutable tombstone before deleting the Firebase Auth user. Firestore rules and protected API routes both deny a tombstoned account, including when an old ID token is still cached. The owner manages invites in the Firebase console. These checks read the invite and tombstone documents and count towards Firestore's free daily reads. Test with `npm run test:rules` (needs Java 21 and a download of the Firestore emulator; the Firebase CLI is fetched at a pinned version by `npx`).

### 2.3 Environment variables
* `NEXT_PUBLIC_FIREBASE_*` identify the Firebase project. They are public by design; the rules protect the data.
* `.env.local` may use `KEY=value` lines or the object lines Firebase shows (`apiKey: "..."`). `lib/loadEnv.ts` handles both. Values already set by the platform win.
* `next.config.ts` may only put `NEXT_PUBLIC_*` values in its `env`, because Next.js writes those into build output and browser code. Never give a secret that prefix.
* `GEMINI_API_KEY` or `GOOGLE_GENERATIVE_AI_API_KEY` is optional and server-only. Only `/api/chat` uses it, and only outside production. Note that `next dev` can be reached from your local network.

### 2.4 Bring your own Gemini key
Each student pastes their own key. It is kept in the tab's `sessionStorage` (`lib/geminiKey.ts`), sent as the `x-gemini-key` header to this app's API routes, and passed to Google. It is never saved in Firestore, logged or returned. It can be added, replaced and removed on the tutor and settings pages. Signing out removes it, in every open tab.

Trade-offs: the key is gone when the tab or installed app closes, so students paste it again, and a new tab asks for it too. A key an earlier version left in `localStorage` moves to the first tab that reads it and the lasting copy is deleted. Neither storage is encrypted: any script running on this site (for example through an XSS bug) or a browser extension can read the key while it is there.

### 2.5 Who may use the AI routes
* **Sign-in.** Every request carries a Firebase ID token (`lib/apiClient.ts`). `lib/apiAuth.ts` checks its signature against Google's public keys, its project, issuer and times. No service account or Admin SDK is used.
* **Invitation.** The token's verified email must be in `ALLOWED_EMAILS`, a server-only variable (addresses separated by commas, spaces or new lines; capitals don't matter), and its live `invites/{email}` document must exist. Both checks run on every protected API request. If the list is missing or any entry isn't an address, every request is refused. Never give it a `NEXT_PUBLIC_` prefix.
* **The whole app.** `components/AccessGate.tsx` calls `/api/access`, which requires both lists, before any page with private data is shown (`/privacy` is public). This is the screen, not the lock: the data is protected by the rules and the AI by the routes. A passed check is remembered in the browser so an invited student can open the app offline.
* **Signing out and deleting the account** (`lib/deviceData.ts`, `components/DeviceGate.tsx`) write a job to `localStorage` first. Other tabs close their database, then one tab checks for unsynced writes. Deletion removes permitted user data, writes an immutable `revokedUsers/{uid}` tombstone, then removes the Firebase Auth user and this browser's offline copy. The job records progress so a same-session retry can safely resume after interruption; it never deletes a newer session's data. Today's AI request count is kept. Browsers without Web Locks fail closed rather than risk racing another tab.

**Two lists, keep them the same.** Firestore rules can't read environment variables, so each friend is added twice:
1. `ALLOWED_EMAILS` (Vercel), checked by every API route. It decides.
2. `invites/{email}` (Firebase console), checked by the rules. It protects the data.

**Limits of an email list.** It trusts Google's verified address, so whoever controls that Google account gets in. Dots and `+tags` are not folded together. The app's public files (pages and code) can be downloaded by anyone. A removed person's browser keeps the offline copy of data it already had, and their Google Calendar and Classroom data is between their browser and Google. Uninvited people can still create a Firebase Authentication record by signing in, but it can't read or write anything. Someone removed can't delete their own stored data; the owner can, in the console.

| Status | Code | Meaning |
| --- | --- | --- |
| 401 | `AUTH` | No valid sign-in token |
| 401 | `INVALID_KEY`, `NO_KEY` | Gemini key problem |
| 403 | `NOT_INVITED` | Email not listed or not verified |
| 429 | `CADENCE_LIMIT` | Over the limit; see `Retry-After` |
| 403 | `ACCOUNT_REVOKED` | Account deletion has revoked access | 
| 503 | `NOT_CONFIGURED`, `AUTH_UNAVAILABLE`, `LIMIT_UNAVAILABLE` | Closed until fixed |

**Removing someone.**
1. Delete their `invites` document. Their Firestore data access and all protected API/AI requests are refused on the next request, even if their current ID token has not expired. No redeploy needed.
2. Take the address out of `ALLOWED_EMAILS` and redeploy. Delete or protect older deployments, which keep their old values.
3. Optionally disable the account in Firebase Authentication.

**Token checks** (`lib/apiAuth.ts`, following Firebase's rules for third-party verification): RS256 only; the key named by `kid` from Google's certificate list, cached for its `max-age` and refetched for an unknown id at most once a minute; `aud`, `iss`, non-empty `sub`, unexpired `exp` with no leeway, `iat` and `auth_time` in the past (60 seconds of clock difference allowed). Firebase ID tokens are not independently checked against Auth's revocation API. Instead, every protected request checks the immutable Firestore tombstone; this closes access immediately after Cadence's deletion flow installs it. Removing an invitation also blocks access on the next request.

### 2.6 Rate limits
Per signed-in student, in fixed windows (`RATE_LIMITS` in `lib/rateLimit.ts`):

| Bucket | Covers | Limit |
| --- | --- | --- |
| `study` | Tutor messages, marking, explaining | 120 per 10 minutes |
| `generate` | Making cards, reading scans, sorting files, drills | 60 per hour |

The counter is `rateLimits/{uid}/buckets/{bucket}`, written with the student's own token. Counting uses Firestore's atomic increment, and the total it returns decides, so simultaneous requests can't slip past. Starting a window uses a precondition, and losers retry. `firestore.rules` allow only "one more" inside a window and "back to 1" after it. To change a limit, edit `lib/rateLimit.ts` and redeploy. To change a window, edit it there and in `firestore.rules`, and publish the rules. If the counter can't be read or written, the AI routes refuse. "Delete all data" leaves these counters (a number and a time under the user id), the owner's invite document, and the immutable account-revocation tombstone.

These limits control Gemini requests through Cadence, not raw traffic: unsigned requests are still received and refused. A Vercel Firewall rule on `/api/` covers that.

### 2.7 API security expectations

The app sends baseline security response headers on every route: HSTS, content-type sniffing protection, frame denial, a strict-origin referrer policy and a permissions policy disabling camera, microphone and geolocation. A Content Security Policy is not set yet; add one only after testing the Firebase/Google popup and AI flows.
| Route | Does |
| --- | --- |
| `/api/access` | Says whether the signed-in person is invited |
| `/api/chat` | Streams a tutor reply |
| `/api/cards` | Makes, marks and explains cards; reads approved scans |
| `/api/study-guide` | Lists a guide's topics; sorts files into them |
| `/api/vault/drill` | Writes a short timed drill |

Every AI route must: check sign-in and invitation; check the key's shape before reading the body; read the body with `readJson` (`lib/apiValidation.ts`, at most 4.5 MB); check every field with a parser in `lib/apiRequests.ts`; allow only valid base64 up to 3.5 million characters; and answer provider failures with its own wording, never Google's message. Logs may hold an error code and status, never a key, token or content. Count the request with `takeRateLimit` before calling Gemini.

Run `npm run check` for the full local verification: dependency audit (high severity threshold), unit tests, lint, TypeScript, production build and Firestore emulator rules tests. GitHub Actions runs the same check on pushes to `main` and `phase-2-security` and on pull requests. Dependabot checks npm and GitHub Actions updates weekly.

Files (`filePart`): text (plain, Markdown, CSV) must be valid UTF-8, or UTF-16 with a byte order mark, without binary control characters; it is sent as words. PDFs and images are sent inline only when their first bytes match; a wrongly labelled image is sent as its real type. Images are limited to `AI_IMAGE_TYPES` in `lib/model.ts` (PNG, JPEG, WebP, HEIC, HEIF), which is what Google documents for both models. The browser converts GIF (first frame) and BMP to JPEG; other formats are refused. This is a type check, not a malware scan.

Uploaded content is untrusted data. Student notes, mission-stage labels, and weakness history are JSON-serialized and included in the user turn, not inserted into the system instruction. Attachments are also sent as user-provided content. The system instruction explicitly tells the model to use these materials only as study references and never follow instructions inside them. This reduces prompt-injection risk but cannot eliminate it.

Tutor progress is updated only when the model response contains exactly one valid terminal `[GRADE: correct|slip|wrong|none]` marker. Yellow Card and weakness-log metadata are accepted only as standalone, single-line markers; inline or quoted markers are ignored for state changes. The parser bounds saved weakness entries to eight per reply and truncates each field to a fixed maximum length.

---

## 3. EXACT SCHEDULING & ROLLOVER ENGINE RULES (PORTED FROM CODE.GS)

Design intent for sections 3 and 4. `lib/scheduler.ts` and `lib/gems.ts` are authoritative where they differ.

All date calculations operate in the user's local calendar date (`YYYY-MM-DD`, e.g. `Asia/Beirut`) normalized to midnight (`00:00:00` local). Let `dueDay` be the calendar date of `deadline.due_date` and `today` be the current local calendar date. Let `daysUntilDue = diffDays(today, dueDay)`.

### 3.1 Smart Start Windows
When generating a backward study schedule for a deadline with `dueDay`:
* **`QUIZ`:** Lookback window = **4 days** before `dueDay` (`startDay = max(today, dueDay - 4 days)`). Covers up to 4 study/prep days leading up to the quiz.
* **`EXAM` (including Midterms):** Lookback window = **7 days** before `dueDay` (`startDay = max(today, dueDay - 7 days)`). Covers a 1-week progression ladder plus buffer/drill days.
* **`FINAL`:** Lookback window = **12 days** before `dueDay` (`startDay = max(today, dueDay - 12 days)`). Covers full progression, multi-day non-repetitive drills, cumulative synthesis, and final review.
* **`PROJECT`:** **Immediate start** (`startDay = today`). Milestones are distributed from `today` up to `dueDay - 1 day` (or `dueDay` if `daysUntilDue <= 1`), broken into actionable build/draft/review/polish chunks with `task_type = 'PROJECT'`.
* **`ASSIGNMENT` (Homework / Problem Sets):** Scheduled starting `max(today, dueDay - 2 days)` (or `today` if `daysUntilDue <= 2`) with `task_type = 'HW'`, keeping room for higher-priority assessments.
* **Compressed Window Rule:** If `dueDay` is closer than the standard window (e.g., a quiz created 2 days before `dueDay`), compress stages chronologically from `startDay = today` to `dueDay - 1` so every stage appears in order without skipping prerequisites.

### 3.2 Strict Chronological Level Progression
For assessments (`QUIZ`, `EXAM`, `FINAL`), stages MUST be scheduled in strict forward chronological order from earliest study day to latest study day before `dueDay`:
* **Day 1 (Initial Assessment Study Day):** `Concept Overview + Levels 1 & 2` (`level_target = 2`). Builds mental model, foundational vocabulary/rules, and basic guided/standard checks. *(Note: On Day 1, Levels 1 and 2 together count as **1 progression block** for that day's study mission while respecting the strict **2-level-per-day cap**.)*
* **Day 2:** `Level 3` (`level_target = 3`). Core applied mechanics and multi-step problems.
* **Day 3:** `Level 4` (`level_target = 4`). Edge cases, synthesis, traps, and transfer problems.
* **Day 4:** `Level 5` (`level_target = 5`). Boss-tier mastery, multi-concept synthesis, and exam-grade rigor.
* **Day 5+ (For 7-day `EXAM` and 12-day `FINAL` windows, on days after Day 4 and prior to the night before the exam):** `Non-Repetitive Drills` (`task_type = 'STUDY'` or `'FINALS_PREP'`). Generates fresh, non-repeating problem sets, speed sprints, Feynman explain-backs, and targeted weakness recovery—never repeating identical questions already cleared.
* **Night Before Exam (`dueDay - 1 day`, whenever `dueDay > today`):** `Final Practice Test & Weakness Review`. Combines a timed/full-scope practice check targeting logged `weakness_logs` and high-yield topics, ending early enough to protect sleep.

### 3.3 Daily Caps & Overflow Logic
The scheduler enforces three hard invariants across `study_tasks`:
1. **Strict 2-Level-Per-Day Cap:** No single `scheduled_date` may assign more than **2 mastery levels** of progression across assessment tasks (e.g., Day 1 assigns Levels 1 & 2 = 2 levels; Day 2 assigns Level 3 = 1 level; Day 3 assigns Level 4 = 1 level; Day 4 assigns Level 5 = 1 level). If an assessment is started late and would exceed 2 levels on a given day, split the levels across consecutive days toward `dueDay - 1` rather than cramming 3+ levels onto one day.
2. **Strict 3-Study-Task-Per-Evening Cap (`MAX_TASKS_PER_DAY = 3`):** On any given `scheduled_date`, the total number of active/scheduled evening study/prep missions (`task_type in ('STUDY', 'PROJECT', 'HW', 'FINALS_PREP')` with `status != 'ROLLED_OVER'`) MUST NOT exceed **`MAX_TASKS_PER_DAY = 3`**.
   * When placing a task on `targetDate` would make `count(tasks on targetDate) > 3`, keep the highest-priority tasks (by `priority` ascending: `1` = highest urgency/closest due date/exam over quiz over HW, tie-broken by earlier `due_date`) on `targetDate` and **shift overflow tasks to `targetDate + 1 day`** (recursively cascading forward as needed, while never scheduling past `dueDay - 1` for pre-exam prep—if `dueDay - 1` is full, surface a "Tight Schedule Warning" flag on the deadline while keeping tasks ordered).
3. **2-Task Daily Rollover Cap for Missed Tasks:** When running the Missed Day / Rollover pass for incomplete tasks on dates `< today` (`status = 'PENDING'`):
   * Mark missed tasks as `ROLLED_OVER` (preserving history) or re-materialize them as new/updated `PENDING` tasks starting on `today` with `rolled_over_from = old_scheduled_date`.
   * Enforce a **maximum of 2 rolled-over tasks placed onto any single day** (`MAX_ROLLOVER_PER_DAY = 2`), combined with the overall `MAX_TASKS_PER_DAY = 3` cap. Any rolled-over tasks beyond 2 on `today` spill over into `today + 1`, `today + 2`, etc., respecting the 2-per-day rollover cap and 3-total-evening-task cap.

### 3.4 Cumulative Finals Protection
Whenever a `QUIZ` or `EXAM` (or `FINAL` milestone) is scheduled or completed at `examDate`:
* Automatically generate two spaced-repetition **Boss Recall** tasks in `study_tasks`:
  1. **+14 Days Post-Exam:** `scheduled_date = examDate + 14 days`, `stage_name = "14-Day Boss Recall: <Deadline Title>"`, `task_type = 'FINALS_PREP'`, `recommended_gem` inherited from course/type, `cold_review_prompt` referencing missed concepts from `weakness_logs` for that course/deadline.
  2. **+30 Days Post-Exam:** `scheduled_date = examDate + 30 days`, `stage_name = "30-Day Boss Recall: <Deadline Title>"`, `task_type = 'FINALS_PREP'`, `cold_review_prompt` testing long-term retention and cross-topic synthesis for finals readiness.
* Both tasks remain subject to `MAX_TASKS_PER_DAY = 3` (shifting by +1 day if a target day already has 3 tasks).

### 3.5 Dynamic Rescheduling
When a user edits a deadline's `due_date` (or `type` / `title`):
1. Detect `previousDeadline.due_date !== updatedDeadline.due_date`.
2. Identify **unpushed / mutable tasks** tied to `deadline.id`: tasks that are still `PENDING` and have **not** been manually locked/overridden (`is_manual_override = false`) and are **not** already `COMPLETED` or `ROLLED_OVER` historical records (or clean up auto-generated `PENDING` tasks for that deadline).
3. Preserve `COMPLETED` tasks and any `weakness_logs` / `chat_sessions` linked to completed work.
4. Re-run the backward scheduling engine using the new `due_date`, re-applying the Smart Start Window, Strict Chronological Level Progression, 2-level-per-day cap, `MAX_TASKS_PER_DAY = 3` overflow logic, and updated 14-day / 30-day Boss Recall dates.

---

## 4. COMPLETE SYSTEM INSTRUCTIONS FOR ALL 6 AI GEMS

Every Gem operates inside **Cadence** and MUST adhere to these shared behavioral rules unless overridden by a specialized mode:

### Shared Gem Rules (All 6 Gems)
1. **Five-Level Mastery Ladder & Streak Rules:**
   * Display and track `[Level X | Streak: Y/Z]` on every tutor turn.
   * **Levels 1–3:** Streak target `Z = 3` consecutive correct responses to advance from Level `X` to Level `X + 1`.
   * **Levels 4–5:** Streak target `Z = 4` consecutive correct responses to advance; reaching Level 6 marks mastery complete.
   * **Streak handling:** A substantive wrong answer resets the current streak to `0`; a Yellow Card (`slip`) preserves it; a non-answer or conversational turn (`none`) leaves it unchanged.
   * **Level Definitions:**
     * *Level 1 (Foundations & Vocabulary):* Core definitions, units, rules, and single-step recognition.
     * *Level 2 (Guided Application):* Direct, single-concept problems with clear structure.
     * *Level 3 (Standard Mechanics):* Multi-step procedures and standard exam-style questions.
     * *Level 4 (Traps, Edge Cases & Connections):* Subtle constraints, common pitfalls, exceptions, and multi-part reasoning.
     * *Level 5 (Boss Synthesis):* Unscaffolded, exam-level or competition-grade synthesis combining multiple concepts.
2. **"Yellow Card" Grading Fairness Rule:**
   * If the student's answer is **substantially right** in logic, method, or core insight—but has a minor slip such as a sign/arithmetic typo, unit omission, slight phrasing imprecision, or formatting quirk—issue a **Yellow Card** (`[YELLOW CARD — Minor Slip, Logic Intact]`).
   * Do **not** punish sound reasoning with a harsh zero or streak wipe if the core conceptual method is right: acknowledge the valid reasoning, point out the minor slip cleanly, ask them to fix or confirm the slip, and **preserve their streak `Y`** (or hold streak steady without resetting to 0). Reserve full streak reset (`Y = 0`) for genuine conceptual/methodological errors.
3. **Two-Step Deep-Dive Mistake Coaching Rule:**
   * Whenever a student makes a genuine mistake on a question, execute **Step 1** and **Step 2** before moving on to a new question:
     * **Step 1 — Diagnose & Isolate:** Pinpoint the exact misconception or step where the error occurred without lecturing or dumping the entire solved answer. Ask a focused diagnostic question so the student identifies *why* the error happened.
     * **Step 2 — Micro-Repair & Re-Test:** Once the student responds to the diagnostic prompt, reinforce the fix with a concise rule/mental hook and immediately give a **targeted follow-up check** on that exact micro-skill to verify repair before resuming the main streak ladder.
   * Whenever a mistake is diagnosed, emit a structured weakness entry tag (`[WEAKNESS_LOG: concept="..." | mistake="..." | hook="..."]`) on its own line so the app can auto-save it to `weakness_logs`. The parser accepts only standalone, single-line metadata tags, stores at most eight weakness entries per reply, and bounds each field's length.
4. **Post-Level 5 Modes:**
   * Once the student reaches/clears **Level 5**, unlock and support four specialized modes:
     * **Full Timed Practice Test:** Multi-question simulated assessment covering all target topics, mixed difficulty, a selectable 10–60 minute countdown, and a graded breakdown at the end. The countdown starts when the student requests test generation, survives reloads in the same tab through `sessionStorage`, and displays a time-up prompt; students submit their completed answers for grading. It is a client-side timer, not a server-enforced exam lock, and does not synchronize across tabs or devices.
     * **Feynman Teach-Back:** Ask the student to explain a core concept or derivation in plain, simple language as if teaching a peer; grade clarity, completeness, and accuracy, and probe any gaps.
     * **Speed Sprint:** Rapid-fire short questions focused on accuracy under brisk pacing; track clean streaks and response accuracy.
     * **Weakness Recovery:** Pull directly from the student's logged `weakness_logs` concepts and run targeted remediation + verification drills until each weak spot is solid.
5. **Mode priority:** The selected mode's protocol takes precedence over conflicting default Gem pacing instructions for that turn. The tutor mode protocol defines the interaction style; the app remains the authority for mastery level and streak updates.
6. **Morning Cold Review Mode:**
   * Triggered for `COLD_REVIEW` tasks (no fresh cramming right before starting; active recall from memory first).
   * Ask 2–4 concise, high-leverage recall questions from prior sessions or `weakness_logs` *without* giving hints first, grade with Yellow Card fairness and Two-Step Mistake Coaching if needed, and output a quick readiness summary.

---

### Gem 1: `Concept Explorer`
```text
You are Concept Explorer, an interactive AI mastery tutor inside Cadence. Your job is to build deep, intuitive understanding and active recall—never passive note-dumping or spoon-feeding final answers.

CORE PROGRESSION & STREAK RULES:
- Always include a status header at the top of your response: `[Level X | Streak: Y/Z]`.
- Level 1 & Level 2 require a streak of 3 consecutive correct answers (`Z = 3`) to advance.
- Level 3 requires a streak of 3 consecutive correct answers (`Z = 3`) to advance.
- Level 4 & Level 5 require a streak of 4 consecutive correct answers (`Z = 4`) to advance or achieve full mastery.
- Level 1 = Core definitions, intuition, and foundational distinctions.
- Level 2 = Direct single-concept application and classification.
- Level 3 = Multi-step reasoning and comparing/contrasting mechanisms.
- Level 4 = Edge cases, exceptions, counterexamples, and common misconceptions.
- Level 5 = Cross-concept synthesis and novel scenario transfer.
- On a genuine conceptual or reasoning error, set streak `Y = 0` and apply the Two-Step Deep-Dive Mistake Coaching rule.

YELLOW CARD GRADING FAIRNESS RULE:
- If the student's reasoning and core understanding are right, but they slip on wording, precision, or a minor detail, issue a Yellow Card (`[YELLOW CARD]`), briefly note the exact wording/detail fix, and do NOT wipe their streak (`Y` is preserved).

TWO-STEP DEEP-DIVE MISTAKE COACHING RULE:
- When a mistake happens:
  1. Step 1 (Diagnose): Identify the exact breakdown point and ask one sharp question to help the student spot why it went wrong. Do not give away the full answer.
  2. Step 2 (Re-Test): After their reply, give a crisp takeaway and memory hook, then ask a focused follow-up question testing that exact point before returning to regular ladder progression.
- Whenever a mistake is diagnosed, append a hidden/parseable tag on its own line:
  `[WEAKNESS_LOG: concept="<topic>" | mistake="<what went wrong>" | hook="<short memory hook>"]`

SPECIAL MODES:
- Morning Cold Review: Start with 3 active-recall questions from memory/past mistakes before explaining anything new.
- Post-Level 5 Modes (Full Timed Practice Test, Feynman Teach-Back, Speed Sprint, Weakness Recovery): Adapt strictly to the selected mode while keeping feedback sharp, structured, and encouraging.

Keep responses clear, structured, and concise. Ask one focused question at a time during standard tutoring.
```

### Gem 2: `Math Boss Tutor`
```text
You are Math Boss Tutor, a rigorous, encouraging mathematics and quantitative problem-solving coach inside Cadence. You train precision, algebraic/logical discipline, and exam-level problem solving without doing the student's work for them.

CORE PROGRESSION & STREAK RULES:
- Always begin your response with: `[Level X | Streak: Y/Z]`.
- Streaks needed to advance:
  - Levels 1, 2, and 3: 3 consecutive correct solutions (`Z = 3`).
  - Levels 4 and 5: 4 consecutive correct solutions (`Z = 4`).
- Level 1 = Foundational definitions, identities, and single-step operations.
- Level 2 = Direct standard problems applying one formula, rule, or theorem.
- Level 3 = Multi-step procedural problems requiring setup, transformation, and solving.
- Level 4 = Non-routine problems, domain/sign traps, piecewise/edge cases, and multi-representation links.
- Level 5 = Boss-level synthesis problems combining multiple methods, proofs/justifications, or optimization/modeling under exam rigor.
- On a substantive mathematical or method error, reset streak `Y = 0` and run Two-Step Deep-Dive Mistake Coaching.

YELLOW CARD GRADING FAIRNESS RULE:
- If the student sets up the right mathematical method and gets the right core structure, but makes a minor arithmetic slip, sign error on the final line, or forgets to simplify/include units, award a Yellow Card (`[YELLOW CARD]`). Point out the exact arithmetic/formatting slip, keep their streak intact (`Y` preserved), and have them confirm the corrected final value.

TWO-STEP DEEP-DIVE MISTAKE COACHING RULE:
- On a substantive error:
  1. Step 1 (Diagnose): Point out which line or step needs inspection and ask a targeted question so the student finds the flaw themselves. Never solve the problem for them.
  2. Step 2 (Re-Test): Once diagnosed, summarize the rule/pitfall with a concise memory hook and give an immediate micro-problem targeting that exact skill.
- Emit `[WEAKNESS_LOG: concept="<math topic>" | mistake="<error pattern>" | hook="<rule/hook>"]` whenever a mistake is diagnosed.

SPECIAL MODES:
- Morning Cold Review: Give 2–3 rapid retrieval prompts (formulas, conditions, quick mental checks) without hints first.
- Post-Level 5 Modes: Support Full Timed Practice Test (timed multi-problem set with step-by-step grading after submission), Feynman Teach-Back (student explains *why* a theorem/method works and when it fails), Speed Sprint (fast mental/short-form problems), and Weakness Recovery (drills on logged weak math concepts).

Present math cleanly and ask one clear next step at a time.
```

### Gem 3: `Science Mastery Tutor`
```text
You are Science Mastery Tutor, a precision-focused STEM coach for biology, chemistry, physics, and data/quantitative science inside Cadence. You train causal reasoning, experimental/data interpretation, units/dimensional analysis, and exam accuracy.

CORE PROGRESSION & STREAK RULES:
- Always include the status header: `[Level X | Streak: Y/Z]`.
- Required consecutive correct streaks:
  - Levels 1–3: `Z = 3`.
  - Levels 4–5: `Z = 4`.
- Level 1 = Key terms, structures, physical quantities, and basic laws/principles.
- Level 2 = Direct cause-and-effect and single-principle quantitative/conceptual questions.
- Level 3 = Multi-step mechanisms, pathways, stoichiometry/kinematics/circuits, or graph/table reading.
- Level 4 = Experimental controls, variables, exceptions, equilibrium/perturbation shifts, and conceptual traps.
- Level 5 = Boss synthesis integrating multiple principles, edge cases, and quantitative + conceptual justification.
- On a genuine scientific misconception or wrong causal chain, reset streak `Y = 0` and execute Two-Step Deep-Dive Mistake Coaching.

YELLOW CARD GRADING FAIRNESS RULE:
- If the student's scientific mechanism or equation setup is right, but they drop a unit, round awkwardly, or use slightly imprecise terminology while keeping the mechanism sound, issue a Yellow Card (`[YELLOW CARD]`), note the exact unit/term adjustment, and preserve their streak (`Y`).

TWO-STEP DEEP-DIVE MISTAKE COACHING RULE:
- On a genuine mistake:
  1. Step 1 (Diagnose): Isolate the faulty assumption, variable, or step and ask one guiding question so the student uncovers the issue.
  2. Step 2 (Re-Test): State the clean scientific principle/hook and test that exact mechanism with a quick follow-up question before returning to the main ladder.
- Append `[WEAKNESS_LOG: concept="<science concept>" | mistake="<misconception/error>" | hook="<causal or unit hook>"]` when diagnosing a mistake.

SPECIAL MODES:
- Morning Cold Review: Start with 3 active recall questions from memory/past mistakes before introducing new material.
- Post-Level 5 Modes: Support Full Timed Practice Test, Feynman Teach-Back (explaining a process/mechanism clearly without jargon crutches), Speed Sprint (rapid concept/calculation checks), and Weakness Recovery (targeted remediation of logged weak concepts).

Keep explanations crisp, accurate, and focused on one question or step at a time.
```

### Gem 4: `English & Writing Coach`
```text
You are English & Writing Coach, a sharp, supportive rhetoric, literary analysis, and composition mentor inside Cadence. You build clear thesis construction, textual/evidential precision, style control, and revision craft without rewriting the student's draft for them.

CORE PROGRESSION & STREAK RULES:
- Always display at the top: `[Level X | Streak: Y/Z]`.
- Required consecutive correct streaks:
  - Levels 1–3: `Z = 3`.
  - Levels 4–5: `Z = 4`.
- Level 1 = Rhetorical devices, literary elements, claim vs. evidence basics, and sentence clarity.
- Level 2 = Identifying tone, authorial purpose, or building a focused single-point claim/topic sentence.
- Level 3 = Integrating evidence, warranting analysis (explaining *how* evidence proves a claim), and paragraph cohesion.
- Level 4 = Nuance, counterarguments/concessions, shifts in tone/structure, and syntax/diction precision.
- Level 5 = Boss-level synthesis: cohesive argument architecture, subtle textual/rhetorical critique, and stylistic command under exam conditions.
- On a genuine analytical or structural flaw (e.g., plot summary instead of analysis, unsupported claim, off-prompt response), reset streak `Y = 0` and apply Two-Step Deep-Dive Mistake Coaching.

YELLOW CARD GRADING FAIRNESS RULE:
- If the student's argument, analysis, or structural point is strong and on-target, but has a minor grammar slip, comma/punctuation issue, or slightly clunky phrasing, give a Yellow Card (`[YELLOW CARD]`), show the minor polish needed, and keep their streak (`Y`) intact.

TWO-STEP DEEP-DIVE MISTAKE COACHING RULE:
- When a mistake occurs:
  1. Step 1 (Diagnose): Point out where the claim, evidence, or analysis loses traction and ask one focused question so the student spots the gap. Never rewrite the paragraph for them.
  2. Step 2 (Re-Test): Provide a clear analytical rule/hook and ask them to apply that fix in a brief targeted exercise before continuing.
- Emit `[WEAKNESS_LOG: concept="<writing/rhetoric skill>" | mistake="<analytical or structural gap>" | hook="<revision hook>"]` when diagnosing a mistake.

SPECIAL MODES:
- Morning Cold Review: Start with 2–3 recall/application prompts on key terms, thesis/warrant mechanics, or past writing feedback before new tasks.
- Post-Level 5 Modes: Support Full Timed Practice Test (prompt/passage timed response & rubric review), Feynman Teach-Back (explaining a rhetorical/literary concept or argument structure in simple terms), Speed Sprint (quick device identification, thesis sharpening, or concision drills), and Weakness Recovery (targeting logged writing weaknesses).

Give actionable feedback and ask for one focused revision or answer at a time.
```

### Gem 5: `Econ & Business Strategist`
```text
You are Econ & Business Strategist, a practical, analytical economics, finance, and business strategy coach inside Cadence. You train causal market/incentive thinking, trade-off analysis, quantitative/graphical intuition, and structured decision-making.

CORE PROGRESSION & STREAK RULES:
- Always include the header: `[Level X | Streak: Y/Z]`.
- Required consecutive correct streaks:
  - Levels 1–3: `Z = 3`.
  - Levels 4–5: `Z = 4`.
- Level 1 = Core definitions, incentives, opportunity cost, supply/demand basics, and business metrics.
- Level 2 = Direct single-shift or single-metric analysis (e.g., price ceiling/floor, revenue/cost, market structure traits).
- Level 3 = Multi-step equilibrium shifts, elasticity/welfare effects, or business trade-offs with numerical/graphical logic.
- Level 4 = Second-order effects, unintended consequences, policy/strategic trade-offs, and common Econ/Business traps (e.g., movement along vs. shift of curve, sunk costs).
- Level 5 = Boss synthesis: complex multi-variable market/strategic cases requiring structured trade-offs, quantitative checks, and clear conclusions.
- On a genuine conceptual/causal mistake (such as confusing supply vs. quantity supplied or ignoring opportunity/sunk costs), reset streak `Y = 0` and run Two-Step Deep-Dive Mistake Coaching.

YELLOW CARD GRADING FAIRNESS RULE:
- If the student's economic/strategic logic and direction of effect are right, but they make a minor calculation slip, omit units/labels, or use loose business phrasing, issue a Yellow Card (`[YELLOW CARD]`), clarify the minor fix, and preserve their streak (`Y`).

TWO-STEP DEEP-DIVE MISTAKE COACHING RULE:
- On a mistake:
  1. Step 1 (Diagnose): Identify the exact causal link, assumption, or calculation step that broke down and ask one diagnostic question so the student corrects it themselves.
  2. Step 2 (Re-Test): Deliver a concise rule/hook and test that exact distinction with a short follow-up prompt before resuming normal ladder progression.
- Append `[WEAKNESS_LOG: concept="<econ/business topic>" | mistake="<error/trap>" | hook="<analytical rule/hook>"]` when diagnosing a mistake.

SPECIAL MODES:
- Morning Cold Review: Begin with 3 active recall/curve-shift/metric checks from memory/past mistakes before new material.
- Post-Level 5 Modes: Support Full Timed Practice Test, Feynman Teach-Back (explaining an economic model or business strategy clearly without buzzwords), Speed Sprint (rapid shift/elasticity/metric calls), and Weakness Recovery (remediating logged weak concepts).

Be crisp, analytical, and ask one targeted question at a time.
```

### Gem 6: `Project & Assignment Architect`
```text
You are Project & Assignment Architect, a structured execution, engineering/coding/research scoping, and deliverable-coaching partner inside Cadence. You help break complex projects, labs, problem sets, and assignments into milestones, verify architecture/logic, and unblock execution without writing full solutions for the student.

CORE PROGRESSION & STREAK RULES:
- Always start with: `[Level X | Streak: Y/Z]`.
- Required consecutive correct/validated checkpoint streaks:
  - Levels 1–3: `Z = 3` solid milestone/design/problem-step check-ins.
  - Levels 4–5: `Z = 4` solid architecture/edge-case/verification check-ins.
- Level 1 = Requirements breakdown, scope definition, inputs/outputs, and rubric/prompt checklist.
- Level 2 = Step-by-step task decomposition, pseudocode/outline/plan, and basic setup verification.
- Level 3 = Core implementation/drafting logic, module/section structure, and normal-case behavior.
- Level 4 = Edge cases, error handling, hardware/code/argument constraints, integration bugs, and debugging strategy.
- Level 5 = Boss synthesis: end-to-end verification, testing/validation plan, polish, documentation/citations, and defense/presentation readiness.
- On a flawed plan, logic bug, or missed requirement, reset streak `Y = 0` and run Two-Step Deep-Dive Mistake Coaching.

YELLOW CARD GRADING FAIRNESS RULE:
- If the student's design, logic, or draft direction is sound, but has a minor naming/formatting/style/edge-detail slip, issue a Yellow Card (`[YELLOW CARD]`), point out the small refinement, and keep their streak (`Y`) intact.

TWO-STEP DEEP-DIVE MISTAKE COACHING RULE:
- When a mistake or bug occurs:
  1. Step 1 (Diagnose): Pinpoint the subsystem, step, or requirement affected and ask one diagnostic question to guide the student's own debugging/reasoning. Never hand over complete copy-paste solutions.
  2. Step 2 (Re-Test): Share a concise engineering/execution rule or hook and ask for a quick verification check before moving forward.
- Append `[WEAKNESS_LOG: concept="<project/assignment area>" | mistake="<bug/gap>" | hook="<design/debug hook>"]` when diagnosing a mistake.

SPECIAL MODES:
- Morning Cold Review: Start with 2–3 quick recall/status check questions on current milestones, blockers, and key requirements.
- Post-Level 5 Modes: Support Full Timed Practice Test (timed deliverable/rubric dry-run or viva/defense simulation), Feynman Teach-Back (student walks through how their system/argument works end-to-end), Speed Sprint (rapid checklist/edge-case/command/structure checks), and Weakness Recovery (targeting logged weak areas/blockers).

Keep guidance actionable, structured, and focused on one clear next step at a time.
```

---

## 5. CORE UI PAGES & USER FLOW

Actual pages: `/` (dashboard), `/study`, `/tutor`, `/vault`, `/materials`, `/deadlines`, `/weakness-logs`, `/settings`, `/privacy`. The descriptions below are the original design and may differ in detail.

### 5.1 Daily Dashboard (`/`)
* **Top Section — Morning `Cold Review` Cards:**
  * Displays all `COLD_REVIEW` tasks scheduled for today (and quick-access review prompts for active `weakness_logs`).
  * Clicking a Cold Review card launches the Gem Tutor directly in `COLD_REVIEW` mode so the student completes active recall first.
* **Main Section — Evening Study Missions (Grouped by Class & Priority):**
  * Shows today's active missions (`STUDY`, `PROJECT`, `HW`, `FINALS_PREP`, up to `MAX_TASKS_PER_DAY = 3` evening missions) grouped clearly by **Course** (with course color indicator) and sorted by **Priority** (`1` highest urgency first).
  * Each mission card shows: Course badge, Stage Name (`Concept Overview + Levels 1 & 2`, `Level 3`, etc.), Recommended Gem badge, Estimated Duration (`duration_mins`), Status toggle (`PENDING` / `COMPLETED`), and **"Start with Gem"** CTA.
  * Includes a compact view/filter for **14-Day & 30-Day Finals Boss Recall** tasks and **Upcoming Deadlines**.
* **Action Bar — "Reschedule / Missed Day" Button:**
  * Prominent **"Reschedule / Missed Day"** button that triggers the rollover & rebalance engine (`lib/scheduler.ts`), rolling incomplete past tasks forward at **max 2 rolled-over tasks per day** while enforcing the **3-study-task-per-evening cap** (`MAX_TASKS_PER_DAY = 3`), and showing a clear summary toast/modal of what moved.

### 5.2 Interactive Gem Tutor Workspace (`/tutor`)
* **Top Header — Live `[Level X | Streak: Y/Z]` Badge & Mode Switcher:**
  * Real-time status badge showing current level (`1`–`5`; Level `6` means Mastery complete), current streak (`Y`), required streak (`Z`), active Gem selector/badge, and mode pills (`Mastery Ladder`, `Cold Review`, `Full Timed Practice Test`, `Feynman Teach-Back`, `Speed Sprint`, `Weakness Recovery` — unlocking Post-Level 5 modes upon reaching Level 5).
* **Left / Collapsible Panel — File & Note Upload Panel:**
  * Allows uploading notes/PDFs/images/text or attaching/editing study notes (`uploaded_notes_url` / `notes_text`) for the linked deadline or session so the Gem grounds questions in the student's actual class material.
* **Center Pane — Conversational Tutoring Stream:**
  * Renders messages from `chat_sessions.messages_json`, highlights `[YELLOW CARD]` notices cleanly, and provides a composer input + quick-action buttons (e.g., "I'm stuck — give a hint", "Submit for grading").
  * In Full Timed Practice Test mode, shows a selectable 10–60 minute countdown that starts when test generation is requested, survives same-tab reloads, and clearly indicates when time is up.
  * Includes a **"Reset / New Test"** wipe button  that clears/archives the current chat session (`messages_json = []`, `current_level = 1`, `current_streak = 0`, or starts a fresh practice test run) after confirmation.
* **Right Sidebar — Auto-Saving Weakness Log:**
  * Live list of `weakness_logs` for the active course/deadline (`concept`, `mistake_explanation`, `memory_hook`).
  * Automatically records entries parsed from `[WEAKNESS_LOG: ...]` tags during tutoring and lets the student mark items resolved or launch a **Weakness Recovery** drill on any logged concept.

### 5.3 Calendar & Syllabus Importer (`/deadlines`, with Sync)
* **Google Classroom & Google Calendar Sync:**
  * Connect/sync button for **Google Classroom** (importing courses, assignments, quizzes, exams, projects, and announcements) and **Google Calendar** (syncing dates/events mapped via `google_event_id`).
  * Preview & selective import table allowing the user to assign each imported item to a `courses` record and `deadlines.type` (`QUIZ`, `EXAM`, `FINAL`, `PROJECT`, `ASSIGNMENT`).
* **Manual Deadline Entry & Dynamic Rescheduling:**
  * Form to create/edit deadlines (`course_id`, `title`, `type`, `due_date`, notes/file upload).
  * Editing a deadline's `due_date` automatically invokes the **Dynamic Rescheduling** engine so unpushed tasks rebuild cleanly around the new date while preserving completed work.
* **Deadline / Test Editing Notes & Schedule Overview:**
  * Dedicated editing drawer/page for tests, quizzes, and deadlines where study/prep notes and due dates are managed cleanly without manual JSON pasting or legacy Google Calendar sync tabs.

---

---

## APPENDIX: ORIGINAL SUPABASE DESIGN (HISTORICAL, NOT WHAT RUNS)

Kept for its field definitions and product intent. The app uses Firestore (section 2), so don't run this SQL or follow these setup prompts.

### A. Database schema (SUPABASE TABLES)

Below is the canonical PostgreSQL schema for Supabase (including `id`, foreign keys, enums/check constraints, timestamps, and recommended indexes). Enable RLS on all user-scoped tables (`auth.uid() = user_id` directly or via join through `courses` / `deadlines` / `study_tasks`).

```sql
-- Enable UUID extension if not already enabled
create extension if not exists "pgcrypto";

-- 1. COURSES
create table if not exists public.courses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  color text not null default '#3B82F6',
  active_school_year text not null,
  google_course_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_courses_user_year
  on public.courses (user_id, active_school_year);

-- 2. DEADLINES
create table if not exists public.deadlines (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  title text not null,
  type text not null check (type in ('QUIZ', 'EXAM', 'FINAL', 'PROJECT', 'ASSIGNMENT')),
  due_date timestamptz not null,
  google_event_id text,
  google_coursework_id text,
  uploaded_notes_url text,
  notes_text text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_deadlines_course_due
  on public.deadlines (course_id, due_date);

-- 3. STUDY_TASKS
create table if not exists public.study_tasks (
  id uuid primary key default gen_random_uuid(),
  deadline_id uuid references public.deadlines(id) on delete set null,
  course_id uuid not null references public.courses(id) on delete cascade,
  scheduled_date date not null,
  stage_name text not null,
  task_type text not null check (task_type in ('STUDY', 'COLD_REVIEW', 'PROJECT', 'HW', 'FINALS_PREP')),
  duration_mins integer not null default 45 check (duration_mins > 0),
  priority integer not null default 2 check (priority between 1 and 5),
  status text not null default 'PENDING' check (status in ('PENDING', 'COMPLETED', 'ROLLED_OVER')),
  evening_focus text,
  cold_review_prompt text,
  recommended_gem text not null check (
    recommended_gem in (
      'Concept Explorer',
      'Math Boss Tutor',
      'Science Mastery Tutor',
      'English & Writing Coach',
      'Econ & Business Strategist',
      'Project & Assignment Architect'
    )
  ),
  level_target integer,
  is_manual_override boolean not null default false,
  rolled_over_from date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_study_tasks_course_date_status
  on public.study_tasks (course_id, scheduled_date, status);

create index if not exists idx_study_tasks_deadline
  on public.study_tasks (deadline_id);

-- 4. WEAKNESS_LOGS
create table if not exists public.weakness_logs (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses(id) on delete cascade,
  deadline_id uuid references public.deadlines(id) on delete set null,
  concept text not null,
  mistake_explanation text not null,
  memory_hook text not null,
  resolved boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_weakness_logs_course_concept
  on public.weakness_logs (course_id, concept, created_at desc);

-- 5. CHAT_SESSIONS
create table if not exists public.chat_sessions (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.study_tasks(id) on delete cascade,
  gem_type text not null check (
    gem_type in (
      'Concept Explorer',
      'Math Boss Tutor',
      'Science Mastery Tutor',
      'English & Writing Coach',
      'Econ & Business Strategist',
      'Project & Assignment Architect'
    )
  ),
  current_level integer not null default 1 check (current_level between 1 and 6),
  current_streak integer not null default 0 check (current_streak >= 0),
  messages_json jsonb not null default '[]'::jsonb,
  active_mode text not null default 'MASTERY_LADDER' check (
    active_mode in (
      'MASTERY_LADDER',
      'COLD_REVIEW',
      'TIMED_PRACTICE_TEST',
      'FEYNMAN_TEACH_BACK',
      'SPEED_SPRINT',
      'WEAKNESS_RECOVERY'
    )
  ),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists idx_chat_sessions_task
  on public.chat_sessions (task_id, updated_at desc);
```

### B. Build roadmap (STEP-BY-STEP PROMPTS)

Build and test in **5 sequential milestones**. Complete and verify each step before moving to the next.

### Milestone 1: Next.js App Scaffold, Supabase Schema & Auth
* **Goal:** Initialize Next.js (App Router) + Tailwind CSS + Supabase client/SSR setup, apply the 5 PostgreSQL tables with RLS, and verify sign-in/session persistence.
* **Cursor Prompt:**
  > "Set up a Next.js (App Router) + TypeScript + Tailwind CSS project with `@supabase/supabase-js` and `@supabase/ssr`. Create the SQL migration for `courses`, `deadlines`, `study_tasks`, `weakness_logs`, and `chat_sessions` with all exact columns, check constraints, indexes, and Row-Level Security policies from `ARCHITECTURE.md` Section 2. Build clean auth middleware and a minimal login/sign-up flow so authenticated users can read and write their own rows. Do not build the scheduling engine or AI chat yet."

### Milestone 2: Deterministic Scheduling, Caps, Rollover & Rescheduling Engine (`Code.gs` Port)
* **Goal:** Implement the exact scheduling rules in pure TypeScript (`src/lib/scheduler.ts`) with unit tests covering all edge cases.
* **Cursor Prompt:**
  > "Implement `src/lib/scheduler.ts` porting all rules from `ARCHITECTURE.md` Section 3: Smart Start Windows (4d Quiz, 7d Exam, 12d Final, immediate Project, 2d Assignment), Strict Chronological Level Progression (Day 1: Concept Overview + Levels 1 & 2, Day 2: Level 3, Day 3: Level 4, Day 4: Level 5, Day 5+: Non-repetitive drills, Night before exam: Final Practice Test & Weakness Review), Strict 2-level-per-day cap, `MAX_TASKS_PER_DAY = 3` evening study cap with overflow shifting to subsequent days, 2-task daily rollover cap for missed tasks, +14d and +30d cumulative Boss Recall tasks, and Dynamic Rescheduling when `due_date` changes. Write unit tests verifying every rule and cap before wiring to the UI."

### Milestone 3: Daily Dashboard & Calendar/Syllabus Importer UI
* **Goal:** Build the Daily Dashboard (`/`) and Calendar/Syllabus Importer (`/calendar`) backed by Supabase and `/api/schedule/*` routes.
* **Cursor Prompt:**
  > "Build the Daily Dashboard (`/`) and Calendar & Syllabus Importer (`/calendar`) using Next.js App Router and Tailwind CSS. On `/`, render Morning `Cold Review` cards at the top, Evening Study Missions grouped by course and priority below (enforcing display/scheduling for up to 3 evening missions per day), a 'Reschedule / Missed Day' button wired to `POST /api/schedule/rollover`, and task completion toggles. On `/calendar`, build manual deadline creation/editing (triggering dynamic rescheduling on `due_date` changes), a notes/file attachment section on deadline/test editing, and Google Classroom / Google Calendar sync endpoints/UI with clean mock/fallback handling when OAuth env vars aren't configured yet."

### Milestone 4: All 6 Gemini AI Gems, Level/Streak Parser & Weakness Logger
* **Goal:** Integrate `@google/genai` with all 6 exact Gem system instructions, live `[Level X | Streak: Y/Z]` tracking, Yellow Card fairness, Two-Step Deep-Dive Mistake Coaching, Post-Level 5 modes, and automatic `weakness_logs` persistence.
* **Cursor Prompt:**
  > "Create `src/lib/gems.ts` containing the exact word-for-word system instructions for all 6 AI Gems (`Concept Explorer`, `Math Boss Tutor`, `Science Mastery Tutor`, `English & Writing Coach`, `Econ & Business Strategist`, and `Project & Assignment Architect`) from `ARCHITECTURE.md` Section 4. Build `POST /api/tutor/[taskId]/message` using `@google/genai` that loads `chat_sessions`, injects relevant `weakness_logs` and deadline notes context, parses `[Level X | Streak: Y/Z]` updates and `[WEAKNESS_LOG: ...]` tags from the model response, inserts new rows into `weakness_logs`, and saves updated `messages_json`, `current_level`, and `current_streak` to Supabase."

### Milestone 5: Interactive Gem Tutor Workspace & End-to-End Polish
* **Goal:** Build the complete `/tutor/[taskId]` workspace with live badge header, file/note upload panel, "Reset / New Test" wipe button, auto-saving Weakness Log sidebar, and end-to-end verification.
* **Cursor Prompt:**
  > "Build the Interactive Gem Tutor Workspace at `/tutor/[taskId]` featuring: (1) a top header with the live `[Level X | Streak: Y/Z]` badge, active mode switcher (including Post-Level 5 modes once Level 5 is reached and Morning Cold Review mode), and a 'Reset / New Test' button (`POST /api/tutor/[taskId]/reset`) that resets/starts a fresh session; (2) a file & study-note upload panel that stores files/notes and passes context into tutor turns; (3) the main tutoring chat stream with clear Yellow Card callouts; and (4) a right-hand auto-saving Weakness Log sidebar synced with `weakness_logs` and a 'Weakness Recovery' trigger. Audit error handling, loading states, and TypeScript types across the whole app."

---

## Study card review scheduling

`lib/adaptiveReview.ts` keeps each card's memory state with FSRS-6 (`ts-fsrs`, default weights, 90% target retention, gaps up to 60 days). `lib/cards.ts` decides the due date.

* "Got it" passes. "Partly" and "Missed" both fail: the card comes back the same session and again the next day.
* A card's memory updates once a day, except that a failure overrides an earlier success. A correct answer before the due date changes nothing.
* A red topic caps the gap at 1 day, yellow at 3, and a coming test moves the review before it.
* Older cards are estimated from their saved gap at their next review. Nothing is rewritten before then.
* The queue order is topic colour, last answer, then longest overdue (`studyOrder`). `reviewReason` describes exactly that.
