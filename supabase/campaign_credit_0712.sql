-- Δευτ 7/12 10:00 Αθήνα: «Το −3€ σου ακόμα ισχύει» σε όσους ΔΕΝ έχουν κράτηση και έχουν ακόμα −3€.
-- (Η αντίστοιχη της 4/12 πήγε σε 0 λόγω bug στο min_credit — διορθώθηκε στο 641d44d.)
-- Ο αποστολέας: push → όσοι έχουν push · email → όσοι ΔΕΝ έχουν push. Ένα μήνυμα ανά άτομο.
-- Εγκρίθηκε από Προκόπη 6/12. Εκτελέστηκε 6/12 23:40: push a634d0a9-0018-45e0-bdd1-2ddedd124b0c · email 86a787c3-af8e-4bc3-a429-697150005566 (κοινό 1.604).
with base as (
  select a.user_id
  from public.audience_profiles a
  join public.profiles p on p.id = a.user_id
  join auth.users u on u.id = a.user_id
  where not a.internal
    and coalesce(p.referral_credit, 0) >= 3
    and not exists (select 1 from public.bookings b where b.user_id = a.user_id)
    and not exists (select 1 from public.locations l where l.owner_id = a.user_id)
    and u.email !~* '(withinsuccess|prokopis71|giwrgos2070|alexandr\.sph|sk5vhy6dhz|g7cbwtydrr|\+test|appreview)'
    and coalesce(u.raw_user_meta_data->>'source', '') <> 'manual'
), seg as (
  select jsonb_build_object('min_credit', 3, 'users', jsonb_agg(jsonb_build_object('user_id', user_id))) s, count(*) n from base
)
insert into public.campaigns (created_by, location_id, title, body, offer, segment, channels, status, scheduled_at, audience_size)
select 'prokopis (approved)', null, v.title, v.body,
  jsonb_build_object('url', 'https://www.washio.gr/map?c=' || v.tag, 'cta', 'Δες ελεύθερες ώρες →',
    'preheader', 'Μπαίνει αυτόματα στο πρώτο σου πλύσιμο.', 'kicker', 'WASHIO', 'headline', 'Το −3€ σου σε περιμένει',
    'bullets', '["Πλυντήρια κοντά σου με ελεύθερες ώρες σήμερα","Κλείνεις σε 10 δευτερόλεπτα, χωρίς ουρά","Πληρώνεις με κάρτα ή στο πλυντήριο"]'::jsonb,
    'footnote', 'Ένα κουπόνι ανά λογαριασμό · σε πλύσιμο από 12€.'),
  seg.s, array[v.ch], 'scheduled', '2026-12-07 08:00:00+00', seg.n
from seg, (values
  ('push', 'push_credit_0712', 'Το −3€ σου είναι ακόμα εδώ 🎁', 'Μπαίνει αυτόματα στο πρώτο σου πλύσιμο. Δες ποιο πλυντήριο κοντά σου είναι ελεύθερο.'),
  ('email', 'email_credit_0712', 'Το −3€ σου ακόμα ισχύει', 'Γράφτηκες, αλλά δεν έκλεισες ακόμα πλύσιμο. Το −3€ είναι ακόμα στον λογαριασμό σου και μπαίνει αυτόματα στο checkout.')
) as v(ch, tag, title, body)
returning id, channels, title, audience_size, scheduled_at;
