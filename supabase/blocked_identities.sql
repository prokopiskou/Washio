-- Λίστα αποκλεισμού (lib/booking-guard). Εφαρμόστηκε 12/12/2026.
-- Μπλοκάρισμα: insert into blocked_identities(kind, value, reason) values ('phone','69XXXXXXXX','…');
-- kind: user (auth id) | email | phone (10 τελευταία ψηφία) | device (ws_dev cookie) | ip
create table if not exists public.blocked_identities (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('user','email','phone','device','ip')),
  value text not null,
  reason text,
  created_at timestamptz not null default now(),
  unique (kind, value)
);
alter table public.blocked_identities enable row level security;
