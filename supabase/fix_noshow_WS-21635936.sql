-- WS-21635936 (WASH PLUS ILIOUPOLI, 24/10 08:00): σημειώθηκε λάθος «Δεν εμφανίστηκε».
-- Επαναφορά σε κανονική κράτηση → μετράει ως ολοκληρωμένη (ώρα πέρασε).
-- Κουπόνι −3€ (redeem) και fee 0,60€ μένουν ως έχουν. Δεν είχε δοθεί επιβράβευση παραπομπής.

update public.bookings
set status = 'confirmed'
where booking_ref = 'WS-21635936' and status = 'no_show';

-- Έλεγχος: πρέπει να δείξει status = confirmed
select booking_ref, status, slot_date, slot_start_time, total_amount, coupon_amount, platform_fee
from public.bookings where booking_ref = 'WS-21635936';
