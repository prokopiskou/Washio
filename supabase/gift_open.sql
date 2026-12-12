-- «Ανοιχτό» δώρο: Μέσα & Έξω €15 σε όποιο πλυντήριο θέλει ο παραλήπτης.
-- Ο αποστολέας ΔΕΝ διαλέγει πλυντήριο → location_id/service_id κενά μέχρι την παραλαβή.
-- Στην παραλαβή ο φίλος διαλέγει πλυντήριο (Μέσα & Έξω ≤ €15) → δημιουργείται το pack_purchase
-- (τιμή = τιμή καταλόγου του πλυντηρίου· η διαφορά ως τα €15 μένει στο Washio).
alter table public.gifts alter column location_id drop not null;
alter table public.gifts alter column service_id drop not null;
alter table public.gifts add column if not exists kind text not null default 'service'; -- service | open
select 'ok' as gift_open;
-- Αξία ανοιχτού δώρου στο πακέτο: καλύπτει έως gift_value· η διαφορά (SUV / ακριβότερο πλυντήριο) πληρώνεται στο κατάστημα.
alter table public.pack_purchases add column if not exists gift_value numeric(8,2);
