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
