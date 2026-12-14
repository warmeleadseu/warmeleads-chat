-- Afspraakresultaten (14 dec 2026). Een afspraakpartner (eerst Infinite Scale,
-- voor Thuisbatterijprijzen) zet bij een lead op status "afspraak" de datum
-- van de afspraak en later het resultaat: doorgegaan, geannuleerd of
-- verplaatst. Elke maandag gaat daarvan een overzicht rond en komt er een
-- conceptfactuur in Rompslomp voor de doorgegane afspraken.
-- Zie src/lib/afspraakResultaten.ts. Aan of uit via app_settings
-- 'afspraak_resultaten'; zonder die instelling gebeurt er niets.

BEGIN;

CREATE TABLE IF NOT EXISTS afspraak_resultaten (
  assignment_id      uuid PRIMARY KEY REFERENCES lead_assignments(id) ON DELETE CASCADE,
  lead_id            uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  customer_id        uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  -- Datum van de afspraak (Nederlandse kalenderdag). Leeg = nog niet ingevuld.
  afspraak_op        date,
  -- Leeg = nog geen resultaat. 'verplaatst' blijft alleen staan als er geen
  -- nieuwe datum bekend is; met een nieuwe datum gaat het resultaat terug naar leeg.
  resultaat          text CHECK (resultaat IN ('doorgegaan', 'geannuleerd', 'verplaatst')),
  -- De vorige datum bij een verplaatsing, voor het overzicht van die week.
  verplaatst_van     date,
  resultaat_op       timestamptz,
  ingevuld_door      text,
  -- Maandag van de week op wiens factuur deze afspraak kwam. Daarna ligt het resultaat vast.
  gefactureerd_week  date,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK (gefactureerd_week IS NULL OR resultaat = 'doorgegaan')
);

CREATE INDEX IF NOT EXISTS afspraak_resultaten_klant_datum ON afspraak_resultaten (customer_id, afspraak_op);
CREATE INDEX IF NOT EXISTS afspraak_resultaten_te_factureren ON afspraak_resultaten (customer_id) WHERE resultaat = 'doorgegaan' AND gefactureerd_week IS NULL;
CREATE INDEX IF NOT EXISTS afspraak_resultaten_lead ON afspraak_resultaten (lead_id);
ALTER TABLE afspraak_resultaten ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE afspraak_resultaten IS 'Datum en resultaat van afspraken die een afspraakpartner via het portaal plande. Alleen via de server (service role). Zie src/lib/afspraakResultaten.ts.';

COMMIT;
