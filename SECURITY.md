# Security and your data

## Reporting a security problem

To report a security problem, use [Report a vulnerability](https://github.com/secretfiredev/churchmetrics-mcp/security/advisories/new) instead of opening a public issue.

## Your data

What a church's own copy of this server keeps, and where:

- **Your Church Metrics numbers aren't stored.** The server fetches them from Church Metrics when Claude asks a question, works out the answer, and forgets them.
- **Sign-in records are stored** in Workers KV in your Cloudflare account: which GitHub usernames have connected, and the tokens Claude uses. They expire after 30 days without use.
- **Error logs** stay in your Cloudflare account for a few days, for troubleshooting. They contain error messages, never your API key or your numbers. Per-request logs, which would record visitors' IP addresses, are turned off.
- **Secret Fire sees nothing.** The server runs in your Cloudflare account, not ours, and sends nothing to Secret Fire.
- **Claude sees the answers.** When Claude uses a tool, the results go to Anthropic as part of your conversation, under your Claude plan's terms. That includes service notes, which may name people. If your church has rules about sharing attendance, giving or personal details with AI services, check them first. `HIDE_NOTES` and `HIDE_GIVING` leave those tools and categories out.
- **Church Metrics** gets the same requests your admins make when they use it, made with your admin's API key.

## How it's protected

- The Church Metrics email and API key are Cloudflare secrets. They aren't in the code, in this repository, or sent to Claude.
- The server only sends `GET` requests to Church Metrics, and only to `churchmetrics.com`.
- It never reads your Church Metrics users list, and it leaves out your church's street address and phone number.
- Service notes and giving can each be hidden from everyone who connects.
- GitHub checks this project's dependencies for known security problems (Dependabot), so fixes come quickly. Update your copy when a release says it includes a security fix.
- Sign-in uses OAuth 2.1 with PKCE through [Cloudflare's OAuth provider library](https://github.com/cloudflare/workers-oauth-provider). Claude gets a token for this server only; it never sees your GitHub or Church Metrics credentials.
- The server asks GitHub only for your public profile, uses it once to learn your username, and doesn't keep the GitHub token.
- The allowlist is checked at sign-in, on every request and on every token refresh.
