-- 19 Car Wash · βιολογικός 100€ · «τελευταία μέρα» → Σάββατο 21/11 10:00
-- Ξαναχρησιμοποιεί τις 2 καμπάνιες που «χάθηκαν» χθες (δεν είχε φύγει τίποτα).
update campaigns set
  title = 'Βιολογικός 100€ · τελευταία μέρα σήμερα',
  body = '19 Car Wash, Αβύδου 23, Ζωγράφου. Κλείσε ώρα σε 1 λεπτό.',
  status = 'scheduled', scheduled_at = '2026-11-21 10:00:00+02', sent_at = null
where id = 'de9bac03-2194-4292-9b61-e9dbf14e2d05' and status = 'missed';

update campaigns set
  title = 'Τελευταία μέρα: βιολογικός καθαρισμός 100€',
  offer = offer || '{"preheader": "Ζωγράφου, Αβύδου 23 · η προσφορά λήγει σήμερα", "footnote": "Η προσφορά λήγει σήμερα, Σάββατο 21/11."}'::jsonb,
  status = 'scheduled', scheduled_at = '2026-11-21 10:00:00+02', sent_at = null
where id = 'ec2f3a2a-411a-4cd0-b87c-5502a29b6ceb' and status = 'missed';

select id, channels, status, scheduled_at, title from campaigns
where id in ('de9bac03-2194-4292-9b61-e9dbf14e2d05','ec2f3a2a-411a-4cd0-b87c-5502a29b6ceb');
