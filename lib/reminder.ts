/** A daily calendar event until the test, so your phone reminds you even with the app closed. */
import { plusDays } from "@/lib/cards";

const compact = (day: string) => day.replace(/-/g, "");

export function reminderFile(time: string, today: string, testDay: string, title: string): string {
  const last = plusDays(testDay, -1) > today ? plusDays(testDay, -1) : today;
  const name = title.replace(/[\\;,]/g, "\\$&").replace(/\n/g, " ");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Cadence//Study reminder//EN",
    "BEGIN:VEVENT",
    `UID:cadence-${compact(testDay)}-${compact(time.replace(":", ""))}@cadence`,
    `DTSTAMP:${compact(today)}T000000Z`,
    // No time zone: it rings at this time wherever you are.
    `DTSTART:${compact(today)}T${time.replace(":", "")}00`,
    "DURATION:PT40M",
    `RRULE:FREQ=DAILY;UNTIL=${compact(last)}T235959`,
    `SUMMARY:Study with Cadence: ${name}`,
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    "DESCRIPTION:Time to study",
    "TRIGGER:PT0M",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}
