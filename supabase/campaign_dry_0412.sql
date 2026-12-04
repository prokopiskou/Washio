-- 4/12 10:00 Αθήνα: email «Στεγνό Σαββατοκύριακο» σε όσους δεν έχουν κράτηση (εγκρίθηκε από Προκόπη 3/12).
-- Εκτελέστηκε 3/12: A fba6b54c-198f-40fb-9dd6-763a8955896e (1417, με −3€) · B 952a2b04-14e3-490f-a9dd-36261800900e (1336).
-- Εκτός: ομάδα, πλυντήρια, source=manual, όσοι έχουν κράτηση.
with base as (
  select a.user_id, p.referral_credit cr
  from public.audience_profiles a
  join public.profiles p on p.id = a.user_id
  join auth.users u on u.id = a.user_id
  where not a.internal and a.can_email and a.email is not null
    and coalesce(a.bookings_ok,0) = 0 and a.first_booking_at is null
    and not exists (select 1 from public.bookings b where b.user_id = a.user_id)
    and not exists (select 1 from public.locations l where l.owner_id = a.user_id)
    and u.email !~* '(withinsuccess|prokopis71|giwrgos2070|alexandr\.sph|sk5vhy6dhz|g7cbwtydrr|\+test|appreview)'
    and coalesce(u.raw_user_meta_data->>'source','') <> 'manual'
)
insert into public.campaigns (created_by, location_id, title, body, offer, segment, channels, status, scheduled_at, audience_size)
select 'prokopis (approved)', null, v.title, v.body,
  jsonb_build_object('url', 'https://www.washio.gr/map?c=email_dry_0412' || v.tag, 'cta', 'Κάντε κράτηση τώρα →',
    'preheader', v.pre, 'kicker', 'WASHIO', 'headline', v.title),
  jsonb_build_object(v.credkey, 3,
    'users', (select jsonb_agg(jsonb_build_object('user_id', b.user_id)) from base b where (v.tag = 'a') = (coalesce(b.cr,0) >= 3))),
  array['email'], 'scheduled', '2026-12-04 08:00:00+00',
  (select count(*) from base b where (v.tag = 'a') = (coalesce(b.cr,0) >= 3))
from (values
  ('a', 'Στεγνό Σαββατοκύριακο. Το −3€ σου ακόμα ισχύει.',
   'Η βροχή σταμάτησε. Κλείσε πλύσιμο για Σάββατο ή Κυριακή σε 10 δευτερόλεπτα, χωρίς αναμονή στην ουρά. Το −3€ εφαρμόζεται αυτόματα.',
   'Κλείσε σε 10 δευτερόλεπτα, χωρίς ουρά', 'min_credit'),
  ('b', 'Στεγνό Σαββατοκύριακο. Ώρα για πλύσιμο.',
   'Μετά από μια εβδομάδα βροχή, το αυτοκίνητό σου το χρειάζεται. Δες ποιο πλυντήριο κοντά σου είναι ελεύθερο και κλείσε ώρα σε 10 δευτερόλεπτα.',
   'Δες ποιο πλυντήριο είναι ελεύθερο τώρα', 'max_credit')
) as v(tag, title, body, pre, credkey)
returning id, title, audience_size, scheduled_at;
