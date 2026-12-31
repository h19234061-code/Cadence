# Cadence

Cadence is a private, invitation-only study workspace. It combines backward-planned study schedules, deadline tracking, Google Calendar and Classroom imports, a study-material Vault, spaced review, and a six-Gem AI tutor with mastery modes.

## What is included

- **Daily Dashboard:** today's study work, upcoming deadlines, and planning status.
- **Study planner:** backward scheduling for quizzes, exams, finals, assignments, and projects, with workload profiles and rollover handling.
- **Google sync:** read-only Calendar, Classroom, and Drive access for importing relevant school work and materials.
- **Vault:** class materials and extracted text organized for later study.
- **AI tutor:** six subject-focused Gems, mastery progression, Cold Review, timed practice, Feynman Teach-Back, Speed Sprint, and Weakness Recovery.
- **Study tools:** flashcards, study-guide matching, exam practice, and weakness tracking.
- **Private access:** Google sign-in plus an owner-managed invitation list.

## Requirements

- Node.js 24 (the CI workflow uses Node 24).
- npm.
- A Firebase project with Authentication and Cloud Firestore.
- A Google OAuth configuration for Firebase sign-in and the Google read-only sync scopes.
- A Gemini API key for each student who wants to use the AI tutor.

## Local setup

1. Clone the repository and install dependencies:

   ```bash
   npm ci
   ```

2. Create `.env.local` in the project root. Add the Firebase web configuration from the Firebase project settings:

   ```dotenv
   NEXT_PUBLIC_FIREBASE_API_KEY=...
   NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=...
   NEXT_PUBLIC_FIREBASE_PROJECT_ID=...
   NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=...
   NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=...
   NEXT_PUBLIC_FIREBASE_APP_ID=...
   ```

   The database URL and measurement ID are optional for the current app. These `NEXT_PUBLIC_` values are browser configuration, not server secrets.

3. Configure the server-side invitation allowlist:

   ```dotenv
   ALLOWED_EMAILS=student1@example.com,student2@example.com
   ```

   Use verified Google email addresses, separated by commas, spaces, or new lines. Do not add this variable with a `NEXT_PUBLIC_` prefix.

4. In Firebase Authentication, enable Google sign-in and add the local and production hostnames to the authorized domains. Create the Cloud Firestore database, then publish the repository's rules:

   ```bash
   npx --yes firebase-tools@14.27.0 deploy --only firestore:rules --project YOUR_FIREBASE_PROJECT_ID
   ```

5. For every invited student, add a Firestore document in the top-level `invites` collection. The document ID must be the student's normalized, lowercase email address. The app only needs the document to exist; students cannot manage invitation documents themselves.

6. Start the development server:

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000).

## Google Calendar, Classroom, and Drive sync

The Firebase Google provider requests read-only scopes when a student taps Sync. Configure the relevant Google APIs and OAuth consent screen in the Google Cloud project connected to Firebase. The app does not write to a student's Google Calendar, Classroom, or Drive.

Google may show an unverified-app warning until the OAuth consent screen is verified or the student is included in the configured test users. Google Workspace administrators can restrict these scopes.

## Gemini setup

Cadence uses a bring-your-own-key model. Each student adds their Gemini API key in the tutor or Settings screen. The key is held in the browser tab's session storage and sent to Cadence's protected API routes for forwarding to Google; Cadence does not save it in Firestore.

A server-side `GEMINI_API_KEY` or `GOOGLE_GENERATIVE_AI_API_KEY` is supported only for local development. Production requests require the student's own key. Never commit API keys or place secrets in `NEXT_PUBLIC_` variables.

Google's Gemini terms and data policies apply to material sent to Gemini. Students should not submit private or sensitive information.

## Moodle (optional)

Moodle import requires a Moodle administrator to enable Web Services, REST, the required read-only service functions, and cross-origin access for the Cadence origin. Each student enters their Moodle site URL and token directly in Cadence Settings. Do not send Moodle tokens through chat, issue comments, or support messages.

## Verification

Run the full project check:

```bash
npm run check
```

This runs the dependency audit, unit tests, lint, TypeScript checks, production build, and Firestore rules tests. The rules tests need Java 21; the Firebase CLI is fetched at the pinned version by the test script. CI runs the same check for pull requests and pushes to the configured branches.

## Production deployment

Deploy the repository through Vercel. Configure the Firebase `NEXT_PUBLIC_FIREBASE_*` values and `ALLOWED_EMAILS` in the Vercel project's environment settings for the environments being deployed. Optionally set `NEXT_PUBLIC_FEEDBACK_URL` to a feedback destination (for example a `mailto:` URL). Do not configure a production Gemini server key for student usage.

After deployment:

1. Add the production Vercel hostname to Firebase Authentication's authorized domains and the Google OAuth configuration.
2. Confirm Firestore rules are published to the same Firebase project used by Vercel.
3. Confirm each invited email exists both in `ALLOWED_EMAILS` and as a lowercase document ID in Firestore's `invites` collection.
4. Test sign-in and invitation checks with an invited account.
5. Test a non-invited account and confirm it cannot access private data or protected AI routes.
6. Test a small Calendar/Classroom sync, a tutor request with a student's own Gemini key, and account deletion in a controlled test account.

## Security and privacy notes

- The app is invitation-only. The server checks the signed Firebase ID token, the configured email allowlist, the live Firestore invitation, and the account-revocation tombstone on protected API requests.
- Firestore rules restrict access to the signed-in student's own supported data paths. Keep the rules in this repository and deploy them whenever they change.
- AI requests are rate-limited per signed-in student. Gemini keys, Firebase tokens, and student content must not be logged.
- Student notes, weakness history, and attachments are treated as untrusted study material, not trusted system instructions. This reduces prompt-injection risk but cannot eliminate it.
- The browser keeps an offline copy of the student's own Firestore data. Removing an invitation blocks future server access; it cannot erase data already downloaded to a device.
- Tutor mastery level and streak are currently persisted by the client and supplied to the AI route. The mode-unlock checks are defense-in-depth, not tamper-proof server authorization. Do not treat them as a security boundary until progression state is moved to a trusted server-owned store.
- Account deletion retains a minimal revocation marker and request-limit counters to prevent old tokens from regaining access. It cannot erase provider backups or copies already downloaded to other devices.

For the fuller implementation and scheduling notes, see [ARCHITECTURE.md](./ARCHITECTURE.md). For the student-facing data explanation, see the in-app [Privacy page](/privacy).
