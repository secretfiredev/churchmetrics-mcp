# Set up your own copy

This takes about 45 minutes. When you're done, see [Running your copy](running-your-copy.md) for updates, optional settings and managing who can connect.

Would you rather have help? [Set up with Claude](../README.md#set-up-with-claude) has a prompt that gets Claude to take you through these same steps.

You'll need:

- A **Church Metrics admin account**. Only admins have API keys. We suggest a separate admin login just for this server, such as `api@yourchurch.org`, so you can turn it off without affecting a real person.
- A free **Cloudflare account** for your church: [dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up). Use one the church controls, not your personal one, so the server doesn't depend on one person.
- A **GitHub account** for each person who will connect. Free accounts are fine.
- **Node.js 22.19 or newer** on the computer you set it up from: [nodejs.org](https://nodejs.org).
- **Git**, to download the project and get updates later. Macs offer to install it the first time you run a `git` command; on Windows, get it from [git-scm.com](https://git-scm.com).

## 1. Get your Church Metrics API key

Sign in to Church Metrics as the admin account, open your profile page, and copy the API key there. Keep it somewhere safe for step 4. Don't email it or paste it into a chat.

## 2. Deploy the server to Cloudflare

Open a terminal and download the project:

```bash
git clone https://github.com/secretfiredev/churchmetrics-mcp.git
```

```bash
cd churchmetrics-mcp
```

(Without Git, you can choose **Code → Download ZIP** on the [project page](https://github.com/secretfiredev/churchmetrics-mcp), unzip it, and open a terminal in that folder instead. You'll need Git to get updates easily, though.)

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

## 3. Create a GitHub sign-in for your server

This lets people sign in with GitHub. It doesn't give the server access to anyone's code.

1. Go to [github.com/settings/developers](https://github.com/settings/developers) and choose **New OAuth App**. (To have your church's GitHub organization own it instead, use the organization's **Settings → Developer settings → OAuth Apps**.)
2. Fill in:
   - **Application name:** `Church Metrics for Claude` (anything you like)
   - **Homepage URL:** your server address
   - **Authorization callback URL:** your server address followed by `/callback`, for example `https://churchmetrics-mcp.yourchurch.workers.dev/callback`
3. Choose **Register application**.
4. Copy the **Client ID**.
5. Choose **Generate a new client secret** and copy it. GitHub only shows it once.

## 4. Add your keys to Cloudflare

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

## 5. Connect Claude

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

## A weekly attendance report

Once it's connected, you can create a scheduled task in Claude that runs every Monday morning with a prompt like this:

> Use Church Metrics to write this week's attendance report for our leadership team. First check that every campus has entered its numbers and flag anything that looks like a typo. Then compare this past weekend with the weekend before and with the same weekend last year, by campus, and say how we're doing against our attendance goals if we have any. If a campus's numbers look unusual, check the service notes for a reason. Keep it short: the total, each campus's change, anything missing, and any special events.

A sign-in lasts as long as it's used at least once every 30 days, so a weekly task keeps it alive.
