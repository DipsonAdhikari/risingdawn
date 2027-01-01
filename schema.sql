-- Run this once in Supabase: SQL Editor -> New query -> paste -> Run
create table if not exists registrations (
  player_tag   text primary key,
  name         text not null,
  town_hall    int  not null,
  weight       int  not null default 0,
  assigned_clan text,
  discord      text,
  discord_id   text,
  auth_method  text not null default 'legacy',
  ownership_verified_at timestamptz,
  created_at   timestamptz not null default now()
);

-- Existing database? Run these migration statements in the Supabase SQL Editor.
alter table registrations add column if not exists discord text;
alter table registrations add column if not exists discord_id text;
alter table registrations add column if not exists auth_method text not null default 'legacy';
alter table registrations add column if not exists ownership_verified_at timestamptz;

-- Only your server (using the service key) touches this table.
alter table registrations enable row level security;

-- Discord account links: which Discord user owns which Clash of Clans account.
-- A row is only written after the player proves ownership with the in-game API token.
-- One player tag belongs to one Discord user; re-verifying moves the link to the new owner.
create table if not exists player_links (
  player_tag       text primary key,
  discord_id       text not null,
  discord_username text,
  name             text,
  town_hall        int,
  source           text not null default 'api_token',
  verified_at      timestamptz not null default now(),
  created_at       timestamptz not null default now()
);
create index if not exists player_links_discord_id_idx on player_links (discord_id);
alter table player_links enable row level security;

-- Staff activity log: who changed what in the staff panel, plus failed logins (used to lock out password guessing).
create table if not exists staff_log (
  id      bigint generated always as identity primary key,
  at      timestamptz not null default now(),
  actor   text,
  action  text not null,
  detail  jsonb,
  ip      text
);
create index if not exists staff_log_at_idx on staff_log (at desc);
create index if not exists staff_log_ip_action_idx on staff_log (ip, action, at desc);
alter table staff_log enable row level security;

-- ---------- Upgrade tracker and alerts ----------
-- What each member wants to be told about. Nothing is sent until they turn it on.
create table if not exists notify_settings (
  discord_id text primary key,
  war        boolean not null default false,
  upgrades   boolean not null default false,
  dm         boolean not null default false,
  tested_at  timestamptz,
  updated_at timestamptz not null default now()
);

-- Browsers that agreed to show notifications.
create table if not exists push_subs (
  endpoint   text primary key,
  discord_id text not null,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);
create index if not exists push_subs_discord_id_idx on push_subs (discord_id);

-- Running upgrades from the last village export each member pasted.
create table if not exists villages (
  player_tag  text primary key,
  discord_id  text not null,
  name        text,
  town_hall   int,
  exported_at timestamptz not null,
  upgrades    jsonb not null default '[]',
  boosted     boolean not null default false,
  updated_at  timestamptz not null default now()
);
create index if not exists villages_discord_id_idx on villages (discord_id);

-- Alerts waiting to be sent, and recently sent ones so nothing goes out twice.
create table if not exists notify_queue (
  id         text primary key,
  discord_id text not null,
  kind       text not null,
  player_tag text,
  title      text not null,
  body       text not null,
  url        text,
  due_at     timestamptz not null,
  expires_at timestamptz not null,
  sent_at    timestamptz,
  attempts   int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists notify_queue_due_idx on notify_queue (due_at) where sent_at is null;
create index if not exists notify_queue_member_idx on notify_queue (discord_id, kind);

alter table notify_settings enable row level security;
alter table push_subs enable row level security;
alter table villages enable row level security;
alter table notify_queue enable row level security;

-- ---------- Raid weekend and clan games reminders ----------
alter table notify_settings add column if not exists raid boolean not null default false;
alter table notify_settings add column if not exists games boolean not null default false;

-- Each account's lifetime clan games points just before the games start. The game only shares the
-- lifetime total, so this month's points = total now - this. "late" = first counted after the start.
create table if not exists games_start (
  id         text primary key, -- month|player tag, e.g. 2026-12|#ABC123
  points     int not null,
  late       boolean not null default false,
  taken_at   timestamptz not null default now()
);
alter table games_start enable row level security;

-- ---------- CWL seasons: sign-up dates, clan rules and rotations ----------
create table if not exists cwl_seasons (
  id               text primary key,   -- month, e.g. 2027-01
  signups_close_at timestamptz not null,
  join_by          timestamptz not null,
  spin_at          timestamptz not null,
  clans            jsonb not null,     -- [{ tag, name, size, max, minTh, maxTh, minWeight, maxWeight, lazy, expect }]
  published_at     timestamptz,        -- empty = draft, only staff can see it
  closed_at        timestamptz,        -- staff closed sign-ups early
  spun_at          timestamptz,        -- staff confirmed that every clan has spun
  message          text,               -- shown to players once the clans have spun
  updated_at       timestamptz not null default now()
);

create table if not exists cwl_rotations (
  id         text primary key,         -- month|clan tag
  season     text not null,
  clan_tag   text not null,
  size       int  not null,
  players    jsonb not null,           -- [{ tag, name, days: [true x7] }]
  updated_at timestamptz not null default now()
);
create index if not exists cwl_rotations_season_idx on cwl_rotations (season);

-- Last month's sign-ups, saved here when a new season starts with an empty list.
create table if not exists cwl_archive (
  id            bigint generated always as identity primary key,
  season        text,
  registrations jsonb not null,
  saved_at      timestamptz not null default now()
);

-- CWL war results, one row per clan and day, kept after the game drops them (api/_lib/cwl-wars.js).
create table if not exists cwl_wars (
  id         text primary key,         -- month|clan tag|day
  season     text not null,
  clan_tag   text not null,
  day        int  not null,
  rounds     int  not null default 7,
  war_tag    text not null,
  war        jsonb not null,
  updated_at timestamptz not null default now()
);
create index if not exists cwl_wars_season_idx on cwl_wars (season);
alter table cwl_wars enable row level security;

-- Troops donated and received per player and Clash season (api/_lib/donations.js), used for the CWL bonuses.
create table if not exists donations (
  id            text primary key,      -- season|player tag (or season|name:... when the tag isn't known)
  season        text not null,         -- first day of the season, e.g. 2026-11-30
  player_tag    text,
  name          text not null,
  clan_tag      text,
  given         int  not null default 0,
  received      int  not null default 0,
  last_given    int,                   -- the game's own counters at the last read
  last_received int,
  source        text not null default 'site', -- site, clashperk
  updated_at    timestamptz not null default now()
);
create index if not exists donations_season_idx on donations (season);
alter table donations enable row level security;

-- Settings staff change in the staff panel: the FWA family clans, the special events, CWL bonuses.
create table if not exists site_settings (
  key        text primary key,         -- family, events, bonuses, fwa_reps, rep_roles
  value      jsonb not null,
  updated_at timestamptz not null default now()
);
alter table site_settings enable row level security;

alter table cwl_seasons enable row level security;
alter table cwl_rotations enable row level security;
alter table cwl_archive enable row level security;

-- Signs a player up for one clan. Runs one at a time, so two people can't both take the last spot.
-- Returns ok, full, or placed (already in a clan of this season).
create or replace function cwl_signup(p_player jsonb, p_clan text, p_max int, p_clans text[]) returns text
language plpgsql as $$
declare current_clan text;
begin
  perform pg_advisory_xact_lock(hashtext('cwl_signup'));
  select assigned_clan into current_clan from registrations where player_tag = p_player->>'player_tag';
  if current_clan = any(p_clans) then return 'placed'; end if;
  if (select count(*) from registrations where assigned_clan = p_clan) >= p_max then return 'full'; end if;
  insert into registrations as r (player_tag, name, town_hall, weight, discord, discord_id, auth_method, ownership_verified_at, assigned_clan)
  values (p_player->>'player_tag', p_player->>'name', (p_player->>'town_hall')::int, coalesce((p_player->>'weight')::int, 0),
          p_player->>'discord', p_player->>'discord_id', p_player->>'auth_method', (p_player->>'ownership_verified_at')::timestamptz, p_clan)
  on conflict (player_tag) do update set
    name = excluded.name, town_hall = excluded.town_hall,
    weight = case when excluded.weight > 0 then excluded.weight else r.weight end,
    discord = coalesce(excluded.discord, r.discord), discord_id = coalesce(excluded.discord_id, r.discord_id),
    auth_method = excluded.auth_method, ownership_verified_at = excluded.ownership_verified_at, assigned_clan = excluded.assigned_clan;
  return 'ok';
end $$;
revoke execute on function cwl_signup(jsonb, text, int, text[]) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function cwl_signup(jsonb, text, int, text[]) from anon, authenticated;
    grant execute on function cwl_signup(jsonb, text, int, text[]) to service_role;
  end if;
end $$;

-- ---------- Member types, sign-up limits, staff weights (December 2026) ----------
-- tier: member (in one of the family clans, or has the Discord Member role), visitor (in the
-- Discord server only) or guest (website only). weight_source: dusk, member or staff; a weight
-- staff set is never overwritten. visitor_limit / guest_limit: places for those groups this
-- season, empty = no limit.
alter table registrations add column if not exists tier text;
alter table registrations add column if not exists weight_source text;
alter table cwl_seasons add column if not exists visitor_limit int;
alter table cwl_seasons add column if not exists guest_limit int;

-- Like cwl_signup, plus the limit for the player's group (p_tier_max, null = no limit).
-- Returns ok, full, placed or group_full.
create or replace function cwl_signup2(p_player jsonb, p_clan text, p_max int, p_clans text[], p_tier_max int) returns text
language plpgsql as $$
declare current_clan text;
begin
  perform pg_advisory_xact_lock(hashtext('cwl_signup'));
  select assigned_clan into current_clan from registrations where player_tag = p_player->>'player_tag';
  if current_clan = any(p_clans) then return 'placed'; end if;
  if (select count(*) from registrations where assigned_clan = p_clan) >= p_max then return 'full'; end if;
  if p_tier_max is not null and (select count(*) from registrations
      where tier = p_player->>'tier' and assigned_clan = any(p_clans) and player_tag <> p_player->>'player_tag') >= p_tier_max then
    return 'group_full';
  end if;
  insert into registrations as r (player_tag, name, town_hall, weight, weight_source, tier, discord, discord_id, auth_method, ownership_verified_at, assigned_clan)
  values (p_player->>'player_tag', p_player->>'name', (p_player->>'town_hall')::int, coalesce((p_player->>'weight')::int, 0), p_player->>'weight_source',
          p_player->>'tier', p_player->>'discord', p_player->>'discord_id', p_player->>'auth_method', (p_player->>'ownership_verified_at')::timestamptz, p_clan)
  on conflict (player_tag) do update set
    name = excluded.name, town_hall = excluded.town_hall, tier = excluded.tier,
    weight = case when r.weight_source = 'staff' then r.weight when excluded.weight > 0 then excluded.weight else r.weight end,
    weight_source = case when r.weight_source = 'staff' then r.weight_source when excluded.weight > 0 then excluded.weight_source else r.weight_source end,
    discord = coalesce(excluded.discord, r.discord), discord_id = coalesce(excluded.discord_id, r.discord_id),
    auth_method = excluded.auth_method, ownership_verified_at = excluded.ownership_verified_at, assigned_clan = excluded.assigned_clan;
  return 'ok';
end $$;
revoke execute on function cwl_signup2(jsonb, text, int, text[], int) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function cwl_signup2(jsonb, text, int, text[], int) from anon, authenticated;
    grant execute on function cwl_signup2(jsonb, text, int, text[], int) to service_role;
  end if;
end $$;

-- ---------- CWL spin tracker (December 2026) ----------
-- Per CWL clan (keyed by clan tag): whether it has matched, its CWL roster saved at that moment,
-- and its CWL league. Filled by the timer around the spin date; see api/_lib/spin.js.
alter table cwl_seasons add column if not exists spin jsonb not null default '{}'::jsonb;
