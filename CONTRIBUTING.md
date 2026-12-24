# Contributing

Contributions are welcome. New tools should stay read-only for now; optional writing is planned for after 1.0. For anything big, [open an issue](https://github.com/secretfiredev/churchmetrics-mcp/issues) first so we can agree on it. See the [road to 1.0](README.md#road-to-10) for what's planned.

## Running it locally

```bash
npm test           # unit tests and an end-to-end sign-in test, all local
npm run typecheck
```

To run the server on your computer, copy `.dev.vars.example` to `.dev.vars`, fill it in, and run `npm run dev`. Local sign-in needs a second GitHub OAuth app whose callback URL is `http://localhost:8787/callback`. `.dev.vars` is ignored by git; never commit it.

## The code

- `src/index.ts`: the Worker. One Worker is both the sign-in server and the MCP server.
- `src/auth.ts`: the approval page, GitHub sign-in and the allowlist.
- `src/server.ts`: the MCP tools and their descriptions.
- `src/tools/`: what each tool does, one file per group of tools.
- `src/analytics.ts`: the calculations (totals, averages, trends, typo checks). It doesn't call the API, so other front ends can reuse it.
- `src/weeks.ts`: lines Church Metrics' week numbers up with dates.
- `src/churchmetrics.ts`: a small read-only Church Metrics API client.
- `src/time.ts`: time zones and weekend dates.

## The Church Metrics API

This server uses the [Church Metrics API](https://github.com/TangoGroup/churchmetrics-api), documented by Church Metrics. The live API differs from those docs in two ways we've found: next-page links use single quotes (`rel='next'`), and a full page can hold one item more than you asked for.
