/**
 * Read-only Moodle Web Services client.
 *
 * The caller supplies the token at runtime. This module never persists it, puts it
 * in a URL, or logs it. Moodle must enable REST web services and allow the Cadence
 * origin through its CORS policy for browser-side requests to succeed.
 */

export interface MoodleCourse {
  id: number;
  fullname: string;
  shortname?: string;
}

export interface MoodleAssignment {
  id: number;
  course: number;
  name: string;
  duedate?: number;
  allowsubmissionsfromdate?: number;
}

export class MoodleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoodleError";
  }
}

export function normaliseMoodleBaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new MoodleError("Enter a valid Moodle site address, including https://.");
  }

  if (
    url.protocol !== "https:" ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.hostname === "localhost" ||
    url.hostname.endsWith(".localhost")
  ) {
    throw new MoodleError("Use a public HTTPS Moodle address without a username, password, query, or fragment.");
  }

  let path = url.pathname.replace(/\/+$/, "");
  if (path.endsWith("/webservice/rest/server.php")) {
    path = path.slice(0, -"/webservice/rest/server.php".length);
  }
  url.pathname = path;
  return url.toString().replace(/\/$/, "");
}

function endpointFor(baseUrl: string): string {
  const base = normaliseMoodleBaseUrl(baseUrl);
  return `${base}/webservice/rest/server.php`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Calls one Moodle REST function. The token is sent in the POST body, never the URL. */
export async function moodleRequest<T>(
  baseUrl: string,
  token: string,
  functionName: string,
  params: Record<string, string | number | boolean | Array<string | number>> = {},
  fetcher: typeof fetch = fetch
): Promise<T> {
  if (!token.trim() || token.length > 4096) {
    throw new MoodleError("Enter a valid Moodle web service token.");
  }
  if (!/^[a-z][a-z0-9_]*$/.test(functionName)) {
    throw new MoodleError("That Moodle service function is not valid.");
  }

  const body = new URLSearchParams({
    wstoken: token,
    wsfunction: functionName,
    moodlewsrestformat: "json",
  });
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) {
      value.forEach((item, index) => body.set(`${key.endsWith('[]') ? key.slice(0, -2) : key}[${index}]`, String(item)));
    } else {
      body.set(key, String(value));
    }
  }

  let response: Response;
  try {
    response = await fetcher(endpointFor(baseUrl), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: body.toString(),
      cache: "no-store",
      // Never forward a credential-bearing POST to a redirect target.
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw new MoodleError("Couldn't reach Moodle. Check the site address, connection, and Moodle CORS settings.");
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new MoodleError("Moodle returned an unreadable response. Check that REST web services are enabled.");
  }

  if (!response.ok) {
    throw new MoodleError(`Moodle returned an HTTP error (${response.status}).`);
  }
  if (isRecord(data) && typeof data.exception === "string") {
    const message = typeof data.message === "string" ? data.message : "Moodle rejected the request.";
    throw new MoodleError(message.slice(0, 240));
  }
  return data as T;
}

export async function fetchMoodleCourses(
  baseUrl: string,
  token: string,
  fetcher: typeof fetch = fetch
): Promise<MoodleCourse[]> {
  const data = await moodleRequest<unknown>(
    baseUrl,
    token,
    "core_course_get_enrolled_courses_by_timeline_classification",
    { classification: "all", limit: 0, offset: 0 },
    fetcher
  );
  if (!Array.isArray(data)) throw new MoodleError("Moodle returned an unexpected course list.");
  return data.flatMap((item): MoodleCourse[] => {
    if (!isRecord(item) || !Number.isSafeInteger(item.id) || (item.id as number) <= 0 || typeof item.fullname !== "string" || !item.fullname.trim()) return [];
    return [{
      id: item.id as number,
      fullname: item.fullname,
      ...(typeof item.shortname === "string" ? { shortname: item.shortname } : {}),
    }];
  });
}

export async function fetchMoodleAssignments(
  baseUrl: string,
  token: string,
  courseIds: number[],
  fetcher: typeof fetch = fetch
): Promise<MoodleAssignment[]> {
  const ids = Array.from(new Set(courseIds.filter((id) => Number.isSafeInteger(id) && id > 0)));
  if (ids.length === 0) return [];

  const data = await moodleRequest<unknown>(
    baseUrl,
    token,
    "mod_assign_get_assignments",
    { "courseids[]": ids },
    fetcher
  );
  if (!isRecord(data) || !Array.isArray(data.courses)) {
    throw new MoodleError("Moodle returned an unexpected assignment list.");
  }

  const assignments: MoodleAssignment[] = [];
  for (const course of data.courses) {
    if (!isRecord(course) || !Number.isSafeInteger(course.id) || (course.id as number) <= 0 || !Array.isArray(course.assignments)) continue;
    for (const item of course.assignments) {
      if (!isRecord(item) || !Number.isSafeInteger(item.id) || (item.id as number) <= 0 || typeof item.name !== "string" || !item.name.trim()) continue;
      assignments.push({
        id: item.id as number,
        course: Number.isSafeInteger(course.id) ? course.id as number : 0,
        name: item.name,
        ...(typeof item.duedate === "number" ? { duedate: item.duedate } : {}),
        ...(typeof item.allowsubmissionsfromdate === "number"
          ? { allowsubmissionsfromdate: item.allowsubmissionsfromdate }
          : {}),
      });
    }
  }
  return assignments;
}
