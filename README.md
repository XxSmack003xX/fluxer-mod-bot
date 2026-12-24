# Moderation bot for Fluxer

Clears messages, and makes new people accept your rules before they can see your
self-hosted Fluxer server.

**New:** this has been tested against a simulated server only. Try it on a test
server first, especially the clear commands.

## Set up

You need Docker with Compose.

1. On your Fluxer server, open User Settings > Applications. Create an
   application, generate a bot token, and invite the bot to your community with
   these permissions: View Channel, Send Messages, Manage Messages, Embed Links,
   Read Message History, Add Reactions and Manage Roles.
2. Save [`compose.yaml`](compose.yaml) in an empty folder, or paste it into a tool
   like Portainer.
3. Fill in `FLUXER_URL` and `FLUXER_BOT_TOKEN`.
4. Run `docker compose up -d`. Docker pulls the ready-made image from
   `ghcr.io/xxsmack003xx/fluxer-mod-bot`, for x86 and ARM servers.

`docker compose logs -f` should show `Online as ...`.

To update, run `docker compose pull`, then `docker compose up -d`.

To build the image from the code on GitHub instead of pulling it, run
`docker compose up -d --build`. You still only need `compose.yaml`.

### Without Docker

You need [Node.js](https://nodejs.org) 22.9 or newer. Copy `config.example.env` to
`config.env`, fill it in, then run `npm start`. There are no packages to install.

## Set up the rules

1. In **Server Settings > Roles**, drag the bot's role near the top.
2. In any channel, write your rules: `!rules set 1. Be nice ...` (line breaks are fine). Skip this to use a short starter set.
3. In your rules channel, type `!rules setup`. The bot creates a **Member** role, posts the rules with a ✅ and makes the channel read-only. To use a role you already have, type `!rules setup @role`.
4. In a staff channel, type `!lock`, then `!confirm`. From then on, anyone without the role sees only the rules channel.

Before you lock: existing members lose access until they accept too, and so do other bots. To avoid that, turn on **View Channels** for a role they already have. `!unlock` undoes it.

## Commands

| Command | What it does | Who can use it |
|---|---|---|
| `!clear all` | Deletes every message in this channel | Manage Messages |
| `!clear @user` | Deletes one person's messages in this channel | Manage Messages |
| `!clear @user server` | Deletes one person's messages in every channel | Manage Messages (only channels where they have it) |
| `!clear all server` | Deletes every message in the server | Administrators |
| `!stop` | Stops a clear that is running | Manage Messages |
| `!rules set <text>` | Writes or changes the rules | Administrators |
| `!rules setup [@role]` | Posts the rules in this channel | Administrators |
| `!lock` / `!unlock` | Hides or shows the server to people who haven't accepted | Administrators |
| `!accept` | Accepts the rules without the reaction | Everyone |
| `!help` | Lists the commands | Everyone |

Every clear asks for `!confirm` first. **Deleted messages can't be recovered.** For someone who has left, use their user ID in place of `@user`.

## Good to know

- Clears skip the posted rules message, so accepting keeps working.
- Server-wide clears cover text, announcement and voice channel chat. They don't go into threads or forums.
- Someone who leaves and comes back has to accept again.
- The data folder (`/data` in Docker, `data` otherwise) records who accepted and when. Keep it when you move the bot.
- You can use any role below the bot's own. If it has moderator permissions, everyone
  who accepts the rules gets them too, so the bot warns you during setup.

## If something goes wrong

- **It can't reach the Fluxer server:** open
  `https://your-domain/.well-known/fluxer` in a browser. If that works but the
  bot fails, Cloudflare may be challenging it. Turn Bot Fight Mode off.
- **Token rejected:** the token must come from your own server, not fluxer.com
  or Discord.
- **"I'm not allowed to do that":** check the bot's permissions, and that its role
  is above the role it hands out. If your community requires two-factor
  authentication for moderation, the bot's owner may need it turned on too.
- **It can't write to the data folder:** update to the latest image. The bot now
  fixes the folder's owner when it starts. If you set `user:` in `compose.yaml`,
  remove it, or give that user write access to the folder yourself.

## Change the code

Clone this repository, change the `build:` line in `compose.yaml` to `build: .`,
then run `docker compose up -d --build`. Run the tests with `npm test`.

Don't commit `compose.yaml` with your bot token in it.
