// Sign-in pages: a consent page, then GitHub, then a check against the church's allowlist.
//
// The flow follows the Workers OAuth Provider guide for signing in through another
// provider: consent per MCP client first, then a browser-bound GitHub redirect with PKCE.
// The GitHub token is used once to read who signed in and is never stored.

import {
	AuthorizationError,
	authorizationErrorRedirect,
	CimdFetchError,
	type ConsentDescription,
	type OAuthHelpers,
} from "@cloudflare/workers-oauth-provider";

export interface AuthEnv {
	OAUTH_PROVIDER: OAuthHelpers;
	GITHUB_CLIENT_ID?: string;
	GITHUB_CLIENT_SECRET?: string;
	ALLOWED_GITHUB_USERS?: string;
}

export interface AuthProps {
	login: string;
	githubId: number;
}

const USER_AGENT = "churchmetrics-mcp";

// ALLOWED_GITHUB_USERS is a comma- or space-separated list of GitHub usernames. An empty
// list lets no one in.
export function allowedUsers(env: Pick<AuthEnv, "ALLOWED_GITHUB_USERS">): Set<string> {
	return new Set(
		(env.ALLOWED_GITHUB_USERS ?? "")
			.split(/[\s,]+/)
			.map((name) => name.trim().replace(/^@/, "").toLowerCase())
			.filter(Boolean),
	);
}

export function isAllowed(env: Pick<AuthEnv, "ALLOWED_GITHUB_USERS">, login: string | undefined): boolean {
	return !!login && allowedUsers(env).has(login.toLowerCase());
}

export async function handleAuthorize(request: Request, env: AuthEnv): Promise<Response> {
	const setupProblem = missingSetup(env);
	if (setupProblem) return page(500, "Setup isn't finished", `<p>${escape(setupProblem)}</p>`);

	const oauth = env.OAUTH_PROVIDER;
	try {
		if (request.method === "GET") {
			const authRequest = await oauth.parseAuthRequest(request);
			const details = await oauth.describeConsent(authRequest); // before beginConsent: a failed lookup leaves nothing stored
			const consent = await oauth.beginConsent(authRequest);
			consent.headers.set("Content-Type", "text/html; charset=utf-8");
			return new Response(consentPage(details, consent.handle), { headers: consent.headers });
		}

		if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });

		const form = await request.formData();
		const handle = String(form.get("handle") ?? "");
		if (form.get("decision") !== "approve") {
			const denied = await oauth.denyConsent(request, handle);
			return new Response(null, { status: 302, headers: denied.headers });
		}

		const approved = await oauth.approveConsent(request, handle);
		const verifier = randomToken();
		const { state, headers } = await oauth.beginUpstream(approved.request, {
			data: { verifier },
			headers: approved.headers,
		});

		const github = new URL("https://github.com/login/oauth/authorize");
		github.searchParams.set("client_id", env.GITHUB_CLIENT_ID ?? "");
		github.searchParams.set("redirect_uri", new URL("/callback", request.url).toString());
		github.searchParams.set("scope", ""); // public profile only
		github.searchParams.set("state", state);
		github.searchParams.set("code_challenge", await sha256Base64Url(verifier));
		github.searchParams.set("code_challenge_method", "S256");
		github.searchParams.set("allow_signup", "false");
		headers.set("Location", github.toString());
		return new Response(null, { status: 302, headers });
	} catch (error) {
		return authErrorResponse(error);
	}
}

export async function handleCallback(request: Request, env: AuthEnv): Promise<Response> {
	const oauth = env.OAUTH_PROVIDER;
	try {
		const { request: original, data, headers } = await oauth.finishUpstream<{ verifier: string }>(request);
		const params = new URL(request.url).searchParams;

		if (params.get("error")) {
			headers.set("Location", authorizationErrorRedirect(original, "access_denied"));
			return new Response(null, { status: 302, headers });
		}

		const code = params.get("code");
		if (!code) return page(400, "Sign-in failed", "<p>GitHub didn't return a sign-in code. Try again.</p>");

		const user = await githubUser(env, code, data.verifier, new URL("/callback", request.url).toString());
		if (!user) {
			return page(502, "Sign-in failed", "<p>GitHub didn't confirm who signed in. Try again in a moment.</p>");
		}

		if (!isAllowed(env, user.login)) {
			return page(
				403,
				"This GitHub account isn't allowed",
				`<p>You signed in as <strong>${escape(user.login)}</strong>, which isn't on this server's list of allowed GitHub accounts.</p>
<p>Ask whoever set up this server to add your GitHub username to <code>ALLOWED_GITHUB_USERS</code>, then connect again.</p>`,
			);
		}

		const props: AuthProps = { login: user.login, githubId: user.id };
		const { redirectTo } = await oauth.completeAuthorization({
			request: original,
			userId: String(user.id),
			metadata: { login: user.login },
			scope: original.scope,
			props,
		});
		headers.set("Location", redirectTo);
		return new Response(null, { status: 302, headers });
	} catch (error) {
		return authErrorResponse(error);
	}
}

async function githubUser(
	env: AuthEnv,
	code: string,
	verifier: string,
	redirectUri: string,
): Promise<{ id: number; login: string } | null> {
	const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
		method: "POST",
		headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": USER_AGENT },
		body: JSON.stringify({
			client_id: env.GITHUB_CLIENT_ID,
			client_secret: env.GITHUB_CLIENT_SECRET,
			code,
			code_verifier: verifier,
			redirect_uri: redirectUri,
		}),
	});
	if (!tokenResponse.ok) return null;
	const token = (await tokenResponse.json()) as { access_token?: string };
	if (!token.access_token) return null;

	const userResponse = await fetch("https://api.github.com/user", {
		headers: {
			Authorization: `Bearer ${token.access_token}`,
			Accept: "application/vnd.github+json",
			"User-Agent": USER_AGENT,
		},
	});
	if (!userResponse.ok) return null;
	const user = (await userResponse.json()) as { id?: number; login?: string };
	if (typeof user.id !== "number" || typeof user.login !== "string") return null;
	return { id: user.id, login: user.login };
}

function missingSetup(env: AuthEnv): string | null {
	const missing = ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "ALLOWED_GITHUB_USERS"].filter(
		(name) => !env[name as keyof AuthEnv],
	);
	return missing.length
		? `This server is missing ${missing.join(", ")}. Add ${missing.length > 1 ? "them" : "it"} as Worker secrets and deploy again.`
		: null;
}

function authErrorResponse(error: unknown): Response {
	if (error instanceof AuthorizationError && error.redirectTo) {
		return Response.redirect(error.redirectTo, 302);
	}
	if (error instanceof AuthorizationError) {
		return page(400, "Sign-in couldn't continue", `<p>${escape(error.description)}</p><p>Start connecting again from Claude.</p>`);
	}
	if (error instanceof CimdFetchError) {
		return page(400, "Sign-in couldn't continue", "<p>The app asking for access couldn't be verified.</p>");
	}
	throw error;
}

function consentPage(details: ConsentDescription, handle: string): string {
	const name = escape(details.clientName);
	const origin = details.clientDomain
		? `Published by <strong>${escape(details.clientDomain)}</strong>.`
		: "This app registered itself, so its name isn't verified.";
	const loopback = details.redirectIsLoopback
		? "<p><strong>This sends access to an app on your computer.</strong> Continue only if you just started connecting from it.</p>"
		: "";
	return document(
		`Allow ${name}?`,
		`<h1>Allow ${name} to read your Church Metrics data?</h1>
<p>${origin} Access will be sent to <strong>${escape(details.redirectHost)}</strong>.</p>
${loopback}
<p>It will be able to read campuses, categories and records. It can't change anything.</p>
<p>You'll sign in with GitHub next. Only GitHub accounts this church has approved can finish.</p>
<form method="post">
<input type="hidden" name="handle" value="${escape(handle)}">
<p><button name="decision" value="approve">Continue with GitHub</button> <button name="decision" value="deny">Cancel</button></p>
</form>`,
	);
}

export function page(status: number, title: string, body: string): Response {
	return new Response(document(escape(title), `<h1>${escape(title)}</h1>${body}`), {
		status,
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self' https://github.com",
			"X-Frame-Options": "DENY",
			"Cache-Control": "no-store",
		},
	});
}

function document(title: string, body: string): string {
	return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
body{font-family:system-ui,sans-serif;max-width:36rem;margin:3rem auto;padding:0 1.25rem;line-height:1.5;color:#1f2328}
h1{font-size:1.4rem}
button{font:inherit;padding:.5rem 1rem;margin-right:.5rem;border-radius:6px;border:1px solid #888;background:#fff;cursor:pointer}
button[value=approve]{background:#1f2328;color:#fff;border-color:#1f2328}
code{background:#f3f3f3;padding:0 .25rem;border-radius:4px}
</style>
<body>
${body}
</body>
</html>`;
}

export function escape(value: string): string {
	return value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function randomToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return base64Url(bytes);
}

async function sha256Base64Url(value: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
	return base64Url(new Uint8Array(digest));
}

function base64Url(bytes: Uint8Array): string {
	return btoa(String.fromCharCode(...bytes))
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");
}
