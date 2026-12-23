# Church Metrics MCP server

Let Claude read your church's [Church Metrics](https://churchmetrics.com) numbers and answer questions about them: how this weekend compares with last weekend or last year, where attendance and giving are heading, how you're doing against your goals, and whether everyone has entered their numbers.

Each church runs its own copy on its own free Cloudflare account. Your Church Metrics key stays in your Cloudflare account, and only the GitHub accounts you approve can connect.

It's **read-only**. The server can't create, change or delete anything in Church Metrics.

Free and open source from [Secret Fire](https://secretfire.io), under the Apache 2.0 license. It isn't made or endorsed by Church Metrics. See what's planned on the [road to 1.0](#road-to-10).

## What Claude can do with it

Every tool only reads. They fall into three groups.

**How your church is set up**

| Tool | What it does |
| --- | --- |
| `list_campuses` | Your campuses, with their ids, regions and time zones |
| `list_categories` | What you track (adult attendance, kids, giving, salvations...) and each category's kind |
| `list_regions` | Your regions and the campuses in each, if you use regions |
| `list_events` | Your events, such as Easter or Christmas Eve |
| `list_service_times` | Each campus's service schedule, including upcoming event services |
| `get_organization` | Your church's name, currency and city |

**The numbers**

| Tool | What it does |
| --- | --- |
| `get_records` | Every number entered between two dates, with totals by campus and category |
| `get_record` | One record by its id |
| `get_goals` | The goals you've set in Church Metrics (it calls them projections) |
| `get_notes` | The notes staff type for each service, such as "snowstorm" or "baptism Sunday", which help explain an unusual week |

**Answers**

| Tool | What it does |
| --- | --- |
| `compare_weekends` | One weekend against the weekend before, the same weekend last year, the 4-week average, or any other weekend, by campus and region |
| `weekly_trend` | Weekly totals over up to two years, with a rolling 4-week average, highs and lows, and whether numbers are rising or falling, by campus, region or category |
| `compare_periods` | The weekly average over a season against the same season last year or the one before ("this fall against last fall") |
| `goal_progress` | Actual numbers against your goals, by campus and category |
| `check_data_entry` | Which campuses haven't entered numbers, which have fewer services or categories than usual, and values that look like typos |
| `calculate_ratio` | One category divided by another: giving per attender, kids as a share of adults, baptisms per 100 |
| `event_history` | One event, such as Easter, each year it was held |

Every answer tool works for any category, not only attendance: ask about giving, baptisms or salvations the same way.

Things you can ask:

- "How did attendance this weekend compare with last weekend, and with the same weekend last year?"
- "Is anyone missing numbers for this weekend? Anything look like a typo?"
- "Show me the last six months of attendance by campus. Which campuses are growing?"
- "How is this fall going compared with last fall?"
- "Are we on track for our attendance goals this quarter?"
- "What's our giving per adult attender this year, by campus?"
- "How has Easter attendance changed over the last five years?"
- "Attendance dropped in the middle of January. Do the service notes say why?"

### Optional settings

Two switches hide data, and one adds tools:

- **Hide service notes** (`HIDE_NOTES`): leaves out `get_notes`. Notes are free text, so they can name people or include pastoral details. Everyone on your list of allowed users can ask Claude for them, so check what your staff write there, and hide them if they aren't meant for everyone who connects.
- **Hide giving** (`HIDE_GIVING`): leaves every giving category (any category whose kind is Contributions, or that's shown as currency) out of every tool, with its numbers and goals. Use it if your church limits who sees giving, so you can connect staff for attendance only. It can't spot giving mentioned in a service note, so hide the notes too if yours include it.
- **Group accounts** (`ENABLE_GROUP_TOOLS`): adds `group_list_churches`, `group_list_tags` and `group_get_records`, for church-plant networks and denominations with a Church Metrics group account. They do nothing for a single church.

To turn one on, run the matching command from the project folder and type `true` when it asks for the value. It takes effect within a minute; you don't need to deploy again.

```bash
npx wrangler secret put HIDE_NOTES
```

Use `HIDE_GIVING` or `ENABLE_GROUP_TOOLS` in place of `HIDE_NOTES` for the others. To turn one off again, run `npx wrangler secret delete` with its name. They're set like your keys so that they survive updates.

## Set it up (about 45 minutes)

You'll need:

- A **Church Metrics admin account**. Only admins have API keys. We suggest a separate admin login just for this server, such as `api@yourchurch.org`, so you can turn it off without affecting a real person.
- A free **Cloudflare account** for your church: [dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up). Use one the church controls, not your personal one, so the server doesn't depend on one person.
- A **GitHub account** for each person who will connect. Free accounts are fine.
- **Node.js 22.19 or newer** on the computer you set it up from: [nodejs.org](https://nodejs.org).
- **Git**, to download the project and get updates later. Macs offer to install it the first time you run a `git` command; on Windows, get it from [git-scm.com](https://git-scm.com).

### 1. Get your Church Metrics API key

Sign in to Church Metrics as the admin account, open your profile page, and copy the API key there. Keep it somewhere safe for step 4. Don't email it or paste it into a chat.

### 2. Deploy the server to Cloudflare

Open a terminal and download the project:

```bash
git clone https://github.com/secretfiredev/churchmetrics-mcp.git
```

```bash
cd churchmetrics-mcp
```

(Without Git, you can choose **Code → Download ZIP** on this page, unzip it, and open a terminal in that folder instead. You'll need Git to get updates easily, though.)

Install what it needs:

```bash
npm install
```

**Sign in to your church's Cloudflare account.** This opens a browser:

```bash
npx wrangler login
```

Then check which account you're in:

```bash
npx wrangler whoami
```

It lists the accounts this sign-in can use. Your church's should be there. If it isn't, run `npx wrangler logout`, sign in to the right account at [dash.cloudflare.com](https://dash.cloudflare.com), and run `npx wrangler login` again.

**Choose your web address.** Your server's address will look like this:

```
https://churchmetrics-mcp.yourchurch.workers.dev
```

The `yourchurch` part is a name that belongs to your whole Cloudflare account. Cloudflare may already have picked one, sometimes from the name of the person who signed up. To see or change it, open [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) in your church's account and choose **Change** next to **Your subdomain**. If you don't see one there, the next command asks you for it.

Settle on the name now, because steps 3 and 5 use the full address. If your church already runs other things on Cloudflare Workers, changing the name changes their `workers.dev` addresses too.

**Create the server:**

```bash
npx wrangler deploy
```

If it asks you to select an account, choose your church's. It creates the server and the storage it needs, then prints the address. That's your **server address**. Open it in a browser: you should see a short page about the server. It can't do anything yet, because it has no keys.

<details>
<summary>Deployed to the wrong account, or need to change the address later?</summary>

**Wrong account:** in that account's Cloudflare dashboard, open **Workers & Pages → churchmetrics-mcp → Settings** and delete the Worker. Then run `npx wrangler logout`, and start again from `npx wrangler login` above. Keys don't move between accounts, so add them again in step 4.

**New address:** change the name as described above. Then update both URLs in your GitHub OAuth app (step 3), and remove the connector in Claude and add it again with the new address (step 5). Your keys stay as they are.

</details>

### 3. Create a GitHub sign-in for your server

This lets people sign in with GitHub. It doesn't give the server access to anyone's code.

1. Go to [github.com/settings/developers](https://github.com/settings/developers) and choose **New OAuth App**. (To have your church's GitHub organization own it instead, use the organization's **Settings → Developer settings → OAuth Apps**.)
2. Fill in:
   - **Application name:** `Church Metrics for Claude` (anything you like)
   - **Homepage URL:** your server address
   - **Authorization callback URL:** your server address followed by `/callback`, for example `https://churchmetrics-mcp.yourchurch.workers.dev/callback`
3. Choose **Register application**.
4. Copy the **Client ID**.
5. Choose **Generate a new client secret** and copy it. GitHub only shows it once.

### 4. Add your keys to Cloudflare

Run each command below. Each one asks you to type or paste the value, and stores it encrypted in your Cloudflare account. Nothing is saved in this folder.

```bash
npx wrangler secret put CM_EMAIL
```

The Church Metrics admin's email address.

```bash
npx wrangler secret put CM_API_KEY
```

The API key from step 1.

```bash
npx wrangler secret put GITHUB_CLIENT_ID
```

```bash
npx wrangler secret put GITHUB_CLIENT_SECRET
```

The two values from step 3.

```bash
npx wrangler secret put ALLOWED_GITHUB_USERS
```

The GitHub usernames allowed to connect, separated by commas, for example `pastor-jane, ops-sam`. Anyone not on this list is turned away after signing in. If the list is empty, nobody can connect.

### 5. Connect Claude

In Claude, open **Settings → Connectors**, choose **Add custom connector**, and enter your server address followed by `/mcp`:

```
https://churchmetrics-mcp.yourchurch.workers.dev/mcp
```

Claude asks you to approve the connection, then sends you to GitHub to sign in. After that, ask Claude something like "List our campuses in Church Metrics" to check it works.

On a Claude Team or Enterprise plan, an owner may need to add the connector for your organization first.

In Claude Code:

```bash
claude mcp add --transport http churchmetrics https://churchmetrics-mcp.yourchurch.workers.dev/mcp
```

Then run `/mcp` in Claude Code to sign in.

### A weekly attendance report

Once it's connected, you can create a scheduled task in Claude that runs every Monday morning with a prompt like this:

> Use Church Metrics to write this week's attendance report for our leadership team. First check that every campus has entered its numbers and flag anything that looks like a typo. Then compare this past weekend with the weekend before and with the same weekend last year, by campus, and say how we're doing against our attendance goals if we have any. If a campus's numbers look unusual, check the service notes for a reason. Keep it short: the total, each campus's change, anything missing, and any special events.

A sign-in lasts as long as it's used at least once every 30 days, so a weekly task keeps it alive.

## Updating

When a new version comes out, open a terminal in the project folder and run:

```bash
git pull
```

```bash
npm install
```

```bash
npx wrangler deploy
```

The address it prints should be the one you already use. If it isn't, you're signed in to a different Cloudflare account and have made a second copy there: see "Deployed to the wrong account" in [step 2](#2-deploy-the-server-to-cloudflare). If you use more than one Cloudflare account on this computer, run `npx wrangler whoami` before you deploy.

Your keys and optional settings stay in Cloudflare, so you don't enter them again. To hear about new versions, choose **Watch → Custom → Releases** at the top of this page.

## Managing access

- **Add or remove someone:** run `npx wrangler secret put ALLOWED_GITHUB_USERS` again with the new list. It takes effect at once. Someone you remove is cut off on their next request, even if they're already connected.
- **Change the Church Metrics key:** reset it in Church Metrics, then run `npx wrangler secret put CM_API_KEY` with the new one.
- **Sign everyone out:** in the Cloudflare dashboard, open **Storage & Databases → Workers KV**, open the namespace whose name starts with `churchmetrics-mcp`, and delete its entries. Everyone signs in again next time.
- **Turn it off:** delete the Worker from **Workers & Pages** in the Cloudflare dashboard, and delete the OAuth app in GitHub.

You can also change any secret in the Cloudflare dashboard under **Workers & Pages → churchmetrics-mcp → Settings → Variables and Secrets**.

## How the numbers are counted

- A weekend is the Saturday and Sunday ending on a given Sunday, by each campus's own time zone.
- Church Metrics numbers each week (its "week reference"). The tools line those numbers up with dates using your own records, then count each week the way Church Metrics does, so a Saturday night service counts toward the Sunday after it. "Last year" means 52 weeks earlier, so it's always the same weekend of the year.
- By default it adds up every category whose kind is **Attendance**. If one of your categories already includes another (a "Total" that includes "Kids", say), pass the categories you want, or ask Claude to use only certain ones. The tool says which categories it added up.
- Special event services (Easter, Christmas Eve) count when Church Metrics marks them as replacing a regular service. Other events are left out and listed in the notes. Ask Claude to include all events if you want them counted.
- The total change counts only campuses with numbers on both weekends, so a campus that hasn't entered its numbers yet doesn't look like a drop. Trends flag weeks where fewer campuses reported, and period comparisons use weekly averages, so a missing week doesn't drag the average down.
- Goal progress compares only weeks that have both a goal and numbers.
- The typo check compares each number with the median for the same campus and category over the weeks before, and flags anything under 40% or over 2.5 times that.

If your numbers don't match what you see in Church Metrics, please [open an issue](../../issues) with what you expected. Leave out your API key and any personal details.

## Limits and costs

Everything here fits Cloudflare's free plan:

- 100,000 requests a day. A question in Claude uses a handful.
- Each tool call can make up to 40 requests to Church Metrics. A long trend across many campuses and categories may hit that. The tools then keep the most recent weeks, leave the oldest out of every figure, and say which weekends they didn't get to.
- The free plan allows 10 milliseconds of computing time per request. Most questions fit easily. A two-year trend for a large multisite church might not; if a tool fails with a Cloudflare error, ask for a shorter range, or move to the Workers Paid plan ($5 a month), which allows far more.
- Church Metrics allows 5,000 API requests an hour per account.
- Sign-ins are stored in Workers KV, which allows 1,000 writes a day on the free plan. Each sign-in and each hourly token refresh uses a few, which is plenty for a church staff.

## Your data

What a church's own copy of this server keeps, and where:

- **Your Church Metrics numbers aren't stored.** The server fetches them from Church Metrics when Claude asks a question, works out the answer, and forgets them.
- **Sign-in records are stored** in Workers KV in your Cloudflare account: which GitHub usernames have connected, and the tokens Claude uses. They expire after 30 days without use.
- **Error logs** stay in your Cloudflare account for a few days, for troubleshooting. They contain error messages, never your API key or your numbers. Per-request logs, which would record visitors' IP addresses, are turned off.
- **Secret Fire sees nothing.** The server runs in your Cloudflare account, not ours, and sends nothing to Secret Fire.
- **Claude sees the answers.** When Claude uses a tool, the results go to Anthropic as part of your conversation, under your Claude plan's terms. That includes service notes, which may name people. If your church has rules about sharing attendance, giving or personal details with AI services, check them first. `HIDE_NOTES` and `HIDE_GIVING` leave those tools and categories out.
- **Church Metrics** gets the same requests your admins make when they use it, made with your admin's API key.

## Security

- The Church Metrics email and API key are Cloudflare secrets. They aren't in the code, in this repository, or sent to Claude.
- The server only sends `GET` requests to Church Metrics, and only to `churchmetrics.com`.
- It never reads your Church Metrics users list, and it leaves out your church's street address and phone number.
- Service notes and giving can each be hidden from everyone who connects.
- GitHub checks this project's dependencies for known security problems (Dependabot), so fixes come quickly. Update your copy when a release says it includes a security fix.
- Sign-in uses OAuth 2.1 with PKCE through [Cloudflare's OAuth provider library](https://github.com/cloudflare/workers-oauth-provider). Claude gets a token for this server only; it never sees your GitHub or Church Metrics credentials.
- The server asks GitHub only for your public profile, uses it once to learn your username, and doesn't keep the GitHub token.
- The allowlist is checked at sign-in, on every request and on every token refresh.

To report a security problem, use **Report a vulnerability** on this repository's **Security** tab instead of opening a public issue.

## Road to 1.0

Version 1.0 will mean you can rely on this server: its numbers have been proven at more than one church, and an update won't change how it behaves without a clear warning. This is a plan, not a promise, and the order may change.

**Before 1.0**

- [ ] **Explain unusual weeks.** Trends point out weeks that are well above or below normal, with the service notes and events that might explain them.
- [ ] **Control who sees what.** Choose which people can see giving and service notes, instead of hiding them from everyone.
- [ ] **Work with other AI assistants.** This server uses the open Model Context Protocol (MCP), so other assistants that accept custom MCP servers, such as ChatGPT and Gemini, should be able to connect. Each one needs testing and its own setup steps first. Only Claude is supported today.
- [ ] **Update notices.** The server's home page says when a newer version is out.
- [ ] **Proven at more churches.** At least one more church sets it up from this page alone, and weekly reports match Church Metrics for a couple of months, including a Christmas or Easter.

**Also planned, but 1.0 won't wait for them**

- [ ] **Longer comparisons for large churches.** A setting that lets churches on Cloudflare's paid plan read more data for each question.
- [ ] **A built-in weekly report.** The report instructions come with the server, so you don't have to copy them from this page.
- [ ] **A setup checker.** A page that tells you what's missing and whether your Church Metrics key works.

**Not planned**

- Adding or changing anything in Church Metrics. This server will stay read-only.
- A shared server run by Secret Fire. Each church keeps its own copy and its own key.

Want something that isn't here, or willing to test it at your church? [Open an issue](../../issues). Issues are public, so leave out API keys and anything private.

## For developers

```bash
npm test           # unit tests and an end-to-end sign-in test, all local
npm run typecheck
```

To run the server on your computer, copy `.dev.vars.example` to `.dev.vars`, fill it in, and run `npm run dev`. Local sign-in needs a second GitHub OAuth app whose callback URL is `http://localhost:8787/callback`. `.dev.vars` is ignored by git; never commit it.

The code:

- `src/index.ts`: the Worker. One Worker is both the sign-in server and the MCP server.
- `src/auth.ts`: the approval page, GitHub sign-in and the allowlist.
- `src/server.ts`: the MCP tools and their descriptions.
- `src/tools/`: what each tool does, one file per group of tools.
- `src/analytics.ts`: the calculations (totals, averages, trends, typo checks). It doesn't call the API, so other front ends can reuse it.
- `src/weeks.ts`: lines Church Metrics' week numbers up with dates.
- `src/churchmetrics.ts`: a small read-only Church Metrics API client.
- `src/time.ts`: time zones and weekend dates.

This server uses the [Church Metrics API](https://github.com/TangoGroup/churchmetrics-api), documented by Church Metrics. The live API differs from those docs in two ways we've found: next-page links use single quotes (`rel='next'`), and a full page can hold one item more than you asked for.

Contributions are welcome. New tools should stay read-only.

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
