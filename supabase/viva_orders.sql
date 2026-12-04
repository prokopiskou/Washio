-- Viva Smart Checkout: παραγγελίες (order code → στοιχεία κράτησης + συναλλαγή).
-- Μόνο service role (RLS χωρίς policies): ο client δεν διαβάζει/γράφει ποτέ εδώ.
create table if not exists public.viva_orders (
  order_code     text primary key,               -- 16 ψηφία της Viva (string, όχι αριθμός)
  kind           text not null default 'booking', -- booking | pack (μελλοντικά)
  user_id        uuid references auth.users(id) on delete set null,
  booking_ref    text,
  amount_cents   integer not null check (amount_cents > 0),
  meta           jsonb not null,                 -- ίδιο με το Stripe metadata (lib/booking-charge)
  ret            text,                           -- παράμετροι εμφάνισης για /booking/confirmed
  status         text not null default 'pending', -- pending | paid
  transaction_id text,
  created_at     timestamptz not null default now(),
  paid_at        timestamptz
);
create index if not exists viva_orders_user_idx on public.viva_orders (user_id, created_at desc);
create index if not exists viva_orders_tx_idx on public.viva_orders (transaction_id);
alter table public.viva_orders enable row level security;
