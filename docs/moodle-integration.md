# Moodle integration

Cadence includes a read-only Moodle Web Services client and an optional connection panel in Settings.

## What it supports

- Normalises Moodle sites installed at the domain root or under a path such as `/moodle`.
- Requires HTTPS and sends the web service token in a POST body, never in the URL.
- Reads enrolled courses with `core_course_get_enrolled_courses_by_timeline_classification`.
- Reads assignment metadata with `mod_assign_get_assignments`.
- Lets a signed-in student preview assignments and choose which ones to import into the Cadence planner.
- Uses stable Moodle assignment IDs to avoid importing the same assignment twice.
- Builds a study schedule for dated assignments and keeps assignments without due dates as TBD items.
- Does not save, cache, or log the token. The Settings panel holds it only in component memory and clears it after a successful import or when the panel is unmounted.

## Moodle administrator setup

A Moodle administrator must enable Web Services, enable the REST protocol, create a service containing the two read-only functions above, and issue a token for the intended user/service. The exact menu names vary by Moodle version and administrator permissions.

The browser sends requests directly to Moodle. The Moodle host must allow the Cadence origin in its CORS policy. If the host blocks cross-origin requests, Cadence reports a connection/CORS error rather than weakening browser security.

## Import behaviour and limits

The Settings panel previews enrolled courses and assignment metadata. The student selects assignments before Cadence adds them to their planner. Cadence does not submit work to Moodle, edit Moodle courses, or automatically sync in the background. A later import can pick up newly created assignments; already imported assignment IDs are skipped.

Only assignment metadata is requested. Files, descriptions, grades, submissions, and teacher feedback are not fetched. Never paste a Moodle token into GitHub, source code, or ordinary chat.
