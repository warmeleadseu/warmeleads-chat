-- Interesse in andere producten (extra vraag in het Meta-formulier) en het
-- aanbieden van zo'n lead in een andere branche ("kruisverkoop").
--
-- Bewust een aparte tabel en geen kolom op leads: het klantportaal en de
-- koppelingen lezen leads met select('*'), en dit antwoord mag nooit bij een
-- klant terechtkomen. Alleen de server (service role) leest deze tabellen.

CREATE TABLE IF NOT EXISTS lead_ook_interesse (
  lead_id uuid PRIMARY KEY REFERENCES leads(id) ON DELETE CASCADE,
  antwoord text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS lead_kruisverkoop (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bron_lead_id uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  nieuwe_lead_id uuid REFERENCES leads(id) ON DELETE SET NULL,
  branch text NOT NULL,
  aangemaakt_door uuid REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bron_lead_id, branch)
);

CREATE INDEX IF NOT EXISTS lead_ook_interesse_created_idx ON lead_ook_interesse (created_at DESC);
CREATE INDEX IF NOT EXISTS lead_kruisverkoop_nieuwe_idx ON lead_kruisverkoop (nieuwe_lead_id);

ALTER TABLE lead_ook_interesse ENABLE ROW LEVEL SECURITY;
ALTER TABLE lead_kruisverkoop ENABLE ROW LEVEL SECURITY;
