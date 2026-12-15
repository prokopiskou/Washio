-- Δικαιούχος λογαριασμού για απόδοση εισπράξεων (dashboard → IbanCard). Εφαρμόστηκε 15/12/2026.
alter table public.locations add column if not exists iban_holder text;
