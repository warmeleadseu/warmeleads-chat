-- Killswitch voor onderzoeksbatches (plan en migratie 209 akkoord door Don, 11 dec 2026).
--
-- Een onderzoeksbatch loopt standaard door. Met `stop_na_leads` stopt hij bij
-- dat aantal geleverde leads: de batch gaat naar voltooid en zijn Meta-campagnes
-- gaan op pauze. Is er een `vervolg_batch_id` gekozen, dan start die (gewone,
-- vooraf klaargezette) batch op hetzelfde moment. Zie src/lib/onderzoekKillswitch.ts.

BEGIN;

ALTER TABLE customer_batches ADD COLUMN IF NOT EXISTS stop_na_leads integer
  CHECK (stop_na_leads IS NULL OR stop_na_leads > 0);
COMMENT ON COLUMN customer_batches.stop_na_leads IS 'Alleen onderzoeksbatches: stop (voltooid + campagnes op pauze) zodra zoveel leads geleverd zijn. Leeg = doorlopend.';

ALTER TABLE customer_batches ADD COLUMN IF NOT EXISTS vervolg_batch_id uuid
  REFERENCES customer_batches(id) ON DELETE SET NULL;
COMMENT ON COLUMN customer_batches.vervolg_batch_id IS 'Alleen onderzoeksbatches: gewone batch die start op het moment dat de killswitch afgaat.';

ALTER TABLE customer_batches ADD COLUMN IF NOT EXISTS killswitch_op timestamptz;
COMMENT ON COLUMN customer_batches.killswitch_op IS 'Moment waarop de killswitch van deze onderzoeksbatch afging (eenmalig).';

COMMIT;
