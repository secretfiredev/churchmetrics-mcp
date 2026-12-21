import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
	plugins: [
		cloudflareTest({
			wrangler: { configPath: "./wrangler.jsonc" },
			miniflare: {
				// Test-only values. Real ones are Worker secrets.
				bindings: {
					CM_EMAIL: "admin@example.org",
					CM_API_KEY: "test-key",
					GITHUB_CLIENT_ID: "test-client-id",
					GITHUB_CLIENT_SECRET: "test-client-secret",
					ALLOWED_GITHUB_USERS: "allowed-user, Second-User",
				},
			},
		}),
	],
});
