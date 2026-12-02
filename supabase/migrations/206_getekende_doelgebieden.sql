-- Getekende doelgebieden: een klantgebied dat op de kaart is getekend
-- (gemeenten aanklikken, vrij tekenen, gummen). Zie src/lib/gebied/.
--
-- target_type 'gebied':
--   geometrie   GeoJSON MultiPolygon in WGS84 ([lng, lat]); hierop rekent de verdeling
--   gebied_bron de bouwstenen waaruit het gebied is getekend (om later verder te tekenen)
--   marge_km    werkt zoals bij provincies: tot zoveel km buiten de rand telt mee
-- lat/lng/radius_km/provinces blijven leeg bij dit type.

ALTER TABLE customer_targets DROP CONSTRAINT IF EXISTS customer_targets_target_type_check;
ALTER TABLE customer_targets
  ADD CONSTRAINT customer_targets_target_type_check
  CHECK (target_type IN ('radius', 'province', 'gebied'));

ALTER TABLE customer_targets ADD COLUMN IF NOT EXISTS geometrie jsonb;
ALTER TABLE customer_targets ADD COLUMN IF NOT EXISTS gebied_bron jsonb;

-- Een getekend gebied moet een geometrie hebben.
ALTER TABLE customer_targets DROP CONSTRAINT IF EXISTS customer_targets_gebied_geometrie_chk;
ALTER TABLE customer_targets
  ADD CONSTRAINT customer_targets_gebied_geometrie_chk
  CHECK (target_type <> 'gebied' OR geometrie IS NOT NULL);

COMMENT ON COLUMN customer_targets.geometrie IS 'Alleen bij target_type gebied: GeoJSON MultiPolygon (WGS84) waarop de verdeling rekent.';
COMMENT ON COLUMN customer_targets.gebied_bron IS 'Alleen bij target_type gebied: de getekende bouwstenen (gemeenten, vormen, cirkels, provincies; erbij en eraf).';
