-- Klanttaken in "Mijn taken" (akkoord Don, 7 dec 2026).
--
-- Een taak kon alleen bij een prospect horen. Signalen over klanten (batch bijna
-- op, batch klaar zonder vervolg, betaling dag 14, doorlopende factuur onbetaald,
-- terugbellen bij Klanten terugwinnen) kwamen daardoor alleen als e-mail binnen.
-- Nu kan een taak ook bij een klant horen.
--
-- bron + bron_ref zeggen welk signaal de taak maakte (bijv. 'herbestel_klaar' +
-- batch-id). Zolang zo'n taak open staat, komt er geen tweede voor hetzelfde
-- signaal. Bestaande taken veranderen niet.

ALTER TABLE prospect_tasks ALTER COLUMN prospect_id DROP NOT NULL;
ALTER TABLE prospect_tasks ADD COLUMN IF NOT EXISTS customer_id uuid REFERENCES customers(id) ON DELETE CASCADE;
ALTER TABLE prospect_tasks ADD COLUMN IF NOT EXISTS bron text;
ALTER TABLE prospect_tasks ADD COLUMN IF NOT EXISTS bron_ref text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'prospect_tasks_prospect_of_klant') THEN
    ALTER TABLE prospect_tasks ADD CONSTRAINT prospect_tasks_prospect_of_klant
      CHECK (prospect_id IS NOT NULL OR customer_id IS NOT NULL);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_prospect_tasks_customer ON prospect_tasks(customer_id) WHERE customer_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_prospect_tasks_open_bron
  ON prospect_tasks(bron, bron_ref) WHERE bron IS NOT NULL AND completed_at IS NULL;
