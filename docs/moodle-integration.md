# Moodle integration

Cadence includes a read-only Moodle Web Services client and a Settings connection flow for importing assignments into the study planner.

## What it supports

- Normalises Moodle sites installed at the domain root or under a path such as `/moodle`.
- Uses HTTPS and sends the web service token in a POST body, never in the URL.
- Refuses HTTP redirects for credential-bearing POST requests, preventing token forwarding to another host.
- Reads enrolled courses with `core_course_get_enrolled_courses_by_timeline_classification`.
- Reads assignment metadata with `mod_assign_get_assignments`.
- Imports assignments into Cadence with stable Moodle course/assignment identifiers, so repeated imports skip records already imported.
- Imports assignments without a due date as undated items.

## Credential handling

The Settings form holds the token in component memory only. It is sent directly to the Moodle host over HTTPS and cleared when the connection/import attempt finishes. Cadence does not write it to Firestore, localStorage, sessionStorage, a URL, or logs. The token is not remembered between attempts or page reloads; enter it again for a later import.

Never paste a Moodle token into GitHub, source code, or ordinary chat.

## Moodle administrator setup

A Moodle administrator must enable Web Services, enable the REST protocol, create a service containing the two read-only functions above, and issue a token for the intended user/service. The Moodle host must also allow the Cadence origin in its CORS policy. The exact menu names vary by Moodle version and administrator permissions.

## Limitations

The integration is read-only and currently imports assignments, not grades, submissions, quizzes, or course materials. It does not automatically sync in the background. The Moodle site must permit browser requests from the Cadence origin; if CORS blocks the request, Cadence reports a connection error rather than weakening browser security.
