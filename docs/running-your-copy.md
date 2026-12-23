# Running your copy

For churches that have finished [setting up](setup.md).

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

The address it prints should be the one you already use. If it isn't, you're signed in to a different Cloudflare account and have made a second copy there: see "Deployed to the wrong account" in [step 2 of the setup guide](setup.md#2-deploy-the-server-to-cloudflare). If you use more than one Cloudflare account on this computer, run `npx wrangler whoami` before you deploy.

Your keys and optional settings stay in Cloudflare, so you don't enter them again. To hear about new versions, choose **Watch → Custom → Releases** at the top of the [project page](https://github.com/secretfiredev/churchmetrics-mcp).

## Optional settings

Two switches hide data, and one adds tools:

- **Hide service notes** (`HIDE_NOTES`): leaves out `get_notes`. Notes are free text, so they can name people or include pastoral details. Everyone on your list of allowed users can ask Claude for them, so check what your staff write there, and hide them if they aren't meant for everyone who connects.
- **Hide giving** (`HIDE_GIVING`): leaves every giving category (any category whose kind is Contributions, or that's shown as currency) out of every tool, with its numbers and goals. Use it if your church limits who sees giving, so you can connect staff for attendance only. It can't spot giving mentioned in a service note, so hide the notes too if yours include it.
- **Group accounts** (`ENABLE_GROUP_TOOLS`): adds `group_list_churches`, `group_list_tags` and `group_get_records`, for church-plant networks and denominations with a Church Metrics group account. They do nothing for a single church.

To turn one on, run the matching command from the project folder and type `true` when it asks for the value. It takes effect within a minute; you don't need to deploy again.

```bash
npx wrangler secret put HIDE_NOTES
```

Use `HIDE_GIVING` or `ENABLE_GROUP_TOOLS` in place of `HIDE_NOTES` for the others. To turn one off again, run `npx wrangler secret delete` with its name. They're set like your keys so that they survive updates.

## Managing access

- **Add or remove someone:** run `npx wrangler secret put ALLOWED_GITHUB_USERS` again with the new list. It takes effect at once. Someone you remove is cut off on their next request, even if they're already connected.
- **Change the Church Metrics key:** reset it in Church Metrics, then run `npx wrangler secret put CM_API_KEY` with the new one.
- **Sign everyone out:** in the Cloudflare dashboard, open **Storage & Databases → Workers KV**, open the namespace whose name starts with `churchmetrics-mcp`, and delete its entries. Everyone signs in again next time.
- **Turn it off:** delete the Worker from **Workers & Pages** in the Cloudflare dashboard, and delete the OAuth app in GitHub.

You can also change any secret in the Cloudflare dashboard under **Workers & Pages → churchmetrics-mcp → Settings → Variables and Secrets**.

## Limits and costs

Everything here fits Cloudflare's free plan:

- 100,000 requests a day. A question in Claude uses a handful.
- Each tool call can make up to 40 requests to Church Metrics. A long trend across many campuses and categories may hit that. The tools then keep the most recent weeks, leave the oldest out of every figure, and say which weekends they didn't get to.
- The free plan allows 10 milliseconds of computing time per request. Most questions fit easily. A two-year trend for a large multisite church might not; if a tool fails with a Cloudflare error, ask for a shorter range, or move to the Workers Paid plan ($5 a month), which allows far more.
- Church Metrics allows 5,000 API requests an hour per account.
- Sign-ins are stored in Workers KV, which allows 1,000 writes a day on the free plan. Each sign-in and each hourly token refresh uses a few, which is plenty for a church staff.
