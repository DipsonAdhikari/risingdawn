-- Tells the website to send alerts that are due, every minute.
-- Every minute, because Supabase sometimes drops every second call: that still leaves one every 2 minutes.
-- Run once in Supabase: SQL Editor -> New query -> paste -> replace the secret -> Run.
--
-- Replace PASTE_CRON_SECRET_HERE with the CRON_SECRET you set in Vercel.
-- Do that in the Supabase editor only. Never save the real secret in this file.
-- Running it again replaces the old schedule.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'rising-dawn-alerts',
  '* * * * *',
  $$
  select net.http_post(
    url     := 'https://risingdawn.vercel.app/api/notify',
    headers := '{"Content-Type": "application/json", "Authorization": "Bearer PASTE_CRON_SECRET_HERE"}'::jsonb,
    body    := '{"action": "tick"}'::jsonb,
    timeout_milliseconds := 55000
  );
  $$
);

-- Keep the scheduler's own history small.
select cron.schedule('rising-dawn-alerts-cleanup', '15 4 * * *',
  $$ delete from cron.job_run_details where end_time < now() - interval '3 days' $$);

-- Check it a few minutes later (status_code should be 200):
--   select status_code, content, created from net._http_response order by created desc limit 5;
-- Turn it off:
--   select cron.unschedule('rising-dawn-alerts');
