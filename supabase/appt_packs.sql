-- Πακέτα σε πλυντήρια ΜΕ ΡΑΝΤΕΒΟΥ (όχι τούνελ). Φάση 1: AS Wash&Detailing (4/12).
-- Ο πελάτης αγοράζει πακέτο (κάρτα) → κλείνει ραντεβού «Από πακέτο» στο checkout (χωρίς πληρωμή στο ταμείο).
-- vehicle_class: 'car' (ΙΧ) | 'suv' (SUV, καλύπτει και ΙΧ) | 'any'
-- allowed_dows: ημέρες ISO (1=Δευτ … 7=Κυρ) · null = όλες.
alter table public.wash_packs add column if not exists vehicle_class text not null default 'any';
alter table public.wash_packs add column if not exists allowed_dows int[];
alter table public.pack_purchases add column if not exists vehicle_class text not null default 'any';
alter table public.pack_purchases add column if not exists allowed_dows int[];

-- AS Wash: Μέσα & Έξω 18€ (SUV 20€). ΑΝΕΝΕΡΓΑ μέχρι το deploy του κώδικα (is_active=false).
insert into public.wash_packs (location_id, service_id, name, washes, price, valid_days, sort_order, vehicle_class, allowed_dows, is_active)
select '019bcedf-9092-484a-971a-8b8a68232cd9', '610946b2-8553-44a4-bc08-477eceb31c13', v.name, v.washes, v.price, v.days, v.ord, v.vc, v.dows, false
from (values
  ('5 πλυσίματα',             5,  76.50,  90, 1, 'car', null::int[]),
  ('10 πλυσίματα',           10, 144.00, 180, 2, 'car', null::int[]),
  ('5 πλυσίματα Δευτ–Πέμ',    5,  67.50,  90, 3, 'car', '{1,2,3,4}'::int[]),
  ('5 πλυσίματα · SUV',       5,  85.00,  90, 4, 'suv', null::int[]),
  ('10 πλυσίματα · SUV',     10, 160.00, 180, 5, 'suv', null::int[]),
  ('5 πλυσίματα Δευτ–Πέμ · SUV', 5, 75.00, 90, 6, 'suv', '{1,2,3,4}'::int[])
) as v(name, washes, price, days, ord, vc, dows)
where not exists (select 1 from public.wash_packs p where p.location_id = '019bcedf-9092-484a-971a-8b8a68232cd9' and p.name = v.name);

select name, washes, price, round(price / washes, 2) per_wash, valid_days, vehicle_class, allowed_dows, is_active
from public.wash_packs where location_id = '019bcedf-9092-484a-971a-8b8a68232cd9' order by sort_order;

-- ΜΕΤΑ το deploy: ενεργοποίηση
-- update public.wash_packs set is_active = true where location_id = '019bcedf-9092-484a-971a-8b8a68232cd9';
