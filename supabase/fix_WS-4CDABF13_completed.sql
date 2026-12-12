-- WS-4CDABF13 (WASH PLUS ILIOUPOLI, 24/10 10:00): είχε ακυρωθεί από το πλυντήριο (21/10),
-- αλλά ο πελάτης ήρθε και πλήρωσε 15€. Περνάει ως κανονική ολοκληρωμένη κράτηση:
--   • status confirmed (ώρα πέρασε → μετράει ως ολοκληρωμένη), χωρίς στοιχεία ακύρωσης
--   • χωρίς κουπόνι: πλήρωσε 15€ → coupon_amount 0
--   • προμήθεια = 15€ × commission_rate του πλυντηρίου
-- ΜΗΝ τρέξεις μαζί το restore_coupon_WS-4CDABF13.sql, εκτός αν θες να του χαρίσεις −3€ για την επόμενη.

update public.bookings b
set status = 'confirmed',
    coupon_amount = 0,
    platform_fee = round(15 * coalesce(l.commission_rate, 10) / 100.0, 2),
    cancelled_at = null,
    cancelled_by = null,
    cancellation_reason = null,
    cancellation_details = null
from public.locations l
where l.id = b.location_id
  and b.booking_ref = 'WS-4CDABF13'
  and b.status = 'cancelled';

-- Έλεγχος: status confirmed · coupon 0 · total 15 · fee (π.χ. 0,75 στο 5%)
select booking_ref, status, total_amount, coupon_amount, platform_fee, stripe_payment_status, cancelled_by
from public.bookings where booking_ref = 'WS-4CDABF13';
