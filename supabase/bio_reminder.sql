-- Υπενθύμιση βιολογικού 24 ώρες πριν (api/cron/sms → bioReminders). Idempotent.
alter table public.bookings add column if not exists bio_reminder_sent boolean not null default false;
