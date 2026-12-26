# Due alarm worker deployment

Deploy `process-due-alarms` with `DUE_ALARM_WORKER_SECRET` configured. The database migration deliberately does not enable a cron job; enable it only after the occurrence-aware mobile build is the minimum supported version.

Invoke the function once per minute with the header:

```text
x-worker-secret: <DUE_ALARM_WORKER_SECRET>
```

Circle miss alerts are only sent by this worker, so without the schedule nobody is alerted. For hosted Supabase, use Supabase Cron to issue an HTTP POST to the deployed Edge Function URL, and keep the URL and worker secret in Vault rather than in a migration.

Production already has this: the job `process-due-alarms-every-minute`, with the Vault secrets `due_alarm_project_url` and `due_alarm_worker_secret`. Don't add a second job, and change the Vault secret and `DUE_ALARM_WORKER_SECRET` together. To check the job:

```bash
npx supabase db query --linked --read-only "select jobname, schedule, active from cron.job"
```

The worker claims at most 100 overdue alarms and consumes at most 100 outbox records per invocation; retries are safe because occurrence, outbox, and per-device delivery keys are unique.

Alerts more than an hour old are marked processed without being sent. This stops a run after an outage from sending everything queued in the meantime. Misses are still recorded: an alarm that is many runs behind catches up by one run per invocation.

As its last step the worker starts Lock Screen cards for checkpoints that are about to open. It needs the three `APNS_` secrets, takes 8 seconds at most, and never holds up misses or alerts. See "Starting the card from the server" in the main README.
