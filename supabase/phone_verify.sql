-- Επιβεβαίωση κινητού με κωδικό SMS στην πρώτη κράτηση με μετρητά (lib/phone-verify). 12/12/2026.
alter table public.profiles add column if not exists phone_verified text;          -- 69xxxxxxxx που επιβεβαιώθηκε
alter table public.profiles add column if not exists phone_verified_at timestamptz;
create table if not exists public.phone_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  phone text not null,
  code_hash text not null,
  attempts int not null default 0,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists phone_codes_user on public.phone_codes(user_id);
alter table public.phone_codes enable row level security; -- μόνο service role
select 'ok' as phone_verify;
