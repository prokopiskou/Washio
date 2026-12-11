-- Μηνιαίες συνδρομές πλυσιμάτων (Stripe subscriptions) — πάνω στα πακέτα.
-- Κάθε πληρωμένος μήνας (invoice.paid) = ένα pack_purchase με τα πλυσίματα του μήνα (λήγει στο τέλος της περιόδου).
alter table public.wash_packs add column if not exists recurring text check (recurring in ('month'));
alter table public.pack_purchases add column if not exists subscription_id uuid;

create table if not exists public.pack_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  pack_id uuid not null references public.wash_packs(id),
  location_id uuid not null references public.locations(id) on delete cascade,
  stripe_subscription_id text not null unique,
  stripe_customer_id text,
  status text not null default 'active',         -- Stripe status: active | past_due | canceled | incomplete …
  cancel_at_period_end boolean not null default false,
  current_period_end timestamptz,
  price numeric(8,2) not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists pack_subscriptions_user on public.pack_subscriptions(user_id);
alter table public.pack_subscriptions enable row level security;
drop policy if exists "own subs" on public.pack_subscriptions;
create policy "own subs" on public.pack_subscriptions for select using (auth.uid() = user_id);

-- Car Wash Alimos · «Μέσα & Έξω» (ΙΧ 15€ / SUV 18€) — συνδρομές με +2% έκπτωση. ΑΝΕΝΕΡΓΕΣ μέχρι το deploy.
insert into public.wash_packs (location_id, service_id, name, washes, price, valid_days, sort_order, vehicle_class, allowed_dows, is_active, recurring)
select 'b748fb42-a657-4cf8-8c9a-03b7f05e625a', 'eae9b2c7-c91f-4d19-8b13-42a1f3e986d1', v.name, v.washes, v.price, v.days, v.ord, v.vc, null, false, v.rec
from (values
  ('Συνδρομή Basic · 2 πλυσίματα/μήνα',          2,  26.40,  31, 11, 'car', 'month'),
  ('Συνδρομή Plus · 4 πλυσίματα/μήνα',           4,  48.60,  31, 12, 'car', 'month'),
  ('Plus εξάμηνο · 24 πλυσίματα (6 μήνες)',      24, 266.40, 183, 13, 'car', null),
  ('Συνδρομή Basic · SUV · 2 πλυσίματα/μήνα',    2,  31.70,  31, 14, 'suv', 'month'),
  ('Συνδρομή Plus · SUV · 4 πλυσίματα/μήνα',     4,  58.30,  31, 15, 'suv', 'month'),
  ('Plus εξάμηνο · SUV · 24 πλυσίματα (6 μήνες)', 24, 319.80, 183, 16, 'suv', null)
) as v(name, washes, price, days, ord, vc, rec)
where not exists (select 1 from public.wash_packs p where p.location_id = 'b748fb42-a657-4cf8-8c9a-03b7f05e625a' and p.name = v.name);

select name, washes, price, recurring, vehicle_class, is_active from public.wash_packs
where location_id = 'b748fb42-a657-4cf8-8c9a-03b7f05e625a' order by sort_order;

-- ΜΕΤΑ το deploy + Stripe webhook events (invoice.paid, customer.subscription.updated/deleted):
-- update public.wash_packs set is_active = true where location_id = 'b748fb42-a657-4cf8-8c9a-03b7f05e625a' and sort_order between 11 and 16;
