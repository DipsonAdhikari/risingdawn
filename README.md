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

4. Deploy. Your site is at `/lazy-cwl`, staff panel at `/staff`.

## How it works
- `/api/register`: checks the tag in the game, saves name + town hall + weight
- `/api/clans`: for each clan, reads live data from the Clash API and joins it with your assigned players ("Joined" = player is actually in the clan)
- `/api/staff`: password-protected list / assign / delete
- Responses are cached ~60s to stay inside Clash API limits

## Notes
- War weight is NOT in the Clash API, so players enter it (staff can see it).
- Anyone can register any tag. To prove ownership, add the API's `/players/{tag}/verifytoken` check (player pastes their in-game API token).
- If you get 403 errors: the key's IP doesn't match 45.79.218.79.

## Bulk import (staff page)
On `/staff`, paste your confirmed list into "Bulk import players", click Preview, then Import.
Tags, weights (`181k`) and Discord usernames are read from each line; names and Town Hall come from the game.
Run this once in the Supabase SQL Editor so usernames can be saved:

    alter table registrations add column if not exists discord text;
