# Rising Dawn (Clash of Clans FWA family)

Home page for the Rising Dawn FWA clan family, plus the Lazy CWL registration site and staff panel.
The only npm package is `web-push` (for notifications); Vercel installs it by itself. Frontend is plain HTML, backend is Vercel serverless functions.

## Setup (about 20 minutes)

### 1. Clash API key
1. developer.clashofclans.com -> My Account -> Create New Key
2. Allowed IP address: `45.79.218.79` (the RoyaleAPI proxy)
3. Copy the token. NEVER paste it into any file in this project.

### 2. Database (Supabase, free)
1. supabase.com -> New project
2. SQL Editor -> paste the contents of `schema.sql` -> Run
3. Project Settings -> API: copy the **Project URL** and the **service_role** key (keep it secret)

If the database already exists, run `schema.sql` again. It is safe to re-run and adds anything missing, including the `player_links` table used for Discord account linking and the CWL season tables. Run it **before** deploying a version that needs new tables.

### 3. Your clans
- CWL clans: staff set them every month in the staff panel (Season tab). `api/_lib/config.js` only holds the list the first season starts from.
- Non-lazy CWL clans: set "CWL type" for the clan in the Season tab. The Lazy CWL page labels them.
- Expected league: staff set it per clan in the Season tab. It is used while a clan is "Unranked"; after the spin the real league is read from the other clans in the group.
- FWA rep role: suggested in the Bonuses tab once that person logs in (`DUSK_REP_ROLES`, role names or IDs, default any role that starts with "FWA rep").
- CWL bonuses: staff panel, Bonuses tab (`api/_lib/donations.js`). Donations are counted every 6 minutes by the `/api/notify` timer, per 28-day Clash season. A month's bonuses use the last season that ended before that CWL.
- FWA family clans: staff add, remove, order and label them (Competitive / Active / Chill) in the staff panel (FWA clans tab). `api/_lib/family.js` and `FAMILY_FALLBACK` in `public/home.js` only hold the list used before the first save, or if the database is down. The Founder clan is `FOUNDER` in `public/home.js` (by slug).
- Special events (Clan Rush and others): staff set dates, repeats and the giveaway in the staff panel (Events tab). The first list is in `api/_lib/calendar.js`.

### 4. Deploy on Vercel
1. Put this folder in a GitHub repo
2. vercel.com -> Add New Project -> import the repo
3. Settings -> Environment Variables, add:

| Name | Value |
|---|---|
| `COC_API_KEY` | your Clash API token |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_KEY` | Supabase service_role key |
| `ADMIN_PASSWORD` | a strong password for the staff page (16+ characters; changing it logs every staff member out) |
| `DISCORD_CLIENT_ID` | Discord application's client ID (needed for Discord registration) |
| `DISCORD_CLIENT_SECRET` | Discord application's client secret (server-side only) |
| `DISCORD_REDIRECT_URI` | Exact callback URL, for example `https://your-domain.com/api/auth/discord/callback` |
| `SESSION_SECRET` | Random secret of at least 32 characters for signed Discord and staff sessions |
| `STAFF_DISCORD_IDS` | Optional. Discord user IDs (comma separated) allowed to log into `/staff` with "Sign in with Discord" |

Add the same `DISCORD_REDIRECT_URI` to the OAuth2 Redirects list in the Discord Developer Portal. CWL sign-up is unavailable until the three Discord values and `SESSION_SECRET` are configured: everyone signs up with Discord (being in our server is not required).

4. Deploy. The home page is at `/`, CWL registration at `/lazy-cwl`, staff panel at `/staff`.

## How it works
- `/` (`public/index.html`): home page: what's on (only events that are on or start within 3 days, plus a "Next up" line), Discord and clan numbers, small clan tiles, the live CWL box while a season is on, and Discord
- `/clans` (`public/clans.html`): full clan cards grouped by how they play, with FWA points read from points.fwafarm.com about every 2 days, when they change (`api/_lib/points.js`), and how Lazy CWL works
- `/giveaways` (`public/giveaways.html`): giveaways that are on or coming up (Clan Games and the special events from the staff panel), prizes and how to enter
- `/fwa` (`public/fwa.html`): the FWA Guide: what FWA is, the FWA war base for each Town Hall (live from Dusk, with `BASE_IDS` in the page as the fallback), the clan rules and the FWA sites
- `/commands` (`public/commands.html`): searchable list of Dusk bot commands; see "Dusk commands page" below
- `/tracker` (`public/tracker.html`): upgrade tracker, war alerts and notification settings; called "My Village" in the menu; see "Village tracker and alerts" below
- `/api/family`: the family clans live from the game, Discord member and online counts (from the public invite link, no key), and special events (cached 5 min); the page falls back to static names and badges if it fails
- `/api/cwl`: each CWL clan's wars this month, day by day, with every player's attack and defense. Public; only the CWL clans, never FWA wars. Shown on `/lazy-cwl` under **War results** as soon as clans have matched. The timer saves them every 10 minutes in `cwl_wars`, because the game drops them when the next CWL starts; without the timer the page reads the game itself
- Menu: Clans, Lazy CWL, Giveaways, FWA Guide, My Village (`/tracker`). Commands is linked in the footer and at the top of the staff panel. Old `/guide` links redirect (see `vercel.json`) to `/fwa#bases`. Home, clans, giveaways and FWA share `public/home.css` and `public/home.js`. Clan Games are taken as the 22nd to the 28th, 08:00 UTC, and CWL as starting on the 1st.
- `public/site.css`: shared header, footer and theme colors; `public/brand.js`: name, Discord link and colors
- `public/img/`: game art (Town Halls, heroes, icons) from the Clash of Clans Fandom wiki, and clan badges
- `/api/player`: checks a player tag and returns the in-game name, Town Hall, clan and this month's CWL registration status
- `/api/me`: the signed-in Discord user's linked accounts (GET), link an account with its in-game API token (POST), unlink (DELETE)
- `/api/register`: GET returns this month's CWL season (dates, open or over, and the message and rotations once the clans have spun). POST saves a sign-up for the chosen clan, if it has room, the account fits its rules and its member type still has places. It only works for accounts linked to the signed-in Discord user (in Discord with Dusk, or here with the in-game API token). DELETE `?tag=` cancels the member's own sign-up until the clans spin; staff are told
- `/api/auth/discord`: Discord OAuth sign-in using a state check, PKCE, and a signed HttpOnly session cookie
- `/api/clans`: for each clan, reads live data from the Clash API and joins it with your assigned players ("Joined" = player is actually in the clan)
- `/api/staff`: staff login (password or Discord) and the staff tools; see below
- `/rotations` (`public/rotations.html`): view-only rotation sheet for players, one tab per clan. Filled once staff confirm the spin
- `/excel` (`public/excel.html`): the same rotations as a plain view-only spreadsheet, like a published Google Sheet. Only clans that need a rotation have a tab
- `public/rotation.js`: makes rotations and reads/writes Excel and CSV files in the browser
- Responses are cached ~60s to stay inside Clash API limits

## Notes
- War weight is NOT in the Clash API, and players can't type it. It comes from Dusk (when the account's weight is verified there) or from staff (Players tab; a staff weight is never overwritten). `weight_source` = `dusk` or `staff`. Without one, an account can only sign up for clans with no weight limit; the page tells the player to join our Discord, link the account with Dusk and open a ticket so staff can verify the weight.
- Linking an account on the website checks the supplied in-game API token with `POST /players/{tag}/verifytoken`; the token is not stored. With the default `COC_BASE`, that verification request passes through the RoyaleAPI proxy configured above.
- Supercell restricts access to the `verifytoken` endpoint for some API keys. If your key receives a 403, website linking needs access enabled for that key; players can still link in Discord with Dusk.
- If player or clan profile calls get a 403, check that the API key allows `45.79.218.79`.

## Staff panel (`/staff`)
**Logging in.** Staff log in with `ADMIN_PASSWORD` plus their name, or with Discord if their Discord ID is in `STAFF_DISCORD_IDS` (the error message shows the ID to add). The login gives a signed, HttpOnly cookie that lasts 12 hours; the password itself is never stored in the browser. When those 12 hours run out, staff who are still signed in with Discord and still have a staff role are logged back in quietly on their next click (so a removed role takes effect within 12 hours). The member Discord sign-in lasts 7 days and is renewed once a day by any visit, so active members stay signed in; a failed request on the CWL page never signs anyone out.

**Protection.** After 8 wrong passwords from one IP within 15 minutes, logins from that IP are blocked for 15 minutes. Every login, failed login and change is recorded in the `staff_log` table, shown on the Activity tab. Run the latest `schema.sql` in Supabase to create that table; without it the panel still works but has no activity log or lockout.

**Tools.**
- Season, Board and Rotations: see "Running a CWL month" below.
- Dashboard: registered / placed / waiting / joined counts, and a fill bar for each CWL clan (click one to filter).
- Players: search, filter (waiting, placed, placed but not joined, clan, Town Hall), sort, edit weight and Discord inline, select several to assign / unassign / delete, export CSV.
- Auto-assign: previews placements for waiting players (clan members first, then visitors, then guests; within each, highest TH and weight first, filling the clans you tick in order, within each clan's rules and player limit) before anything is saved.
- Rosters: copy a clan's roster as a Discord message, or ping only the players who haven't joined yet.
- Bulk import: paste a list; tags, weights (`181k`) and Discord usernames are read from each line, and names and Town Hall come from the game.
- Season reset: unassign everyone, or delete all registrations, each behind a typed confirmation. Not needed every month: publishing a new season can start with an empty list.

### Running a CWL month
1. **Season -> Publish sign-ups** (around the 28th). Check the dates, and for each clan the tag, war size, number of players (15 to 40), Town Hall range and an optional minimum war weight (a maximum can be added too). "Start with an empty sign-up list" saves last month's sign-ups in the `cwl_archive` table, then clears the list. "Save draft" keeps it hidden from players.
2. Players pick a clan they fit. Sign-ups end by themselves when the closing date passes or every clan is full; staff can also close or reopen them. The page then says "CWL sign-ups are over. See you next month!", which is also what it says when no season is published.
3. **Board**: drag players between clans (on a phone, tap them and press "Move here"). Staff can ignore the rules and limits here.
4. **Rotations**: make them for all clans, upload an Excel/CSV file, or paste a Google Sheets link. Press IN or OUT to change a day, then Save. Exactly 15 or 30 players are IN each day, and days off are shared out from the lowest war weight up.
5. **Season -> Confirm: all clans have spun**. Only now do players see the message and the rotations.

**Not enough players.** If a clan has fewer than 15 (or 30) players, staff are told 24 and 12 hours before the CWL spin, and a yellow box in the staff panel lists the clans with a button to add filler accounts. The alerts need the timer (`cron.sql`) and go to:
- everyone in `STAFF_DISCORD_IDS`, and everyone who logged in to `/staff` with Discord in the last 30 days (so staff let in by their Discord role get them too): on devices where they turned on notifications on `/tracker`, and by Discord DM if `DISCORD_BOT_TOKEN` is set
- a Discord channel, if `STAFF_WEBHOOK_URL` is set in Vercel (channel settings -> Integrations -> Webhooks -> Copy URL). Keep this URL secret: anyone who has it can post in the channel

**Member types and limits.** Each sign-up gets a type (`registrations.tier`):
- **Clan member**: the account is in one of the 8 family clans, or the person has a member role in Discord (`DUSK_MEMBER_ROLES`, names or IDs, default `Member`).
- **Visitor**: in our Discord server, but not a member. If Dusk can't say, the person counts as a visitor.
- **Guest**: signed in with Discord but not in our server (website only). The page asks them to join the server.

Clan members can always sign up. In **Season** (while sign-ups run) staff set how many visitors and guests can get a place: empty = no limit, 0 = none for now. It can be changed at any time, for example to open places when few members signed up. The limit is checked inside the `cwl_signup2` database function, so two people can't take the last place at once.

**Cancelling.** Members can cancel their own sign-up on the website until the clans spin. Staff get an alert (same people and channel as below) and it shows in the activity log.

**Player reminders.** When staff place or move a player, the player gets "you're in <clan>". 24 hours before "join by", every placed player who hasn't joined their clan yet gets a reminder (checked again when it is sent). These go to devices with notifications turned on, and by DM if the player turned DMs on.

**CWL spin tracker.** From a day before to a day after the spin date, the timer asks the Clash API every 2 minutes whether each CWL clan has matched into its CWL group (`/clans/{tag}/currentwar/leaguegroup`, only this season's group counts). The first time a clan shows up matched, its CWL roster is saved in `cwl_seasons.spin`, so players leaving afterwards change nothing. Season shows a "CWL spin" box per clan: matched or not, the league (for example Unranked → Champion League II), and who signed up and made it in, who signed up but missed the spin (and whose roster they ended up in), and who is in the roster without signing up. A rotation is made straight away from the signed-up players who made it in, staff get an alert, and from then on the Rotations tab only uses those players. "Check now" runs the same check at any time. The clan's war log must be public. The Clash API doesn't say when a clan is searching, only when it has matched. Code: `api/_lib/spin.js`; tests: `tests/cwl-spin.test.js`.

A clan with no more than 15 (or 30) players gets no rotation, because everyone plays every day.

Everyone can play at least 6 days with up to 17 players in a 15v15 clan or 35 in a 30v30 clan. With more than that, edit the "at least six days" line in the message. A season disappears from the site on the 12th of its month.

If you have an older database, run the migration statements in `schema.sql` so the new auth method and ownership verification fields can be saved.

## Village tracker and alerts (`/tracker`, called "My Village" on the site)
Members who sign in with Discord see what's on (raid weekend, clan games, CWL) and what each linked account has left to do, and can turn on these alerts:
- **War alerts**: when war starts (24 hours left), when 12 hours are left, and at 3 hours if they still have attacks. CWL wars too.
- **Raid weekend reminders**: 12 and 3 hours before it ends, only for accounts with attacks left.
- **Clan games reminder**: 24 hours before they end, only for accounts under 4,000 points (the level that earns the extra reward).
- **Upgrade alerts**: the member pastes their village data from the game (Settings -> More Settings -> Data Export -> Copy) and is told when each upgrade finishes. Only accounts they have linked can be added.

### Turning it on
1. On your computer run `npx web-push generate-vapid-keys`. It prints a public and a private key.
2. Add these in Vercel, then redeploy:

| Name | Value |
|---|---|
| `VAPID_PUBLIC_KEY` | the public key from step 1 |
| `VAPID_PRIVATE_KEY` | the private key from step 1 (keep it secret) |
| `CRON_SECRET` | a random secret you make up, at least 16 characters |
| `DISCORD_BOT_TOKEN` | Optional. Also offers alerts by Discord DM. The bot must be in a server the member is in |
| `VAPID_SUBJECT` | Optional. Contact address for push services (default: the site URL) |

3. Run the latest `schema.sql` in Supabase.
4. Once the new version is live, paste `cron.sql` into the Supabase SQL Editor, replace `PASTE_CRON_SECRET_HERE` **there** (not in the file), and run it. It calls `/api/notify` every 2 minutes, because Vercel's free plan only allows daily schedules.
5. Open `/tracker`, turn on notifications and press "Send a test".

Don't change the VAPID keys later: every member would have to turn notifications on again.

### Good to know
- Upgrade times are a snapshot. After a potion, book, hammer or helper, the member should paste the village again.
- Wars and raid attacks can only be read when the clan's war log is public.
- Event dates follow the usual schedule (UTC): raids Friday to Monday 07:00, clan games 22nd to 28th 08:00, CWL sign-up from the 1st 08:00. If Supercell moves one, change it in `api/_lib/events.js`.
- The Clash API only gives lifetime clan games points. The timer saves everyone's total during the two days before the games (table `games_start`) and subtracts it. Accounts linked after the start are counted from then.
- On iPhone, the member must first add the site to their Home Screen and open it from there.
- Names, levels and upgrade times are in `api/_lib/gamedata.json`, made from [clashy.go](https://github.com/ClashKingInc/clashy.go) (MIT). Pictures in `public/img/game/` are from [ClashKing Assets](https://github.com/ClashKingInc/ClashKingAssets). After a big game update, new items still work but may show without a name or picture until these are refreshed.

## Dusk API (`/commands` and the FWA Guide's bases)
Both come from Dusk's API (`https://api.duskhq.xyz/api/v1`) through one function, `api/commands.js`, when these are set in Vercel:

| Name | Value |
|---|---|
| `DUSK_API_URL` | `https://api.duskhq.xyz/api/v1` |
| `DUSK_API_KEY` | The service key from Dusk's developer. Sent as `Authorization: Bearer ...`, server-side only |

For local tests, put the same two lines in `.env` (ignored by Git).

**Commands:** `/api/commands` reads `DUSK_API_URL/commands`. Dusk decides which commands exist, their options and who may use them; `public/data/commands.json` supplies the plain-language wording and our 15 groups. A command that isn't in our file yet joins the group of its siblings (same first word) with Dusk's wording, until someone adds a plain description to the file. The Ticket and Dusk Admin groups are hidden (tickets are still in pilot; the other is internal), and the "Unverified" permission label isn't shown. The endpoint can return Discord's own command list (`GET /applications/{id}/commands`, optionally with a `category` field on each command), or `{ "categories": [{ "name", "description", "commands": [{ "name", "description", "options", "permission" }] }] }`. Subcommands are listed separately, and commands with `default_member_permissions` are marked Staff. The result is cached for 10 minutes, and the last good copy is kept for a day if Dusk goes down.

**FWA bases:** `/fwa` asks `/api/commands?type=layouts`, which reads `DUSK_API_URL/fwa/layouts` and passes on only the `RISINGDAWN` base per Town Hall, and only real `link.clashofclans.com` layout links. When Dusk's staff update a base there, the Copy base button follows within 10 minutes. If Dusk can't be reached, the page uses `BASE_IDS` in `public/fwa.html`, so keep those roughly current.

Without `DUSK_API_URL`, the page shows `public/data/commands.json`, a plain-language version of Dusk's own `commands.md`. There is one command per line: edit the line when Dusk changes, and update the `updated` date at the top. The `permission` badge is only set where Dusk's docs say who can use a command. `/ticket` and `/dusk-admin` are left out on purpose (tickets aren't open to members yet, and the other is internal).

## Discord account linking
A Discord sign-in only proves who the Discord user is, not which Clash accounts they own. So each account is linked once:
the player signs in with Discord, enters the player tag and in-game API token, and the site checks the token with Supercell.
The link is stored in the `player_links` table (one Discord user per player tag; re-verifying moves the link). After that,
the player registers that account for CWL in one tap every month. Tokens are never stored.

### Dusk member context (read-only preview)

**Dusk accounts count as the member's own.** When member mode is on, every visit by a signed-in member (`/api/me`, `/api/register`, the Tracker) copies their Dusk links into `player_links` with `source = 'dusk'`. From then on they work like any linked account: shown as "Linked in Dusk", one-tap registration (`auth_method` `discord_dusk`, "Dusk" in the staff panel), and reminders, which read only the database and never call Dusk (its member API is per signed-in person and rate limited).
- Every Dusk link is used, verified or not, except revoked ones.
- When Dusk answers completely and no longer lists a copied account, the copy (and its pending reminders) is removed. If Dusk is down or answers partly, nothing is removed.
- A member's own site links are never replaced. An account linked here to another Discord user only moves if Dusk has it token-verified more recently; an unverified Dusk link never takes an account from anyone.
- The account panel shows the member's Discord roles from Dusk and each account's name, tag, Town Hall, clan and war weight (the registered weight, else Dusk's `effectiveWeight` when Dusk shares it; it also pre-fills the sign-up form).
- The last account list is remembered in the browser (`localStorage`, cleared on sign-out) so it shows at once, then refreshes.
- **Staff panel:** besides `STAFF_DISCORD_IDS`, anyone whose Discord roles (read through Dusk at Discord login) include one in `DUSK_STAFF_ROLES` gets in. Role names or IDs, comma separated; default `Staff`. The staff session lasts 12 hours, so a removed role takes effect at the next login.
- Code: `syncDusk` in `api/_lib/links.js`; tests: `tests/dusk-links.test.js`.

`GET /api/me` can optionally return a separate `memberContext` from Dusk. It uses only the signed-in user's verified Discord session, and displays Dusk's own link trust, profile freshness and guild membership evidence beside the existing CWL account links. These sources are intentionally not merged. Dusk roles are display-only and staff authorization is unchanged.

For a local visual proof, run `npm run dev:local`. This starts the Vercel-style static/API fixture on a loopback port with synthetic credentials and fixtures only; it makes no Dusk or production requests. Visit the `/__local/state?mode=member`, `guest`, or `unavailable` routes to switch the current synthetic session; `paged` exercises the load-more control. `npm test` runs the adapter, handler, and rendering regression checks. Mock mode refuses to run when `NODE_ENV` or `VERCEL_ENV` is `production`.

The live adapter is opt-in with `DUSK_MEMBER_API_MODE=live`. It requires Vercel Node.js 22 and these server-only variables, issued/configured by the Dusk operator:

| Name | Value |
|---|---|
| `DUSK_MEMBER_API_MODE` | `live` to enable the protected read; leave unset or `off` until activated |
| `DUSK_API_URL` | `https://api.duskhq.xyz/api/v1` |
| `DUSK_MEMBER_API_GUILD_ID` | Configured Rising Dawn Discord guild ID |
| `DUSK_MEMBER_API_KEY` | Dedicated member-context bearer credential |
| `DUSK_MEMBER_API_SIGNING_SECRET` | Independent identity assertion signing secret |

The website signs a short-lived identity assertion from `readSession(req)` for every request. Do not expose these values to browser code or use Dusk's direct database credentials. Live mode requires owner activation and credential provisioning; it is not needed for the local mock. A Dusk outage is shown as unavailable and never falls back to merging legacy website or bot links.

### Later: sharing links with the clan's Discord bot
Don't share the Supabase service key or the bot's database credentials. Either of these gives full access to everything. Safer options:
1. **The bot reads this site's links.** Add a small read-only endpoint here (e.g. `/api/links?discord_id=`) protected by a
   separate secret (`BOT_API_KEY`) that only the bot knows.
2. **The site reads the bot's links (built in, off by default).** The bot developer gives a key that can only `select`
   the link table (e.g. the anon key plus a Supabase RLS `select` policy on just that table, or a view). Then add in Vercel:

   | Name | Value |
   |---|---|
   | `BOT_LINKS_URL` | the bot's Supabase project URL |
   | `BOT_LINKS_KEY` | the read-only key (never the bot's `service_role` key) |
   | `BOT_LINKS_TABLE` | the link table or view name (default `links`) |
   | `BOT_LINKS_DISCORD_COL` | column with the Discord user ID (default `discord_id`) |
   | `BOT_LINKS_TAG_COL` | column with the player tag, with or without `#` (default `player_tag`) |

   Bot-linked accounts then appear in the player's account list and can register in one tap (`auth_method` = `discord_bot`).
   Only turn this on if the bot also checks ownership (API token), since a bot link is trusted as proof.
3. **One shared table.** Both use the same `player_links` table, with the bot given its own restricted database role.
Agree on one rule for ownership (API token check) so links from either side can be trusted.
