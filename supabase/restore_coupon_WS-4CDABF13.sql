-- WS-4CDABF13: ακυρώθηκε από το WASH PLUS ILIOUPOLI (21/10 17:13). Το −3€ επιστράφηκε
-- και 2 λεπτά μετά έληξε (η ημερομηνία λήξης του, 12/10, είχε ήδη περάσει).
-- Επαναφορά: +3€ στον πελάτη, νέα λήξη 31/10 23:59 (ώρα Ελλάδας).

with u as (select user_id from public.bookings where booking_ref = 'WS-4CDABF13')
update auth.users
set raw_app_meta_data = raw_app_meta_data
  || jsonb_build_object('coupon_expires_at', '2026-10-31T21:59:59.000Z', 'coupon_expired_at', null, 'coupon_reminder_at', null)
where id = (select user_id from u);

select public.apply_credit(
  (select user_id from public.bookings where booking_ref = 'WS-4CDABF13'),
  3, 'redeem', null, 'Επαναφορά κουπονιού (ακύρωση από πλυντήριο)'
);

-- Έλεγχος: credit = 3.00
select p.referral_credit, u.raw_app_meta_data->>'coupon_expires_at' as expires
from public.profiles p join auth.users u on u.id = p.id
where p.id = (select user_id from public.bookings where booking_ref = 'WS-4CDABF13');
