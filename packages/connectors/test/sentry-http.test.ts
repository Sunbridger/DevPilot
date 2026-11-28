import { describe, expect, it, vi } from "vitest";
import {
  SentryHttpClient,
  SentryHttpError,
  nextCursorFromLink,
  normalizeBaseUrl,
} from "../src/sentry-http.ts";

function jsonResponse(body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json", ...headers },
  });
}

const CONFIG = {
  baseUrl: "https://de.sentry.io/",
  orgSlug: "org1",
  projectSlug: "web",
  token: "sntryu_test",
  query: "is:unresolved",
  statsPeriod: "14d",
};

describe("nextCursorFromLink", () => {
  it("extracts the next rel cursor", () => {
    const link =
      '<https://de.sentry.io/api/0/x/?cursor=1:0:1>; rel="previous"; results="false"; cursor="1:0:1", ' +
      '<https://de.sentry.io/api/0/x/?cursor=2:0:0>; rel="next"; results="true"; cursor="2:0:0"';
    expect(nextCursorFromLink(link)).toBe("2:0:0");
  });

  it("returns undefined when there is no next page", () => {
    expect(
      nextCursorFromLink(
        '<https://de.sentry.io/api/0/x/>; rel="previous"; results="false"; cursor="1:0:0"',
      ),
    ).toBeUndefined();
    expect(nextCursorFromLink(null)).toBeUndefined();
  });

  it("strips trailing slashes from the base url", () => {
    expect(normalizeBaseUrl("https://de.sentry.io///")).toBe(
      "https://de.sentry.io",
    );
  });
});

describe("SentryHttpClient", () => {
  it("requests the org issues endpoint and follows the Link header", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse([{ id: "1", project: { slug: "web" } }], {
        link: '<https://de.sentry.io/next>; rel="next"; results="true"; cursor="abc"',
      }),
    );
    const client = new SentryHttpClient(CONFIG, fetchMock as never);

    const page = await client.listIssues();

    expect(page.issues).toHaveLength(1);
    expect(page.nextCursor).toBe("abc");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toContain("https://de.sentry.io/api/0/projects/org1/web/issues/");
    expect(url).toContain("query=is%3Aunresolved");
    expect(url).toContain("statsPeriod=14d");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer sntryu_test",
    );
  });

  it("falls back to the organization scope without a project slug", async () => {
    const fetchMock = vi.fn(async () => jsonResponse([]));
    const client = new SentryHttpClient(
      { ...CONFIG, projectSlug: "" },
      fetchMock as never,
    );
    await client.listIssues();
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toContain("https://de.sentry.io/api/0/organizations/org1/issues/");
  });

  it("passes the cursor on subsequent pages", async () => {
    const fetchMock = vi.fn(async () => jsonResponse([]));
    const client = new SentryHttpClient(CONFIG, fetchMock as never);
    await client.listIssues("0:100:0");
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toContain("cursor=0%3A100%3A0");
  });

  it("throws a typed error with status and retry-after", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response("rate limited", {
          status: 429,
          headers: { "retry-after": "2" },
        }),
    );
    const client = new SentryHttpClient(CONFIG, fetchMock as never);
    await expect(client.listIssues()).rejects.toBeInstanceOf(SentryHttpError);
    await expect(client.listIssues()).rejects.toMatchObject({
      status: 429,
      retryAfterMs: 2000,
    });
  });

  it("returns null when the latest event does not exist", async () => {
    const fetchMock = vi.fn(async () => new Response("missing", { status: 404 }));
    const client = new SentryHttpClient(CONFIG, fetchMock as never);
    await expect(client.fetchLatestEvent("123")).resolves.toBeNull();
  });

  it("reads the commit from a release detail", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ version: "shop@abc1234", lastCommit: { id: "abc1234" } }),
    );
    const client = new SentryHttpClient(CONFIG, fetchMock as never);

    await expect(client.fetchRelease("shop@abc1234")).resolves.toEqual({
      commit: "abc1234",
    });
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toContain(
      "https://de.sentry.io/api/0/organizations/org1/releases/shop%40abc1234/",
    );
  });

  it("falls back to versionInfo.buildHash when lastCommit is absent", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ versionInfo: { buildHash: "deadbeef" } }),
    );
    const client = new SentryHttpClient(CONFIG, fetchMock as never);
    await expect(client.fetchRelease("v1")).resolves.toEqual({
      commit: "deadbeef",
    });
  });

  it("reports a missing release without throwing", async () => {
    const fetchMock = vi.fn(async () => new Response("missing", { status: 404 }));
    const client = new SentryHttpClient(CONFIG, fetchMock as never);
    await expect(client.fetchRelease("v1")).resolves.toEqual({ missing: true });
  });

  it("surfaces forbidden release reads", async () => {
    const fetchMock = vi.fn(async () => new Response("nope", { status: 403 }));
    const client = new SentryHttpClient(CONFIG, fetchMock as never);
    await expect(client.fetchRelease("v1")).rejects.toMatchObject({ status: 403 });
  });

  it("lists projects for the mapping editor", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse([
        { id: "4512", slug: "my-react-page", name: "my-react-page" },
      ]),
    );
    const client = new SentryHttpClient(CONFIG, fetchMock as never);
    const projects = await client.listProjects();
    expect(projects).toEqual([
      { id: "4512", slug: "my-react-page", name: "my-react-page" },
    ]);
  });
});
