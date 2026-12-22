-- Deletes usage events six months after they arrive, so the table stops growing
-- and nothing is kept longer than it is useful. It goes by received_at because
-- occurred_at comes from the phone's clock, which can be wrong.
create extension if not exists pg_cron with schema pg_catalog;

-- Every day at 03:17 UTC. Running this again replaces the job of the same name.
select cron.schedule(
  'delete-old-usage-events',
  '17 3 * * *',
  $$delete from public.usage_events where received_at < now() - interval '6 months'$$
);
