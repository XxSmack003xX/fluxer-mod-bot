# Moderation bot for Fluxer

A moderation bot for self-hosted [Fluxer](https://fluxer.app) servers. It bans, times
out and warns people, controls microphones and cameras, clears messages, lets members
pick roles by clicking an emoji, and can hide your server until people accept the rules.

It runs in Docker from a single `compose.yaml`, on x86 and ARM, and keeps its data on
your own machine.

> **Before you rely on it:** the automated tests use a simulated Fluxer server. Try
> each command on a test account first, especially `!clear`, because deleted messages
> can't be recovered.

## Contents

- [What it does](#what-it-does)
- [Install](#install)
- [Update](#update)
- [Permissions](#permissions)
- [First-time setup](#first-time-setup)
- [All commands](#all-commands)
- [Guides](#guides): [bans](#bans-and-kicks), [timeouts](#timeouts), [warnings](#warnings), [microphones](#microphones), [cameras](#cameras), [role pickers](#role-pickers), [clearing messages](#clearing-messages), [slowmode and freeze](#slowmode-and-freeze), [rules](#rules-people-must-accept), [blocked words](#blocked-words), [anti-spam](#anti-spam), [the log](#the-moderation-log)
- [Settings](#settings)
- [Your data](#your-data)
- [Troubleshooting](#troubleshooting)
- [Change the code](#change-the-code)

## What it does

| Area | Features |
|---|---|
| **Members** | Ban (for good or for a time), unban, kick, timeout, warnings, member info |
| **Voice** | Mute microphones, turn off cameras and screen sharing, disconnect people |
| **Roles** | Role pickers: click an emoji, get a role, one role per person |
| **Messages** | Clear by number, by person or everything; slowmode; freeze a channel |
| **Rules** | People accept your rules to unlock the server |
| **Automatic** | Blocked words and anti-spam, both off until you turn them on |
| **Records** | A log channel showing who did what, and why |

## Install

You need Docker with Compose, and a Fluxer server you can add bots to.

### 1. Create the bot in Fluxer

1. On your Fluxer server, open **User Settings > Applications** and create an application.
2. Generate a **bot token** and copy it. Anyone with the token controls the bot, so keep it private.
3. Invite the bot to your community with the [permissions below](#permissions).
4. In **Server Settings > Roles**, drag the bot's role near the top. It can only manage
   people and roles below its own.

### 2. Start it

1. Save [`compose.yaml`](compose.yaml) in an empty folder, or paste it into a tool like Portainer.
2. Fill in the two required settings:

   ```yaml
   FLUXER_URL: "https://chat.example.com"   # the address people use to open your server
   FLUXER_BOT_TOKEN: "your bot token"
   ```

3. Start it and watch the log:

   ```
   docker compose up -d
   docker compose logs -f
   ```

You should see `Online as ...`. Press Ctrl+C to stop watching; the bot keeps running.

`docker compose up -d` pulls the ready-made image from
`ghcr.io/xxsmack003xx/fluxer-mod-bot`. To build it from the code on GitHub instead,
run `docker compose up -d --build`. You still only need `compose.yaml`.

### 3. Check it

Type `!check` in your server. The bot lists any permission it's missing.

### Without Docker

You need [Node.js](https://nodejs.org) 22.9 or newer. Download this repository, copy
`config.example.env` to `config.env`, fill it in, then run `npm start`. There are no
packages to install.

## Update

```
docker compose pull
docker compose up -d
```

If you build the image yourself, run `docker compose up -d --build` instead. Your rules,
warnings and other data are kept.

**Coming from 1.0?** The new commands need more permissions. Turn on Ban Members, Kick
Members, Moderate Members, Mute Members, Move Members, Manage Channels and Stream for the
bot's role in **Server Settings > Roles**, then type `!check`.

## Permissions

### What the bot needs

| Permission | Used for |
|---|---|
| View Channel, Send Messages, Embed Links | Everything |
| Read Message History, Manage Messages | Clearing messages, automatic moderation |
| Add Reactions | Rules and role pickers |
| Manage Roles | Rules, role pickers, cameras, freezing channels |
| Manage Channels | Slowmode |
| Ban Members | `!ban`, `!unban`, `!bans` |
| Kick Members | `!kick` |
| Moderate Members | Timeouts, anti-spam |
| Mute Members | `!mute`, `!unmute` |
| Move Members | `!disconnect` |
| Stream | `!cam` |

You can leave out any you don't need; only those commands stop working. Private channels
also need to let the bot in.

### Who can use the commands

The bot checks the person's own Fluxer permissions every time, so there is nothing extra
to configure. Moderators can't use commands on themselves, the server owner, or anyone
whose highest role is the same as theirs or above it.

## First-time setup

All of this is optional. You need to be an administrator.

1. **Record what happens:** make a private staff channel, let the bot into it, and type
   `!log #mod-log`.
2. **Make people accept rules:** see [Rules people must accept](#rules-people-must-accept).
3. **Let people pick roles:** see [Role pickers](#role-pickers).
4. **Turn on automatic moderation:** `!antispam on` and `!filter add <word>`.

## All commands

`<...>` is required and `[...]` is optional; don't type the brackets. Anywhere you see
`@user`, a user ID works too. `!help` shows this list in Fluxer.

### Members

| Command | What it does | Who can use it |
|---|---|---|
| `!ban @user [time] [reason]` | Bans someone, for good or for a time | Ban Members |
| `!unban <user ID> [reason]` | Lifts a ban | Ban Members |
| `!bans` | Lists the latest 20 banned users with their IDs | Ban Members |
| `!kick @user [reason]` | Removes someone, who can rejoin with an invite | Kick Members |
| `!timeout @user <time> [reason]` | Stops someone from posting and reacting | Moderate Members |
| `!untimeout @user` | Ends a timeout early | Moderate Members |
| `!warn @user <reason>` | Warns someone and keeps a record | Moderate Members |
| `!warnings @user` | Shows their warnings | Moderate Members |
| `!unwarn @user <number>` or `all` | Removes one warning, or all of them | Moderate Members |
| `!info @user` | Shows joined date, roles, timeout, warnings and more | Moderate Members |

### Voice

| Command | What it does | Who can use it |
|---|---|---|
| `!mute @user [reason]` | Mutes their microphone for everyone | Mute Members |
| `!unmute @user` | Unmutes it | Mute Members |
| `!cam off @user [reason]` | Turns off their camera and screen sharing | Mute Members |
| `!cam on @user` | Allows them again | Mute Members |
| `!disconnect @user [reason]` | Removes them from voice | Move Members |

### Messages and channels

| Command | What it does | Who can use it |
|---|---|---|
| `!clear <number>` | Deletes the last 1 to 1000 messages here | Manage Messages |
| `!clear @user` | Deletes one person's messages here | Manage Messages |
| `!clear @user server` | Deletes one person's messages in every channel | Manage Messages, in channels where they have it |
| `!clear all` | Deletes every message here | Manage Messages |
| `!clear all server` | Deletes every message in the server | Administrators |
| `!confirm` | Goes ahead with your `!clear` or `!lock` | Whoever started it |
| `!stop` | Stops a clear that is running | Manage Messages |
| `!slowmode <time>` or `off` | Limits how often each person can post, up to `6h` | Manage Channels |
| `!freeze [reason]` | Stops people posting in this channel | Manage Channels |
| `!unfreeze` | Opens it again | Manage Channels |

### Setup

These are for administrators.

| Command | What it does |
|---|---|
| `!roles create` | Posts a role picker in this channel |
| `!roles list` | Lists your role pickers |
| `!roles delete <number>` | Deletes a role picker |
| `!rules set <text>` | Writes or changes the rules |
| `!rules setup [@role]` | Posts the rules in this channel |
| `!lock` / `!unlock` | Hides or shows the server to people who haven't accepted the rules |
| `!filter add <word>`, `remove <word>`, `list` | Manages blocked words |
| `!antispam on` / `off` | Turns anti-spam on or off |
| `!log #channel` / `off` | Chooses where moderation is recorded |
| `!check` | Lists permissions the bot is missing |

### Everyone

| Command | What it does |
|---|---|
| `!accept` | Accepts the rules without clicking the reaction |
| `!help` | Lists the commands |

### Writing times

Use a number and a letter: `s` seconds, `m` minutes, `h` hours, `d` days, `w` weeks. You
can combine them, like `1h30m` or `1d12h`.

## Guides

### Bans and kicks

```
!ban @user                        for good
!ban @user 7d posting scams       for 7 days, with a reason
!ban 123456789012345678 raider    someone who already left
!unban 123456789012345678
```

A temporary ban lasts from 1 minute to 730 days and ends by itself. A ban doesn't delete
the person's messages; use `!clear @user server` for that. `!bans` shows the ID you need
for `!unban`.

### Timeouts

```
!timeout @user 10m calm down
!timeout @user 1d12h
!untimeout @user
```

The person can still read, but can't post or react until the time is up. The longest
timeout is 365 days. Fluxer doesn't allow timing out administrators.

### Warnings

`!warn @user <reason>` notifies the person in the channel and saves the warning.
`!warnings @user` numbers them, and `!unwarn @user 2` removes the second. Warnings are
only a record: nothing happens automatically after a certain number.

### Microphones

`!mute @user` mutes someone for everyone in the voice channel, and they can't unmute
themselves. If Fluxer says they aren't in a voice channel, run it again once they join.

`!mute` is only for voice. To stop someone typing, use `!timeout`.

### Cameras

`!cam off @user` turns off someone's camera, and `!cam on @user` allows it again.

- **It turns off screen sharing too.** Fluxer controls both with one permission, Stream,
  so they can't be separated.
- **How it works:** the bot denies Stream to that person in every voice and stage channel.
  You'll see them listed in those channels' permission settings. `!cam on` puts each
  channel back how it was.
- It also covers voice channels you create later, and people who leave and come back.
- It doesn't work on administrators, because they ignore channel permissions.

### Role pickers

Members click an emoji and get the matching role. Type this in the channel where the
picker should appear, with a title and then one line for each role:

```
!roles create Pick your color
🔴 @Red
🔵 @Blue
🟢 @Green
```

**Each person can have only one role from a picker.**

- Clicking a different emoji swaps the role and takes back their old reaction.
- Removing their reaction gives up the role.
- Roles from different pickers don't affect each other, so you can have one for colors
  and another for regions.

Good to know:

- Create the roles first, and keep the bot's role above them.
- Custom server emoji work. A picker can have up to 20 roles.
- Clicks made while the bot is offline are handled when it starts.
- To change a picker, delete it with `!roles delete <number>` and post a new one. People
  keep the roles they picked.
- If a role has moderator permissions, anyone who can react gets them. The bot warns you
  when you post the picker, but doesn't stop you.
- Your Fluxer server may limit how many people can react with the same emoji on one
  message. If you have a large community, check that limit.

### Clearing messages

```
!clear 50
!clear @user
!clear @user server
!clear all
```

Every clear tells you what it will delete and waits 30 seconds for `!confirm`. **Deleted
messages can't be recovered.** `!stop` ends one that's running.

Clears skip your rules message and role pickers so they keep working. Server-wide clears
also skip the log channel, and don't go into threads or forums.

### Slowmode and freeze

`!slowmode 10s` lets each person post once every 10 seconds. `!slowmode off` removes it.

`!freeze` is for when a channel gets out of hand: it stops posting until you type
`!unfreeze`. Administrators can still post, and so can any role that the channel's own
settings specifically allow.

### Rules people must accept

New people see only your rules until they accept.

1. Write the rules: `!rules set 1. Be nice ...` (line breaks are fine). Skip this to use
   a short starter set.
2. In your rules channel, type `!rules setup`. The bot creates a **Member** role, posts
   the rules with a ✅ and makes the channel read-only. To use your own role, type
   `!rules setup @role`.
3. In a staff channel, type `!lock`, then `!confirm`. Everyone without the role now sees
   only the rules channel.

**Before you lock:** existing members and other bots lose access too, until they have a
role with **View Channels**. `!unlock` undoes it.

- Changing the rules with `!rules set` updates the posted message. People who already
  accepted keep their role.
- Someone who leaves and comes back has to accept again.
- If the role you choose has moderator permissions, everyone who accepts gets them. The
  bot warns you, but doesn't stop you.
- If you use role pickers as well, keep **View Channels** off for the roles in them unless
  they should open the server.

### Blocked words

```
!filter add free nitro
!filter remove free nitro
!filter list
```

Messages with a blocked word or phrase are deleted, including when someone edits it in
later. Capitals and invisible characters don't get around it. Only whole words match, so
blocking `ass` doesn't affect `class`. People with Manage Messages are exempt.

### Anti-spam

With `!antispam on`, someone who sends 6 messages within 5 seconds has them deleted and is
timed out for 5 minutes. People with Manage Messages are exempt.

### The moderation log

`!log #channel` records bans, kicks, timeouts, warnings, voice actions, clears, slowmode
and automatic moderation, with who did it and why. Choose a private channel. Most actions
also appear in Fluxer's own audit log with the moderator's name.

## Settings

Set these in `compose.yaml`, or in `config.env` without Docker. Run `docker compose up -d`
after changing them.

| Setting | Required | What it is |
|---|---|---|
| `FLUXER_URL` | Yes | The address people use to open your Fluxer server |
| `FLUXER_BOT_TOKEN` | Yes | The bot token from your own server |
| `PREFIX` | No | What commands start with. The default is `!` |

If another bot already uses `!`, change `PREFIX` to something like `?` or `m!`.

## Your data

The bot keeps one file, `rules.json`, in the `mod-data` Docker volume (`/data` inside the
container), or in the `data` folder without Docker. It holds your rules, who accepted and
when, role pickers and picks, warnings, blocked words, and which cameras are off. It
doesn't store messages.

Back it up with:

```
docker compose cp bot:/data/rules.json ./rules-backup.json
```

`docker compose down` keeps the data. `docker compose down -v` deletes it.

## Troubleshooting

**Start with `!check`.** It finds most problems.

| Problem | What to do |
|---|---|
| The bot doesn't answer | Check `docker compose logs`. Make sure it can see and post in the channel, and that you're using the right `PREFIX`. |
| "I'm not allowed to do that" | Run `!check`. The bot may be missing a permission, or its role may be too low. |
| "My role has to be above theirs" | Move the bot's role up in **Server Settings > Roles**. |
| "Requires two-factor authentication" | Your community requires it for moderation, so the bot's owner needs it turned on. |
| It can't reach the Fluxer server | Open `https://your-domain/.well-known/fluxer` in a browser. If that works but the bot fails, Cloudflare may be challenging it; turn Bot Fight Mode off. |
| The token is rejected | Use a token from your own server, not fluxer.com or Discord. |
| Clicking an emoji does nothing | Check that the bot is online and its role is above the roles in the picker. |
| `!cam off` doesn't stop someone | Administrators can't be restricted. Otherwise run `!check`, and make sure the bot can see that voice channel. |
| It can't write to the data folder | Update to the latest image. The bot fixes the folder's owner when it starts. If you set `user:` in `compose.yaml`, remove it. |
| `denied` when pulling the image | The package may be private. On GitHub, open the package's settings and make it public, or use `docker compose up -d --build`. |

## Change the code

Clone this repository, change the `build:` line in `compose.yaml` to `build: .`, then run
`docker compose up -d --build`. Run the tests with `npm test`.

Don't commit `compose.yaml` with your bot token in it.

| File | What's in it |
|---|---|
| `bot.js` | Starts the bot and passes events along |
| `src/commands.js` | The command list and `!help` |
| `src/moderation.js` | Bans, kicks, timeouts, warnings, member info |
| `src/voice.js` | Microphones, cameras, disconnecting |
| `src/pickers.js` | Role pickers |
| `src/rules.js` | Rules, lock and unlock |
| `src/clear.js` | Clearing messages |
| `src/channels.js` | Slowmode and freeze |
| `src/automod.js` | Blocked words and anti-spam |
| `src/members.js` | Permission and role checks |
| `src/api.js`, `src/gateway.js` | Talking to Fluxer |

Every push is built and tested by GitHub. Publishing a release also uploads the Docker image.
