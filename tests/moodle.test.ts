import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchMoodleAssignments,
  fetchMoodleCourses,
  moodleRequest,
  MoodleError,
  normaliseMoodleBaseUrl,
} from "@/lib/moodle";

describe("normaliseMoodleBaseUrl", () => {
  it("keeps Moodle subdirectory installs and removes a pasted REST endpoint", () => {
    expect(normaliseMoodleBaseUrl("https://school.example.edu/moodle/")).toBe("https://school.example.edu/moodle");
    expect(normaliseMoodleBaseUrl("https://school.example.edu/moodle/webservice/rest/server.php"))
      .toBe("https://school.example.edu/moodle");
  });

  it("rejects insecure and malformed site addresses", () => {
    for (const url of [
      "http://school.example.edu",
      "not a url",
      "https://user:pass@school.example.edu",
      "https://school.example.edu?token=secret",
      "https://localhost/moodle",
    ]) {
      expect(() => normaliseMoodleBaseUrl(url)).toThrow(MoodleError);
    }
  });
});

describe("moodleRequest", () => {
  afterEach(() => vi.restoreAllMocks());

  it("sends the token in a POST body, not in the request URL", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 })
    );
    await expect(moodleRequest("https://school.example.edu/moodle", "secret-token", "core_webservice_get_site_info", {}, fetcher))
      .resolves.toEqual({ ok: true });

    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toBe("https://school.example.edu/moodle/webservice/rest/server.php");
    expect(init?.method).toBe("POST");
    expect(String(init?.body)).toContain("wstoken=secret-token");
    expect(String(url)).not.toContain("secret-token");
  });

  it("refuses redirects so the token cannot be forwarded to another host", async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("redirect mode is error"));
    await expect(moodleRequest("https://school.example.edu", "secret-token", "core_webservice_get_site_info", {}, fetcher))
      .rejects.toThrow("Couldn't reach Moodle");
    expect(fetcher.mock.calls[0][1]?.redirect).toBe("error");
  });

  it("surfaces Moodle API errors without exposing the token", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ exception: "invalid_parameter_exception", message: "Invalid token" }), { status: 200 })
    );
    await expect(moodleRequest("https://school.example.edu", "secret-token", "core_webservice_get_site_info", {}, fetcher))
      .rejects.toThrow("Invalid token");
  });

  it("turns network and invalid JSON failures into safe errors", async () => {
    await expect(moodleRequest("https://school.example.edu", "token", "core_webservice_get_site_info", {}, vi.fn().mockRejectedValue(new Error("offline"))))
      .rejects.toThrow("Couldn't reach Moodle");
    await expect(moodleRequest("https://school.example.edu", "token", "core_webservice_get_site_info", {}, vi.fn().mockResolvedValue(new Response("not json"))))
      .rejects.toThrow("unreadable response");
  });

  it("rejects empty tokens and invalid function names before making a request", async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(moodleRequest("https://school.example.edu", "", "core_webservice_get_site_info", {}, fetcher))
      .rejects.toThrow("token");
    await expect(moodleRequest("https://school.example.edu", "token", "../bad", {}, fetcher))
      .rejects.toThrow("function");
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("Moodle course and assignment readers", () => {
  it("normalises enrolled courses and ignores malformed rows", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify([{ id: 4, fullname: "Biology", shortname: "BIO" }, { id: "bad", fullname: "Skip" }, { id: 0, fullname: "Zero" }, { id: 5, fullname: " " }]))
    );
    await expect(fetchMoodleCourses("https://school.example.edu", "token", fetcher)).resolves.toEqual([
      { id: 4, fullname: "Biology", shortname: "BIO" },
    ]);
  });

  it("reads assignments from requested courses and skips invalid course IDs", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ courses: [{ id: 4, assignments: [{ id: 8, name: "Essay", duedate: 1900000000 }, { id: "bad" }, { id: 0, name: "Bad ID" }, { id: 9, name: " " }] }, { id: 0, assignments: [{ id: 10, name: "Invalid course" }] }] }))
    );
    await expect(fetchMoodleAssignments("https://school.example.edu", "token", [4, 4, -1], fetcher))
      .resolves.toEqual([{ id: 8, course: 4, name: "Essay", duedate: 1900000000 }]);
    expect(String(fetcher.mock.calls[0][1]?.body)).toContain("courseids%5B0%5D=4");
  });

  it("does not call Moodle when no valid course IDs are supplied", async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(fetchMoodleAssignments("https://school.example.edu", "token", [0, -1], fetcher)).resolves.toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
