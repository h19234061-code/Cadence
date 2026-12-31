# Moodle integration foundation

Cadence now includes a read-only Moodle Web Services client foundation.

## What it supports

- Normalises Moodle sites installed at the domain root or under a path such as `/moodle`.
- Calls Moodle REST functions with HTTPS and sends the web service token in a POST body, never in the URL.
- Reads enrolled courses with `core_course_get_enrolled_courses_by_timeline_classification`.
- Reads assignment metadata with `mod_assign_get_assignments`.
- Refuses HTTP redirects for credential-bearing POST requests, preventing token forwarding to another host.\n- The Settings connection form holds the token in component memory only, sends it directly to Moodle over HTTPS, and clears it when the attempt finishes. It is never written to Firestore, localStorage, sessionStorage, a URL, or logs.

## Moodle administrator setup

A Moodle administrator must enable Web Services, enable the REST protocol, create a service containing the two read-only functions above, and issue a token for the intended user/service. The Moodle host must also allow the Cadence origin in its CORS policy. The exact menu names vary by Moodle version and administrator permissions.

## Current boundary

This is a tested integration foundation, not a completed account connection flow. Cadence does not yet persist Moodle credentials or automatically import Moodle assignments into the planner. That requires a deliberate credential-storage design and a Moodle site/token supplied by the user or administrator. Never paste a Moodle token into GitHub, source code, or ordinary chat.

The current client-side request may be blocked if the Moodle host does not permit cross-origin requests. Cadence reports this as a connection/CORS error rather than weakening browser security.
