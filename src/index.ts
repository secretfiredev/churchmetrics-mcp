// Worker entry point. One Worker is both the OAuth authorization server and the MCP server,
// so a church deploys a single Worker with a single KV namespace.

import {
	insufficientScope,
	OAuthError,
	OAuthProvider,
	type OAuthHelpers,
	type OAuthResourceAuth,
} from "@cloudflare/workers-oauth-provider";
import { createMcpHandler } from "agents/mcp/server";
import { type AuthProps, escape, handleAuthorize, handleCallback, isAllowed, page } from "./auth";
import { createServer, SERVER_VERSION } from "./server";

export interface Env {
	OAUTH_KV: KVNamespace;
	OAUTH_PROVIDER: OAuthHelpers;
	CM_EMAIL?: string;
	CM_API_KEY?: string;
	GITHUB_CLIENT_ID?: string;
	GITHUB_CLIENT_SECRET?: string;
	ALLOWED_GITHUB_USERS?: string;
	HIDE_NOTES?: string;
	ENABLE_NOTES?: string;
	ENABLE_GROUP_TOOLS?: string;
	HIDE_GIVING?: string;
}

const DAY = 86_400;
const REQUIRED_SCOPE = "mcp:read";

// The MCP endpoint. Runs only for requests with a valid access token for this server.
const apiHandler = {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		const { auth, props } = ctx as ExecutionContext & { auth: OAuthResourceAuth; props: AuthProps };
		if (!auth.scope.includes(REQUIRED_SCOPE)) {
			return insufficientScope(auth, [REQUIRED_SCOPE]);
		}
		// Checked on every call, so removing someone from the allowlist takes effect at once.
		if (!isAllowed(env, props?.login)) {
			return Response.json(
				{ error: "forbidden", error_description: "This GitHub account is no longer allowed on this server." },
				{ status: 403 },
			);
		}
		const handler = createMcpHandler(() => createServer(env), {
			allowedHostnames: [new URL(request.url).hostname],
		});
		return handler(request, env, ctx);
	},
};

// Everything else: the sign-in pages and a short home page.
const defaultHandler = {
	async fetch(request: Request, env: Env): Promise<Response> {
		const url = new URL(request.url);
		switch (url.pathname) {
			case "/authorize":
				return handleAuthorize(request, env);
			case "/callback":
				return handleCallback(request, env);
			case "/":
				return homePage(url);
			default:
				return new Response("Not found", { status: 404 });
		}
	},
};

function homePage(url: URL): Response {
	const endpoint = escape(`${url.origin}/mcp`);
	return page(
		200,
		"Church Metrics MCP server",
		`<p>This server lets Claude read this church's Church Metrics data. It can't change anything.</p>
<p>To connect, add <code>${endpoint}</code> as a custom connector in Claude, then sign in with an approved GitHub account.</p>
<p>Version ${SERVER_VERSION}. Open source from Secret Fire.</p>`,
	);
}

// Tokens are bound to the exact URL Claude connects to. Building the provider from the
// request's origin means a church doesn't have to type its Worker URL into the config.
const providers = new Map<string, OAuthProvider<Env>>();

function providerFor(origin: string): OAuthProvider<Env> {
	let provider = providers.get(origin);
	if (!provider) {
		provider = new OAuthProvider<Env>({
			apiRoute: "/mcp",
			apiHandler,
			defaultHandler,
			authorizeEndpoint: "/authorize",
			tokenEndpoint: "/oauth/token",
			clientRegistrationEndpoint: "/oauth/register",
			scopesSupported: [REQUIRED_SCOPE, "offline_access"],
			requiredScopes: [REQUIRED_SCOPE],
			resourceMetadata: {
				resource: `${origin}/mcp`,
				authorization_servers: [origin],
			},
			clientIdMetadataDocumentEnabled: true,
			accessTokenTTL: 3600,
			// A sign-in lasts while it's used at least once every 30 days, so a weekly
			// scheduled task keeps it alive.
			refreshTokenTTL: 30 * DAY,
			refreshTokenIdleTTL: 30 * DAY,
			tokenExchangeCallback: ({ grantType, props, env }) => {
				if (grantType === "refresh_token" && !isAllowed(env, (props as AuthProps)?.login)) {
					throw new OAuthError("invalid_grant", {
						description: "This GitHub account is no longer allowed on this server.",
					});
				}
			},
			onError: ({ code, description, status }) => {
				if (status >= 500) console.error("OAuth error", code, description);
			},
		});
		providers.set(origin, provider);
	}
	return provider;
}

function isServableOrigin(url: URL): boolean {
	if (url.protocol === "https:") return true;
	return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

export default {
	fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> | Response {
		const url = new URL(request.url);
		if (!isServableOrigin(url)) {
			return new Response("Use HTTPS.", { status: 400 });
		}
		return providerFor(url.origin).fetch(request, env, ctx);
	},
} satisfies ExportedHandler<Env>;
