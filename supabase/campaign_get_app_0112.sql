-- 1/12 20:00 Αθήνα: email «Κατέβασε την εφαρμογή» σε όσους έχουν ΜΟΝΟ web (εγκρίθηκε από Προκόπη).
-- Α: με ενεργό −3€ · Β: χωρίς −3€. Εκτός: ομάδα, πλυντήρια, όσοι έχουν εφαρμογή/push, εγγραφές τελευταίων 7 ημερών.
with base as (
  select a.user_id, p.referral_credit cr
  from public.audience_profiles a
  join public.profiles p on p.id = a.user_id
  join auth.users u on u.id = a.user_id
  where not a.internal and a.can_email and not a.can_push and a.email is not null
    and u.created_at < now() - interval '7 days'
    and not exists (select 1 from public.native_push_tokens n where n.user_id = a.user_id)
    and not exists (select 1 from public.app_installs i where i.user_id = a.user_id)
    and not exists (select 1 from public.locations l where l.owner_id = a.user_id)
)
insert into public.campaigns (created_by, location_id, title, body, offer, segment, channels, status, scheduled_at, audience_size)
select 'prokopis (approved)', null, v.title, v.body,
  jsonb_build_object('url', 'https://www.washio.gr/get-app?c=email_app_0112' || v.tag, 'cta', 'Κατέβασε την εφαρμογή →',
    'preheader', v.pre, 'kicker', 'WASHIO APP', 'headline', v.title,
    'bullets', v.bullets),
  jsonb_build_object('no_app', true, v.credkey, 3,
    'users', (select jsonb_agg(jsonb_build_object('user_id', b.user_id)) from base b where (v.tag = 'a') = (b.cr >= 3))),
  array['email'], 'scheduled', '2026-12-01 18:00:00+00',
  (select count(*) from base b where (v.tag = 'a') = (b.cr >= 3))
from (values
  ('a', 'Το −3€ σου σε περιμένει στην εφαρμογή',
   'Κατέβασε το Washio και κλείσε το πρώτο σου πλύσιμο σε 10 δευτερόλεπτα. Το −3€ εφαρμόζεται αυτόματα.',
   'Κλείνεις σε 10 δευτερόλεπτα από το κινητό', 'min_credit',
   '["Όλα τα πλυντήρια κοντά σου σε έναν χάρτη","QR στο κινητό, μπαίνεις κατευθείαν","Ειδοποίηση πριν το ραντεβού"]'::jsonb),
  ('b', 'Το Washio είναι πλέον εφαρμογή',
   'Κλείνεις πλύσιμο σε 10 δευτερόλεπτα, βλέπεις ποιο πλυντήριο είναι ελεύθερο τώρα και παίρνεις ειδοποίηση πριν το ραντεβού.',
   'Όλα τα πλυντήρια σε έναν χάρτη', 'max_credit',
   '["Όλα τα πλυντήρια κοντά σου σε έναν χάρτη","QR στο κινητό, μπαίνεις κατευθείαν","Το 5ο πλύσιμο στο ίδιο πλυντήριο με έκπτωση (Washio Club)"]'::jsonb)
) as v(tag, title, body, pre, credkey, bullets)
returning id, title, audience_size, scheduled_at;
