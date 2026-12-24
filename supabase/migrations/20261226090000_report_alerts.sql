-- When the person running the app was told about a report. Empty until the alert has gone out,
-- so `process-due-alarms` tries again after a failure and sends each report once.
alter table public.content_reports
add column if not exists owner_alerted_at timestamptz;

create index if not exists content_reports_waiting_for_alert_idx
on public.content_reports (created_at) where status = 'open' and owner_alerted_at is null;
