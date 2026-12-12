-- Besteding van de killswitch ook over niet-gekoppelde campagnes (plan en
-- migratie 211 akkoord door Don, 12 dec 2026).
--
-- De bedraggrens (migratie 210) telde alleen de gekoppelde campagnes. Een
-- campagne die tijdens het onderzoek liep en daarna is losgekoppeld of uitgezet,
-- viel er dan buiten. Met een naamdeel telt de besteding van álle Meta-campagnes
-- met dat stuk tekst in de naam mee (sinds de start van de batch, ook als ze nu
-- uit staan), naast de gekoppelde. Zie src/lib/onderzoekKillswitch.ts.

BEGIN;

ALTER TABLE customer_batches ADD COLUMN IF NOT EXISTS besteding_campagne_naam text
  CHECK (besteding_campagne_naam IS NULL OR char_length(btrim(besteding_campagne_naam)) BETWEEN 3 AND 100);
COMMENT ON COLUMN customer_batches.besteding_campagne_naam IS 'Alleen onderzoeksbatches: de besteding van alle Meta-campagnes met deze tekst in de naam telt mee voor stop_bij_besteding, naast de gekoppelde campagnes. Leeg = alleen gekoppelde.';

COMMIT;
