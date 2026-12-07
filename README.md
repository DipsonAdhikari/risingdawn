# CWL Manager (Clash of Clans)

Live clan cards + player registration + staff assignment panel.
No npm packages needed. Frontend is plain HTML, backend is Vercel serverless functions.

## Setup (about 20 minutes)

### 1. Clash API key
1. developer.clashofclans.com -> My Account -> Create New Key
2. Allowed IP address: `45.79.218.79` (the RoyaleAPI proxy)
3. Copy the token. NEVER paste it into any file in this project.

### 2. Database (Supabase, free)
1. supabase.com -> New project
2. SQL Editor -> paste the contents of `schema.sql` -> Run
3. Project Settings -> API: copy the **Project URL** and the **service_role** key (keep it secret)

If the database already exists, run `schema.sql` again so it adds the Discord and ownership-verification columns.

### 3. Your clans
Edit `api/_lib/config.js` and put in your real clan names and tags.

### 4. Deploy on Vercel
1. Put this folder in a GitHub repo
2. vercel.com -> Add New Project -> import the repo
3. Settings -> Environment Variables, add:

| Name | Value |
|---|---|
| `COC_API_KEY` | your Clash API token |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_KEY` | Supabase service_role key |
| `ADMIN_PASSWORD` | a strong password for the staff page |
| `DISCORD_CLIENT_ID` | Discord application's client ID (needed for Discord registration) |
| `DISCORD_CLIENT_SECRET` | Discord application's client secret (server-side only) |
| `DISCORD_REDIRECT_URI` | Exact callback URL, for example `https://your-domain.com/api/auth/discord/callback` |
| `SESSION_SECRET` | Random secret of at least 32 characters for signed Discord sessions |

Add the same `DISCORD_REDIRECT_URI` to the OAuth2 Redirects list in the Discord Developer Portal. Discord registration is unavailable until the three Discord values and `SESSION_SECRET` are configured; guest registration does not use Discord.

4. Deploy. Your site is at `/lazy-cwl`, staff panel at `/staff`.

## How it works
- `/api/player`: checks a player tag and returns the in-game name, Town Hall and clan for confirmation
- `/api/register`: saves registration after Discord sign-in or guest player-token verification
- `/api/auth/discord`: Discord OAuth sign-in using a state check, PKCE, and a signed HttpOnly session cookie
- `/api/clans`: for each clan, reads live data from the Clash API and joins it with your assigned players ("Joined" = player is actually in the clan)
- `/api/staff`: password-protected list / assign / delete
- Responses are cached ~60s to stay inside Clash API limits

## Notes
- War weight is NOT in the Clash API, so players enter it (staff can see it).
- Guest registration checks the supplied in-game API token with `POST /players/{tag}/verifytoken`; the token is not stored. With the default `COC_BASE`, that verification request passes through the RoyaleAPI proxy configured above.
- Supercell restricts access to the `verifytoken` endpoint for some API keys. If your key receives a 403, guest verification needs access enabled for that key; players can still use Discord registration.
- If player or clan profile calls get a 403, check that the API key allows `45.79.218.79`.

## Bulk import (staff page)
On `/staff`, paste your confirmed list into "Bulk import players", click Preview, then Import.
Tags, weights (`181k`) and Discord usernames are read from each line; names and Town Hall come from the game.
The `discord` username column is included in `schema.sql` and is used for staff contact information.

If you have an older database, run the migration statements in `schema.sql` so the new auth method and ownership verification fields can be saved.
