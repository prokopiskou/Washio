-- Washio — Προμήθειες πλυντηρίων (καρτέλα «Προμήθειες» στο dashboard).
-- Κατάλογος προμηθευτή (Μεϊντάνης) με τιμές χονδρικής + παραγγελίες πλυντηρίων.
-- Φάση 1: η παραγγελία φεύγει με email στον προμηθευτή. Φάση 2: OpenCart API (όταν δώσει κλειδί η Icop).
-- Μόνο service role (RLS χωρίς policies) — όλα περνάνε από /api/dashboard/supplies.

create table if not exists public.supply_products (
  id          uuid primary key default gen_random_uuid(),
  supplier    text not null default 'meintanis',
  code        text,
  name        text not null,
  category    text,
  subcategory text,
  brand       text,
  description text,
  image_url   text,
  source_url  text unique,
  sort        int not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists public.supply_variants (
  id         uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.supply_products(id) on delete cascade,
  package    text not null,
  price_ex   numeric(10,2) not null,   -- χονδρική χωρίς ΦΠΑ
  vat_pct    numeric(4,1) not null default 24,
  sort       int not null default 0,
  is_active  boolean not null default true,
  unique (product_id, package)
);

create table if not exists public.supply_orders (
  id             uuid primary key default gen_random_uuid(),
  ref            text not null unique,              -- π.χ. WSP-7K3M9Q
  supplier       text not null default 'meintanis',
  location_id    uuid not null,
  user_id        uuid,
  status         text not null default 'sent',      -- sent | failed | cancelled
  test           boolean not null default false,    -- δοκιμή: το email πήγε σε εμάς, όχι στον προμηθευτή
  payment_method text not null,                     -- cod | bank | pickup | card_link
  notes          text,
  subtotal_ex    numeric(10,2) not null,
  vat_total      numeric(10,2) not null,
  cod_fee        numeric(10,2) not null default 0,
  total          numeric(10,2) not null,
  billing        jsonb not null,                    -- επωνυμία, ΑΦΜ, ΔΟΥ, διεύθυνση, τηλέφωνο, email
  email_to       text,
  email_id       text,
  created_at     timestamptz not null default now()
);
create index if not exists supply_orders_loc_idx on public.supply_orders (location_id, created_at desc);

create table if not exists public.supply_order_items (
  id         uuid primary key default gen_random_uuid(),
  order_id   uuid not null references public.supply_orders(id) on delete cascade,
  variant_id uuid,
  product_id uuid,
  code       text,
  name       text not null,
  package    text,
  qty        int not null check (qty > 0),
  unit_ex    numeric(10,2) not null,
  vat_pct    numeric(4,1) not null,
  line_ex    numeric(10,2) not null,
  line_total numeric(10,2) not null
);

alter table public.supply_products    enable row level security;
alter table public.supply_variants    enable row level security;
alter table public.supply_orders      enable row level security;
alter table public.supply_order_items enable row level security;

-- Ρύθμιση: ποια πλυντήρια βλέπουν την καρτέλα, πού πάει το email, δοκιμή ή ζωντανά.
-- live=false → το email πάει ΜΟΝΟ στο test_to (εμείς). live=true → στο order_to (προμηθευτής) + αντίγραφο στο πλυντήριο.
insert into public.app_settings (key, value) values ('supplies', jsonb_build_object(
  'enabled_locations', jsonb_build_array('019bcedf-9092-484a-971a-8b8a68232cd9'),
  'live', false,
  'order_to', 'info@meintanis.com.gr',
  'test_to', 'prokopis71@gmail.com',
  'supplier_name', 'Meintanis Car Care Chemicals'
)) on conflict (key) do nothing;
