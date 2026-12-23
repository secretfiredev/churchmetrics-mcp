import { describe, expect, it } from "vitest";
import { ChurchMetricsClient, ChurchMetricsError } from "../src/churchmetrics";
import { BASE, campuses, fakeChurchMetrics, record } from "./helpers";

const creds = { email: "admin@example.org", apiKey: "secret-key" };

describe("ChurchMetricsClient", () => {
	it("sends the auth headers on GET requests only", async () => {
		const fake = fakeChurchMetrics([]);
		const client = new ChurchMetricsClient({ ...creds, fetch: fake.fetch });
		await client.listCampuses();
		expect(fake.calls).toHaveLength(1);
		const call = fake.calls[0];
		expect(call.method).toBe("GET");
		expect(call.url.toString()).toBe(`${BASE}campuses.json?per_page=100`);
		expect(call.headers.get("X-Auth-User")).toBe("admin@example.org");
		expect(call.headers.get("X-Auth-Key")).toBe("secret-key");
	});

	it("follows Link headers across pages", async () => {
		const records = Array.from({ length: 5 }, (_, i) =>
			record({ utc: `2026-12-13T1${i}:00:00Z`, week: 50, campus: 1, category: 10, value: i }),
		);
		const fake = fakeChurchMetrics(records, 2);
		const client = new ChurchMetricsClient({ ...creds, fetch: fake.fetch });
		const result = await client.listRecords({});
		expect(result.items).toHaveLength(5);
		expect(result.truncated).toBe(false);
		expect(fake.calls).toHaveLength(3);
	});

	it("follows single-quoted Link headers and keeps an item repeated across pages once", async () => {
		const pages = [
			[{ id: 1 }, { id: 2 }, { id: 3 }],
			[{ id: 3 }, { id: 4 }],
		];
		let calls = 0;
		const fetchImpl = (async () => {
			const page = pages[calls++];
			const headers: Record<string, string> = {};
			if (calls < pages.length) headers.Link = `<${BASE}records.json?page=2&per_page=2>; rel='next'`;
			return new Response(JSON.stringify(page), { headers });
		}) as typeof fetch;
		const client = new ChurchMetricsClient({ ...creds, fetch: fetchImpl });
		const result = await client.listRecords({});
		expect(calls).toBe(2);
		expect(result.items.map((r) => r.id)).toEqual([1, 2, 3, 4]);
	});

	it("never follows a Link to another host", async () => {
		let calls = 0;
		const fetchImpl = (async () => {
			calls++;
			return new Response("[]", { headers: { Link: '<https://evil.example/steal>; rel="next"' } });
		}) as typeof fetch;
		const client = new ChurchMetricsClient({ ...creds, fetch: fetchImpl });
		await client.listCampuses();
		expect(calls).toBe(1);
	});

	it("stops at the request budget and says the result is incomplete", async () => {
		const records = Array.from({ length: 10 }, (_, i) =>
			record({ utc: `2026-12-13T10:0${i}:00Z`, week: 50, campus: 1, category: 10, value: 1 }),
		);
		const fake = fakeChurchMetrics(records, 2);
		const client = new ChurchMetricsClient({ ...creds, fetch: fake.fetch, maxRequests: 3 });
		const result = await client.listRecords({});
		// Three pages of two, plus the extra item a full page carries.
		expect(result.items).toHaveLength(7);
		expect(result.truncated).toBe(true);
	});

	it("retries server errors, then succeeds", async () => {
		let calls = 0;
		const fetchImpl = (async () => {
			calls++;
			return calls < 3 ? new Response("oops", { status: 502 }) : Response.json(campuses);
		}) as typeof fetch;
		const client = new ChurchMetricsClient({ ...creds, fetch: fetchImpl, retryDelayMs: 0 });
		const result = await client.listCampuses();
		expect(result.items).toHaveLength(3);
		expect(calls).toBe(3);
	});

	it.each([
		[401, "", "unauthorized"],
		[403, "Rate Limit Exceeded", "rate_limited"],
		[403, "Forbidden", "forbidden"],
		[404, "", "not_found"],
		[500, "", "upstream_error"],
	])("maps HTTP %i %s to %s", async (status, body, code) => {
		const fetchImpl = (async () => new Response(body, { status })) as typeof fetch;
		const client = new ChurchMetricsClient({ ...creds, fetch: fetchImpl, retryDelayMs: 0 });
		const error = await client.listCampuses().catch((e) => e);
		expect(error).toBeInstanceOf(ChurchMetricsError);
		expect(error.code).toBe(code);
		expect(error.message).not.toContain("secret-key");
	});

	it("refuses to run without credentials", async () => {
		const fake = fakeChurchMetrics([]);
		const client = new ChurchMetricsClient({ email: undefined, apiKey: "", fetch: fake.fetch });
		const error = await client.listCampuses().catch((e) => e);
		expect(error.code).toBe("not_configured");
		expect(fake.calls).toHaveLength(0);
	});
});
