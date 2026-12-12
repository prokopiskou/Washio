-- Wash plus Argyroupolis (Οκτώβριος): μόνο η WS-538DE780 (31/10) ολοκληρώθηκε.
-- Οι παρακάτω 3 δεν ήρθαν → no_show (χωρίς προμήθεια).
update public.bookings
set status = 'no_show'
where booking_ref in ('WS-51604BBE', 'WS-A7796F21', 'WS-18B6E982')
  and status = 'confirmed';
