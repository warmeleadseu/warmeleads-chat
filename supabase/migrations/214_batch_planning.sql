-- Leverschema per batch ("planning"): wanneer een batch open is.
--
-- Alleen admins stellen dit in, op verzoek van de klant. Elke minuut kijkt
-- /api/cron/batch-planning of de batch open of dicht hoort te zijn en zet hem
-- zo nodig op gepauzeerd (reden 'planning') of weer op actief. De gekoppelde
-- Meta-campagnes gaan mee, via dezelfde afhandeling als handmatig pauzeren.
--
-- vensters:        [{ "van_dag": 1-7 (ma=1), "van": "07:00", "tot_dag": 1-7, "tot": "20:00" }]
--                  Leeg = altijd open (dan tellen alleen de uitzonderingen).
-- uitzonderingen:  [{ "van": iso, "tot": iso, "soort": "dicht" | "open", "notitie": text }]
-- laatste_toestand / laatste_wissel_op: wat de planning het laatst heeft
--                  toegepast; een handmatige statuswijziging daarna gaat voor
--                  tot de volgende wissel.
--
-- Een aparte tabel, niet op customer_batches: het portaal leest batches en
-- hoeft het schema zelf niet te zien (alleen "volgens planning, hervat op ...").

CREATE TABLE IF NOT EXISTS batch_planning (
  batch_id uuid PRIMARY KEY REFERENCES customer_batches(id) ON DELETE CASCADE,
  actief boolean NOT NULL DEFAULT true,
  vensters jsonb NOT NULL DEFAULT '[]'::jsonb,
  uitzonderingen jsonb NOT NULL DEFAULT '[]'::jsonb,
  laatste_toestand text CHECK (laatste_toestand IN ('open', 'dicht')),
  laatste_wissel_op timestamptz,
  laatste_fout text,
  bijgewerkt_door uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS batch_planning_actief_idx ON batch_planning (actief) WHERE actief;

ALTER TABLE batch_planning ENABLE ROW LEVEL SECURITY;

-- Nieuwe pauzereden 'planning' naast 'onbetaald'.
ALTER TABLE customer_batches DROP CONSTRAINT IF EXISTS customer_batches_gepauzeerd_reden_check;
ALTER TABLE customer_batches
  ADD CONSTRAINT customer_batches_gepauzeerd_reden_check
  CHECK (gepauzeerd_reden IN ('onbetaald', 'planning'));
