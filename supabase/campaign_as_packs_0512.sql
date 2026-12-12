-- 5/12 11:00 Αθήνα: πακέτα AS Wash σε όσους έχουν κλείσει εκεί (εγκρίθηκε από Προκόπη 4/12).
-- Εκτελέστηκε 4/12: push a282d3ff-2e08-4b2d-adc6-c7ceeee282ca · email 2afad0f0-a117-43f8-9565-768f1d389f5f (κοινό 73).
-- Ο αποστολέας (lib/campaign-send): push → όσοι έχουν push (25) · email → όσοι ΔΕΝ έχουν push (48). Ένα μήνυμα ανά άτομο.
with base as (
  select distinct a.user_id
  from bookings b join audience_profiles a on a.user_id=b.user_id join auth.users u on u.id=b.user_id
  where b.location_id='019bcedf-9092-484a-971a-8b8a68232cd9' and b.status <> 'cancelled' and coalesce(b.source,'')<>'manual'
    and not a.internal and u.email !~* '(withinsuccess|prokopis71|giwrgos2070|alexandr\.sph|sk5vhy6dhz|g7cbwtydrr|\+test|appreview)'
    and not exists (select 1 from locations l where l.owner_id=b.user_id)
), seg as (select jsonb_build_object('users', jsonb_agg(jsonb_build_object('user_id', user_id))) s, count(*) n from base)
insert into public.campaigns (created_by, location_id, title, body, offer, segment, channels, status, scheduled_at, audience_size)
select 'prokopis (approved)', null, v.title, v.body,
  jsonb_build_object('url', 'https://www.washio.gr/packs?l=019bcedf-9092-484a-971a-8b8a68232cd9', 'cta', 'Δες τα πακέτα →',
    'preheader', 'Μέσα & Έξω από 13,50€ αντί 18€', 'kicker', 'AS WASH · ΠΑΚΕΤΑ', 'headline', 'Πλένεις στο AS Wash; Τώρα πιο φθηνά.',
    'bullets', '["5 πλυσίματα · 76,50€ (15,30€ το πλύσιμο) · ισχύει για 3 μήνες","10 πλυσίματα · 144€ (14,40€ το πλύσιμο) · ισχύει για 6 μήνες","5 πλυσίματα Δευτ–Πέμ · 67,50€ (13,50€ το πλύσιμο) · ισχύει για 3 μήνες","Ισχύουν για όλα τα αυτοκίνητά σου · για SUV από 15€ το πλύσιμο"]'::jsonb),
  seg.s, array[v.ch], 'scheduled', '2026-12-05 09:00:00+00', seg.n
from seg, (values
  ('push', 'Πακέτα στο AS Wash 🎟', 'Μέσα & Έξω από 13,50€ αντί 18€. Ισχύει για όλα τα αυτοκίνητά σου.'),
  ('email', 'Πακέτα στο AS Wash: γλιτώνεις έως 36€', 'Πάρε πακέτο Μέσα & Έξω και πλήρωσε από 13,50€ το πλύσιμο αντί 18€. Κλείνεις ώρα από την εφαρμογή όπως πάντα και στο πλυντήριο δεν πληρώνεις τίποτα.')
) as v(ch, title, body)
returning id, channels, title, audience_size, scheduled_at;
