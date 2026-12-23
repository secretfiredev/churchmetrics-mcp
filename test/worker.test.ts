// End-to-end: Claude registers, the user approves and signs in with GitHub, Claude gets a
// token and calls the MCP tools. GitHub and Church Metrics are faked.

import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../src/index";
import { fakeChurchMetrics, record } from "./helpers";

const ORIGIN = "https://cm.example.workers.dev";
const REDIRECT = "https://claude.ai/api/mcp/auth_callback";

let githubLogin = "allowed-user";
let churchMetricsCalls = 0;

beforeEach(() => {
	githubLogin = "allowed-user";
	churchMetricsCalls = 0;
	const cm = fakeChurchMetrics([
		record({ utc: "2026-12-13T16:00:00Z", week: 50, campus: 1, category: 10, value: 300 }),
	]);
	const realFetch = globalThis.fetch;
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		if (url.href === "https://github.com/login/oauth/access_token") {
			const body = JSON.parse(String(init?.body));
			expect(body.client_secret).toBe("test-client-secret");
			expect(body.code_verifier).toMatch(/^[\w-]{43}$/);
			return Response.json({ access_token: "gho_fake" });
		}
		if (url.href === "https://api.github.com/user") {
			return Response.json({ id: 4242, login: githubLogin });
		}
		if (url.hostname === "churchmetrics.com") {
			churchMetricsCalls++;
			return cm.fetch(input, init);
		}
		return realFetch(input, init);
	});
});

afterEach(() => vi.restoreAllMocks());

async function call(path: string, init: RequestInit = {}, overrides: Partial<Env> = {}) {
	const ctx = createExecutionContext();
	const request = new Request(`${ORIGIN}${path}`, init);
	// Browsers and Claude always send Host; Request objects built in tests don't.
	request.headers.set("Host", new URL(ORIGIN).host);
	const response = await worker.fetch(request, { ...env, ...overrides } as Env, ctx);
	await waitOnExecutionContext(ctx);
	return response;
}

function cookiesFrom(response: Response): string {
	return response.headers
		.getSetCookie()
		.map((c) => c.split(";")[0])
		.join("; ");
}

async function pkce() {
	const verifier = "v".repeat(20) + crypto.randomUUID().replace(/-/g, "");
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
	const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");
	return { verifier, challenge };
}

// Runs the browser part of sign-in and returns the final redirect.
async function signIn(clientId: string, challenge: string) {
	const authorize = new URL(`${ORIGIN}/authorize`);
	authorize.search = new URLSearchParams({
		response_type: "code",
		client_id: clientId,
		redirect_uri: REDIRECT,
		code_challenge: challenge,
		code_challenge_method: "S256",
		scope: "mcp:read offline_access",
		state: "claude-state",
		resource: `${ORIGIN}/mcp`,
	}).toString();

	const consent = await call(authorize.pathname + authorize.search);
	expect(consent.status).toBe(200);
	const html = await consent.text();
	expect(html).toContain("Continue with GitHub");
	const handle = html.match(/name="handle" value="([^"]+)"/)![1];

	const approve = await call("/authorize", {
		method: "POST",
		headers: { Cookie: cookiesFrom(consent), "Content-Type": "application/x-www-form-urlencoded", Origin: ORIGIN },
		body: new URLSearchParams({ handle, decision: "approve" }),
	});
	expect(approve.status).toBe(302);
	const github = new URL(approve.headers.get("Location")!);
	expect(github.origin + github.pathname).toBe("https://github.com/login/oauth/authorize");
	expect(github.searchParams.get("client_id")).toBe("test-client-id");
	expect(github.searchParams.get("code_challenge_method")).toBe("S256");
	expect(github.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/callback`);

	return call(`/callback?code=gh-code&state=${encodeURIComponent(github.searchParams.get("state")!)}`, {
		headers: { Cookie: cookiesFrom(approve) },
	});
}

async function register() {
	const response = await call("/oauth/register", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({
			client_name: "Claude",
			redirect_uris: [REDIRECT],
			token_endpoint_auth_method: "none",
			grant_types: ["authorization_code", "refresh_token"],
			response_types: ["code"],
		}),
	});
	expect(response.status).toBe(201);
	return ((await response.json()) as { client_id: string }).client_id;
}

async function getTokens() {
	const clientId = await register();
	const { verifier, challenge } = await pkce();
	const done = await signIn(clientId, challenge);
	expect(done.status).toBe(302);
	const back = new URL(done.headers.get("Location")!);
	expect(back.origin + back.pathname).toBe(REDIRECT);
	expect(back.searchParams.get("state")).toBe("claude-state");

	const token = await call("/oauth/token", {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			grant_type: "authorization_code",
			code: back.searchParams.get("code")!,
			redirect_uri: REDIRECT,
			client_id: clientId,
			code_verifier: verifier,
			resource: `${ORIGIN}/mcp`,
		}),
	});
	expect(token.status).toBe(200);
	const tokens = (await token.json()) as { access_token: string; refresh_token: string; scope: string };
	return { ...tokens, clientId };
}

const CORE_TOOLS = [
	"calculate_ratio",
	"check_data_entry",
	"compare_periods",
	"compare_weekends",
	"event_history",
	"get_goals",
	"get_notes",
	"get_organization",
	"get_record",
	"get_records",
	"goal_progress",
	"list_campuses",
	"list_categories",
	"list_events",
	"list_regions",
	"list_service_times",
	"weekly_trend",
];

let rpcId = 0;
async function rpc(token: string, method: string, params: unknown = {}, overrides: Partial<Env> = {}) {
	const response = await call(
		"/mcp",
		{
			method: "POST",
			headers: {
				Authorization: `Bearer ${token}`,
				"Content-Type": "application/json",
				Accept: "application/json, text/event-stream",
				"MCP-Protocol-Version": "2025-06-18",
			},
			body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
		},
		overrides,
	);
	if (response.status !== 200) return { status: response.status, body: await response.text() };
	const text = await response.text();
	const json = text.trim().startsWith("{")
		? JSON.parse(text)
		: JSON.parse(text.split("\n").find((line) => line.startsWith("data:"))!.slice(5));
	return { status: 200, body: json };
}

describe("worker", () => {
	it("exports only the handler, which Workers requires", async () => {
		expect(Object.keys(await import("../src/index"))).toEqual(["default"]);
	});

	it("serves a home page and protected-resource metadata", async () => {
		const home = await call("/");
		expect(home.status).toBe(200);
		expect(await home.text()).toContain(`${ORIGIN}/mcp`);

		const meta = await call("/.well-known/oauth-protected-resource/mcp");
		expect(meta.status).toBe(200);
		const body = (await meta.json()) as { resource: string; authorization_servers: string[] };
		expect(body.resource).toBe(`${ORIGIN}/mcp`);
		expect(body.authorization_servers).toEqual([ORIGIN]);
	});

	it("turns away MCP requests without a token", async () => {
		const response = await call("/mcp", { method: "POST", body: "{}" });
		expect(response.status).toBe(401);
		expect(response.headers.get("WWW-Authenticate")).toContain("resource_metadata");
		expect(churchMetricsCalls).toBe(0);
	});

	it("signs in an allowed GitHub user and runs the tools", async () => {
		const { access_token, refresh_token, scope } = await getTokens();
		expect(scope.split(" ")).toContain("mcp:read");
		expect(refresh_token).toBeTruthy();

		const init = await rpc(access_token, "initialize", {
			protocolVersion: "2025-06-18",
			capabilities: {},
			clientInfo: { name: "test", version: "1" },
		});
		expect(init.status).toBe(200);
		expect(init.body.result.serverInfo.name).toBe("churchmetrics-mcp");

		const list = await rpc(access_token, "tools/list");
		const tools = list.body.result.tools as { name: string; annotations?: { readOnlyHint?: boolean } }[];
		expect(tools.map((t) => t.name).sort()).toEqual(CORE_TOOLS);
		expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);

		const campuses = await rpc(access_token, "tools/call", { name: "list_campuses", arguments: {} });
		const payload = JSON.parse(campuses.body.result.content[0].text);
		expect(payload.count).toBe(2);
		expect(churchMetricsCalls).toBe(2); // campuses and regions
	});

	it("adds the group tools, and hides giving, only when a church turns them on", async () => {
		const { access_token } = await getTokens();
		const on = { ENABLE_GROUP_TOOLS: "true" };
		const list = await rpc(access_token, "tools/list", {}, on);
		const names = (list.body.result.tools as { name: string; annotations?: { readOnlyHint?: boolean } }[]);
		expect(names.map((t) => t.name).sort()).toEqual(
			[...CORE_TOOLS, "group_get_records", "group_list_churches", "group_list_tags"].sort(),
		);
		expect(names.every((t) => t.annotations?.readOnlyHint)).toBe(true);

		const hidden = await rpc(access_token, "tools/call", { name: "list_categories", arguments: {} }, { HIDE_GIVING: "true" });
		expect(JSON.parse(hidden.body.result.content[0].text).count).toBe(2);
	});

	it("includes service notes unless a church turns them off", async () => {
		const { access_token } = await getTokens();
		const hasNotes = async (settings: Partial<Env>) => {
			const list = await rpc(access_token, "tools/list", {}, settings);
			return (list.body.result.tools as { name: string }[]).some((t) => t.name === "get_notes");
		};
		expect(await hasNotes({})).toBe(true);
		expect(await hasNotes({ HIDE_NOTES: "false" })).toBe(true);
		expect(await hasNotes({ HIDE_NOTES: "true" })).toBe(false);
		// The setting from before 0.3.0: a yes still works, and a no is still respected.
		expect(await hasNotes({ ENABLE_NOTES: "true" })).toBe(true);
		expect(await hasNotes({ ENABLE_NOTES: "false" })).toBe(false);
		expect(await hasNotes({ ENABLE_NOTES: "true", HIDE_NOTES: "true" })).toBe(false);

		const call = await rpc(
			access_token,
			"tools/call",
			{ name: "get_notes", arguments: { start_date: "2026-12-13", end_date: "2026-12-13" } },
			{ HIDE_NOTES: "true" },
		);
		expect(JSON.stringify(call.body)).not.toContain("service_notes");
	});

	it("refuses a GitHub user who isn't on the allowlist", async () => {
		githubLogin = "someone-else";
		const clientId = await register();
		const { challenge } = await pkce();
		const done = await signIn(clientId, challenge);
		expect(done.status).toBe(403);
		expect(await done.text()).toContain("isn't on this server's list");
	});

	it("matches allowlist names without regard to case", async () => {
		githubLogin = "second-user";
		const clientId = await register();
		const { challenge } = await pkce();
		expect((await signIn(clientId, challenge)).status).toBe(302);
	});

	it("cuts off access at once when someone is removed from the allowlist", async () => {
		const { access_token, refresh_token, clientId } = await getTokens();
		const removed = { ALLOWED_GITHUB_USERS: "second-user" };

		const blocked = await rpc(access_token, "tools/list", {}, removed);
		expect(blocked.status).toBe(403);

		const refresh = await call(
			"/oauth/token",
			{
				method: "POST",
				headers: { "Content-Type": "application/x-www-form-urlencoded" },
				body: new URLSearchParams({ grant_type: "refresh_token", refresh_token, client_id: clientId }),
			},
			removed,
		);
		expect(refresh.status).toBe(400);
		expect(await refresh.text()).toContain("invalid_grant");
	});

	it("refuses to start sign-in when the allowlist is empty", async () => {
		const response = await call("/authorize?response_type=code", {}, { ALLOWED_GITHUB_USERS: "" });
		expect(response.status).toBe(500);
		expect(await response.text()).toContain("ALLOWED_GITHUB_USERS");
	});

	it("escapes what a client says about itself on the consent page", async () => {
		const response = await call("/oauth/register", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				client_name: '<script>alert("x")</script>',
				redirect_uris: [REDIRECT],
				token_endpoint_auth_method: "none",
			}),
		});
		const { client_id } = (await response.json()) as { client_id: string };
		const { challenge } = await pkce();
		const page = await call(
			`/authorize?${new URLSearchParams({
				response_type: "code",
				client_id,
				redirect_uri: REDIRECT,
				code_challenge: challenge,
				code_challenge_method: "S256",
				scope: "mcp:read",
			})}`,
		);
		const html = await page.text();
		expect(html).not.toContain("<script>");
		expect(html).toContain("&#60;script&#62;");
	});
});
