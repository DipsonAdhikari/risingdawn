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
