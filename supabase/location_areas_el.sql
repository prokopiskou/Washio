-- Περιοχές στα ελληνικά (18/12/2026): αντικατάσταση «Notios/Ditikos/... Tomeas Athinon», «Pireas», «Thessaloniki» και κενών.
-- Πηγή: reverse geocoding Google (ελληνικά) από τις συντεταγμένες κάθε πλυντηρίου + ΤΚ.
begin;
update public.locations set city = 'Αθήνα' where id::text like '72623933%'; -- Auto moto · ΤΚ 104 45
update public.locations set city = 'Πετρούπολη' where id::text like '4779077e%'; -- Bill Custom
update public.locations set city = 'Αγία Βαρβάρα Ηρακλείου' where id::text like 'dea44117%'; -- Carwash Dretakis
update public.locations set city = 'Πετρούπολη' where id::text like '7e767343%'; -- Car Wash Ntanos
update public.locations set city = 'Ίλιον' where id::text like 'a3d3fbd4%'; -- Crystal Αγ. Νικολάου
update public.locations set city = 'Ίλιον' where id::text like 'c0ba8854%'; -- Crystal Αθηνάς
update public.locations set city = 'Άγιοι Ανάργυροι' where id::text like '68d77656%'; -- Eteka niovi · ΤΚ 135 61
update public.locations set city = 'Περιστέρι' where id::text like '0038223f%'; -- Peristeri Wash Lab
update public.locations set city = 'Κυψέλη' where id::text like 'abb517cf%'; -- PAPAS · ΤΚ 113 64
update public.locations set city = 'Αθήνα' where id::text like 'ad186ef9%'; -- Pit Stop Shine · ΤΚ 114 76
update public.locations set city = 'Αθήνα' where id::text like '6abd9096%'; -- Rainbow · ΤΚ 104 45
update public.locations set city = 'Νέος Κόσμος' where id::text like '23e4f0eb%'; -- Special car wash · Συγγρού 81 · ΤΚ 117 45
update public.locations set city = 'Ταύρος' where id::text like '3c82383e%'; -- APOLLON · ΤΚ 177 78
update public.locations set city = 'Παλαιό Φάληρο' where id::text like 'f14fca97%'; -- Fanis · ΤΚ 175 63
update public.locations set city = 'Καλλιθέα' where id::text like 'c486cecf%'; -- King
update public.locations set city = 'Άλιμος' where id::text like 'fa0b155c%'; -- Mr Car Wash
update public.locations set city = 'Καλλιθέα' where id::text like 'a5449577%'; -- Plexiwash · ΤΚ 176 75
update public.locations set city = 'Άλιμος' where id::text like '01ae47d7%'; -- Pure glow · ΤΚ 174 56
update public.locations set city = 'Μοσχάτο' where id::text like '5d04cc52%'; -- Top End
update public.locations set city = 'Παλαιό Φάληρο' where id::text like '9a33b86c%'; -- ΠΑΛΤΑΤΖΙΔΗΣ
update public.locations set city = 'Νίκαια' where id::text like '2fdb3dab%'; -- AQUAgarage
update public.locations set city = 'Νίκαια' where id::text like '8f0f1a3f%'; -- Car Wash Ικτίνου
update public.locations set city = 'Κερατσίνι' where id::text like '1ab462ed%'; -- Vastakis
update public.locations set city = 'Νίκαια' where id::text like '5f63df0d%'; -- Kristos
update public.locations set city = 'Πειραιάς' where id::text like 'b269ce00%'; -- SANDHU
update public.locations set city = 'Κερατσίνι' where id::text like 'f951d046%'; -- Singh
update public.locations set city = 'Αμπελόκηποι Θεσσαλονίκης' where id::text like '982671e2%'; -- Alfa Kapa
update public.locations set city = 'Πυλαία Θεσσαλονίκης' where id::text like '1d0272b2%'; -- Balla · ΤΚ 555 35
update public.locations set city = 'Βριλήσσια' where id::text like '5cca4ee5%'; -- Green Car Wash
update public.locations set city = 'Αγία Παρασκευή' where id::text like '5f3ca5d4%'; -- Mr Shine
update public.locations set city = 'Βριλήσσια' where id::text like '3b3c244e%'; -- Super Car Wash
update public.locations set city = 'Μεταμόρφωση' where id::text like '36f2183a%'; -- VGS Detailing
commit;
