-- Δώρο πλυσίματος (Χριστούγεννα 2026).
-- Ο αποστολέας διαλέγει πλυντήριο + υπηρεσία στον χάρτη, πληρώνει με κάρτα, γράφει κινητό/email του φίλου
-- και (προαιρετικά) ευχή. Ο φίλος παίρνει SMS + email με link /gift/<code> → «Πάρε το δώρο» → γίνεται
-- πακέτο 1 πλυσίματος στον λογαριασμό του → κλείνει ραντεβού κανονικά («Από πακέτο» στο checkout).
--
-- Λογιστικά: το δώρο είναι pack_purchase (1 πλύσιμο) από την ώρα της πληρωμής:
--   status 'gift'   = πληρωμένο, δεν έχει παραληφθεί (ανήκει προσωρινά στον αποστολέα, ΔΕΝ χρησιμοποιείται)
--   status 'active' = το παρέλαβε ο φίλος (user_id = ο φίλος)
-- Η εκκαθάριση (pack sales) το μετράει τον μήνα της πληρωμής, όπως κάθε πακέτο.

alter table public.pack_purchases alter column pack_id drop not null;

create table if not exists public.gifts (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  sender_user_id uuid not null references auth.users(id) on delete cascade,
  sender_name text not null,
  recipient_name text not null,
  recipient_phone text,
  recipient_email text,
  message text,
  location_id uuid not null references public.locations(id),
  service_id uuid not null references public.services(id),
  service_name text not null,
  vehicle_class text not null default 'car',      -- car | suv
  price numeric(8,2) not null,
  payment_intent_id text unique,
  purchase_id uuid references public.pack_purchases(id),
  status text not null default 'pending',          -- pending | paid | claimed | refunded
  expires_at timestamptz,
  notified_sms_at timestamptz,
  notified_email_at timestamptz,
  sender_notified_at timestamptz,
  claimed_by uuid references auth.users(id),
  claimed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists gifts_sender on public.gifts(sender_user_id);
create index if not exists gifts_status on public.gifts(status);
-- Μόνο server-side (service role): καμία πρόσβαση από τον browser.
alter table public.gifts enable row level security;

select 'ok' as gifts_table, (select is_nullable from information_schema.columns where table_name = 'pack_purchases' and column_name = 'pack_id') as pack_id_nullable;
