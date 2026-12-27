-- Προκαταβολή βιολογικού (lib/deposit). stripe_payment_status = 'deposit'. Idempotent.
alter table public.bookings add column if not exists deposit_amount numeric(10,2);
