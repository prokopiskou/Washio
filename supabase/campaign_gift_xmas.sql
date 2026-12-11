-- Χριστούγεννα 2026: «Φέτος κάνε ένα άλλο δώρο» → /gift (δώρο πλυσίματος, commit 7be56cf).
-- ΠΡΟΣΧΕΔΙΟ — ΔΕΝ έχει τρέξει. Τρέχει ΜΟΝΟ μετά από: (1) push + deploy του 7be56cf, (2) δοκιμαστικό δώρο OK,
-- (3) έγκριση Προκόπη. Αλλάζεις το scheduled_at στην ώρα αποστολής (UTC).
-- Δύο κύματα (κανόνας αποστολέα): push → όσοι έχουν push · email → όσοι ΔΕΝ έχουν push. Ένα μήνυμα ανά άτομο.
-- Κοινό 11/12: 528 push + 3.170 email (180 χωρίς κανάλι).
insert into public.campaigns (created_by, location_id, title, body, offer, segment, channels, status, scheduled_at, audience_size)
select 'prokopis (approved)', null, v.title, v.body,
  jsonb_build_object('url', 'https://www.washio.gr/gift?c=' || v.tag, 'cta', 'Κάνε δώρο ένα πλύσιμο →',
    'preheader', 'Ένα πλύσιμο αυτοκινήτου για κάποιον που αγαπάς. Το λαμβάνει αμέσως, με την ευχή σου.',
    'kicker', 'ΧΡΙΣΤΟΥΓΕΝΝΑ ΜΕ WASHIO', 'headline', 'Φέτος κάνε ένα άλλο δώρο',
    'bullets', '["Διαλέγεις πλυντήριο και πλύσιμο από τον χάρτη","Γράφεις μια ευχή · το λαμβάνει αμέσως με SMS και email","Κλείνει ώρα όποτε θέλει και στο πλυντήριο δεν πληρώνει τίποτα"]'::jsonb,
    'footnote', 'Το δώρο ισχύει 6 μήνες · πληρωμή με κάρτα.'),
  jsonb_build_object('all', true), array[v.ch], 'scheduled', '2026-12-15 08:00:00+00', null
from (values
  ('push', 'xmas_gift_push', 'Φέτος κάνε ένα άλλο δώρο 🎁', 'Χάρισε ένα πλύσιμο αυτοκινήτου σε κάποιον που αγαπάς. Το λαμβάνει αμέσως, με την ευχή σου.'),
  ('email', 'xmas_gift_email', 'Φέτος τα Χριστούγεννα, κάνε ένα άλλο δώρο 🎁', 'Ξέχνα τις κάλτσες και τα αρωματικά αυτοκινήτου. Χάρισε σε κάποιον που αγαπάς ένα πεντακάθαρο αυτοκίνητο για τις γιορτές.')
) as v(ch, tag, title, body)
returning id, channels, title, scheduled_at;
