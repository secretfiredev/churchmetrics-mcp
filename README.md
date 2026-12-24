# Church Metrics MCP server

Let Claude read your church's [Church Metrics](https://churchmetrics.com) numbers and answer questions about them: how this weekend compares with last weekend or last year, where attendance and giving are heading, how you're doing against your goals, and whether everyone has entered their numbers.

**New here?** [See a sample question and answer](https://secretfire.io/church-metrics), with a plain-English overview for church staff.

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

## Set it up (about 45 minutes)

You'll need a Church Metrics admin login, a free Cloudflare account for your church, and a GitHub account for each person who will connect. Then choose how you'd like to do it.

### Set up with Claude

Claude runs most of the commands and explains each step. You sign in to your accounts and enter your own keys.

1. Open the [Claude desktop app](https://claude.com/download) and choose the **Code** tab. It needs a paid Claude plan.
2. Pick a folder on your computer for the project to go in.
3. Copy this prompt and send it:

```text
Help me set up the Church Metrics MCP server for my church:
https://github.com/secretfiredev/churchmetrics-mcp

Read docs/setup.md in that project first, then take me through it one step at a time. I may not be technical, so explain each step in plain words.

- Check what's already installed on my computer, and ask me before you install anything.
- Run the commands you can. Tell me exactly what to do when a step needs me in a browser. If a command needs me to answer a question, give it to me to run.
- Never ask me to share an API key, password or client secret with you. When a step needs one, tell me how to open a terminal in the project folder, give me the command to run there, and wait until I say it's done.
- Before you deploy, tell me which Cloudflare account and web address you're about to use, and wait for my OK.
- At the end, help me connect Claude, then check with me that last weekend's numbers match what I see in Church Metrics.
```

**Don't paste your keys into the chat,** even if you're asked to. Only type them into the terminal.

### Set up manually

**[Follow the setup guide →](docs/setup.md)** You'll copy a few commands into a terminal. This works with any Claude plan.

## Guides

- **[Set up your own copy](docs/setup.md):** every step, and a prompt for a weekly attendance report.
- **[Running your copy](docs/running-your-copy.md):** updates, hiding giving or service notes, who can connect, limits and costs.
- **[How the numbers are counted](docs/how-numbers-are-counted.md):** what counts as a weekend, which categories are added up, and how special services are handled.
- **[Security and your data](SECURITY.md):** what's stored, who sees it, and how to report a problem.
- **[Contributing](CONTRIBUTING.md):** running it locally and how the code is organized.

## Your data, in short

- Your Church Metrics numbers aren't stored, and Secret Fire never sees them or your key.
- Claude does see the numbers it needs to answer you, and service notes unless you hide them. Notes can name people.
- You can [hide giving and service notes](docs/running-your-copy.md#optional-settings) from everyone who connects.

## Road to 1.0

Version 1.0 will mean you can rely on this server: its numbers have been proven at more than one church, and an update won't change how it behaves without a clear warning. This is a plan, not a promise, and the order may change.

**Before 1.0**

- [ ] **Explain unusual weeks.** Trends point out weeks that are well above or below normal, with the service notes and events that might explain them.
- [ ] **Control who sees what.** Choose which people can see giving and service notes, instead of hiding them from everyone.
- [ ] **Work with other AI assistants.** This server uses the open Model Context Protocol (MCP), so other assistants that accept custom MCP servers, such as ChatGPT and Gemini, should be able to connect. Each one needs testing and its own setup steps first. Only Claude is supported today.
- [ ] **Update notices.** The server's home page says when a newer version is out.
- [ ] **Proven at more churches.** At least one more church sets it up from the setup guide alone, and weekly reports match Church Metrics for a couple of months, including a Christmas or Easter.

**Also planned, but 1.0 won't wait for them**

- [ ] **Longer comparisons for large churches.** A setting that lets churches on Cloudflare's paid plan read more data for each question.
- [ ] **A built-in weekly report.** The report instructions come with the server, so you don't have to copy them from the setup guide.
- [ ] **A setup checker.** A page that tells you what's missing and whether your Church Metrics key works.

**After 1.0**

- [ ] **Optional writing.** Let the people you choose enter weekend numbers and service notes, or correct a wrong one, by asking Claude. It will be off unless your church turns it on, and you'll see each change and approve it before it's saved. Until then, this server stays read-only.

**Not planned**

- Deleting anything in Church Metrics, or changing its campuses, categories, service times or users. Those stay in Church Metrics itself.
- A shared server run by Secret Fire. Each church keeps its own copy and its own key.

Want something that isn't here, or willing to test it at your church? [Open an issue](https://github.com/secretfiredev/churchmetrics-mcp/issues). Issues are public, so leave out API keys and anything private.

## License

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
