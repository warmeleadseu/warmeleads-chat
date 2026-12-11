-- Besteding-grens voor de killswitch van onderzoeksbatches (plan en migratie 210
-- akkoord door Don, 11 dec 2026).
--
-- Naast `stop_na_leads` (migratie 209) kan een onderzoeksbatch ook stoppen bij
-- een bedrag aan advertentie-uitgaven op zijn gekoppelde campagnes. Welke grens
-- het eerst gehaald wordt, laat de killswitch afgaan. De Meta-sync om het
-- kwartier haalt de actuele besteding op en zet die in `besteding_stand`.
-- Zie src/lib/onderzoekKillswitch.ts.

BEGIN;

ALTER TABLE customer_batches ADD COLUMN IF NOT EXISTS stop_bij_besteding numeric(10,2)
  CHECK (stop_bij_besteding IS NULL OR stop_bij_besteding > 0);
COMMENT ON COLUMN customer_batches.stop_bij_besteding IS 'Alleen onderzoeksbatches: stop zodra de gekoppelde campagnes sinds de start van de batch zoveel euro hebben uitgegeven. Leeg = geen bedraggrens.';

ALTER TABLE customer_batches ADD COLUMN IF NOT EXISTS besteding_stand numeric(10,2);
COMMENT ON COLUMN customer_batches.besteding_stand IS 'Laatst uit Meta opgehaalde besteding (euro) van de gekoppelde campagnes sinds de start van de batch.';

ALTER TABLE customer_batches ADD COLUMN IF NOT EXISTS besteding_bijgewerkt_op timestamptz;
COMMENT ON COLUMN customer_batches.besteding_bijgewerkt_op IS 'Moment waarop besteding_stand voor het laatst uit Meta is opgehaald.';

COMMIT;
