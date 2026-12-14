-- Cached barcode lookups.
--
-- For packaged food the ingredient most likely to be causing trouble is one
-- nobody would think to type: an emulsifier, a preservative, "natural
-- flavourings". Scanning the barcode gets the declared list from Open Food
-- Facts, which is the only way those enter the diary at all.
--
-- Cached because the same twenty products get scanned over and over in a
-- household, and because a lookup that works offline-ish and instantly on the
-- second scan is the difference between a habit and an annoyance. Open Food
-- Facts is a volunteer-run service; not hammering it for the same barcode
-- fifty times is also simple courtesy.

create table foodlog.barcode_products (
  barcode          text primary key,
  product_name     text,
  brands           text,
  ingredients_text text,
  raw              jsonb,
  fetched_at       timestamptz not null default now()
);

alter table foodlog.barcode_products
  add constraint barcode_products_barcode_shape
  check (barcode ~ '^[0-9]{6,14}$');

comment on table foodlog.barcode_products is
  'Shared cache of Open Food Facts responses. Holds no personal data -- a '
  'barcode and what the manufacturer declares -- so it is global rather than '
  'per-subject, and a second household benefits from a scan the first made.';

comment on column foodlog.barcode_products.fetched_at is
  'When this was retrieved. Nothing expires it automatically: a stale '
  'ingredients list is still the list that was on the packet when it was '
  'scanned, which is what the diary is recording.';

-- ---------------------------------------------------------------------------
-- access
-- ---------------------------------------------------------------------------

alter table foodlog.barcode_products enable row level security;

-- Deliberately SELECT only. Every write goes through the lookup route using the
-- service role, so the cache can only ever contain what Open Food Facts
-- actually returned.
--
-- The alternative -- letting clients insert, as foodlog.ingredients does -- is
-- not equivalent. The ingredients dictionary holds bare food names, where a bad
-- row is a nuisance. This table holds a claim about what is *in* a specific
-- product, shared across every household using the app, and a wrong claim here
-- would be read as fact by someone trying to work out what makes them ill.
grant select on foodlog.barcode_products to authenticated;

create policy barcode_products_select_all on foodlog.barcode_products
  for select to authenticated
  using (true);
