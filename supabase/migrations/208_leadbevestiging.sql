-- Leadbevestiging (akkoord idee Don, 7 dec 2026; deze migratie wacht op "akkoord migratie 208").
--
-- Zodra een lead bij een klant met leadbevestiging binnenkomt, krijgt de
-- aanvrager één e-mail: welk bedrijf hem gaat bellen, of zijn nummer klopt en
-- wanneer het hem uitkomt. Wat hij antwoordt, ziet de klant in het portaal.
-- Proef: standaard uit, per klant aan te zetten in de klantkaart.

BEGIN;

-- 1. Aan of uit per klant.
ALTER TABLE customers ADD COLUMN IF NOT EXISTS leadbevestiging boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN customers.leadbevestiging IS 'Aanvragers van leads voor deze klant krijgen een bevestigingsmail met nummercheck en belmoment. Zie src/lib/leadbevestiging.ts.';

-- 2. Eén bevestiging per lead: de rij wordt vóór het versturen geclaimd, zodat
--    een aanvrager nooit twee mails krijgt.
CREATE TABLE IF NOT EXISTS lead_bevestigingen (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lead_id         uuid NOT NULL UNIQUE REFERENCES leads(id) ON DELETE CASCADE,
  email           text,
  -- De klanten die in de mail genoemd zijn.
  klant_ids       uuid[] NOT NULL DEFAULT '{}',
  status          text NOT NULL DEFAULT 'verzenden' CHECK (status IN ('verzenden', 'verstuurd', 'mislukt')),
  verstuurd_op    timestamptz,
  fout            text,
  -- Antwoord over het nummer.
  nummer          text CHECK (nummer IN ('bevestigd', 'ander_nummer')),
  oud_nummer      text,
  nieuw_nummer    text,
  -- Gekozen belmoment: begin van het dagdeel, plus de tekst zoals de aanvrager hem koos.
  voorkeur_op     timestamptz,
  voorkeur_tekst  text,
  reacties        integer NOT NULL DEFAULT 0,
  gereageerd_op   timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS lead_bevestigingen_gereageerd ON lead_bevestigingen (gereageerd_op) WHERE gereageerd_op IS NOT NULL;
ALTER TABLE lead_bevestigingen ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE lead_bevestigingen IS 'Bevestigingsmails aan aanvragers en hun antwoord. Alleen via de server (service role).';

COMMIT;
