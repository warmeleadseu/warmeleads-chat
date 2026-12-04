import type { SupabaseClient } from '@supabase/supabase-js';
import { decryptSecret, encryptSecret } from './integrations/tokenEncrypt';

/**
 * De API-token van Rompslomp.
 *
 * Een Rompslomp-token verloopt niet: hij werkt tot iemand hem in Rompslomp
 * verwijdert of het account erachter de rechten kwijtraakt. Dat gebeurde in
 * november en december 2026 twee keer, en elke keer moest de nieuwe token via
 * Vercel en een nieuwe deploy worden gezet. Nu kan een superadmin hem zelf
 * vervangen in Externe omzet. Hij staat versleuteld in app_settings (alleen
 * de server kan die tabel lezen); de oude ROMPSLOMP_API_TOKEN in Vercel blijft
 * als terugval.
 */

export const TOKEN_SLEUTEL = 'rompslomp_api_token';
export const STATUS_SLEUTEL = 'rompslomp_status';
export const ROMPSLOMP_API = 'https://api.rompslomp.nl/api/v1';

export const ADMINISTRATIES = [
  { id: 99334194, naam: 'WarmeLeads.eu' },
  { id: 864709919, naam: 'Warme Thuisbatterij Leads' },
];

export type TokenBron = 'database' | 'vercel' | 'geen';

export async function haalRompslompToken(supabase: SupabaseClient): Promise<{ token: string | null; bron: TokenBron }> {
  const { data } = await supabase.from('app_settings').select('value').eq('key', TOKEN_SLEUTEL).maybeSingle();
  if (data?.value) {
    try {
      const token = decryptSecret(String(data.value)).trim();
      if (token) return { token, bron: 'database' };
    } catch (err) {
      console.error('[rompslomp] opgeslagen token niet te ontsleutelen, terugval op Vercel', err);
    }
  }
  const env = process.env.ROMPSLOMP_API_TOKEN?.trim();
  return env ? { token: env, bron: 'vercel' } : { token: null, bron: 'geen' };
}

export type TokenTest = { ok: true } | { ok: false; reden: string };

/** Alleen lezen: kan de token bij de verkoopfacturen van beide administraties? */
export async function testRompslompToken(token: string, doeFetch: typeof fetch = fetch): Promise<TokenTest> {
  for (const a of ADMINISTRATIES) {
    let res: Response;
    try {
      res = await doeFetch(`${ROMPSLOMP_API}/companies/${a.id}/sales_invoices?per_page=1`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        cache: 'no-store',
      });
    } catch {
      return { ok: false, reden: 'Rompslomp is niet bereikbaar. Probeer het zo nog eens.' };
    }
    if (res.status === 401) return { ok: false, reden: 'Rompslomp weigert deze token (ongeldig of verwijderd).' };
    if (res.status === 403 || res.status === 404) {
      return { ok: false, reden: `Deze token heeft geen toegang tot de verkoopfacturen van ${a.naam}. Maak hem aan onder een account met toegang tot die administratie.` };
    }
    if (!res.ok) return { ok: false, reden: `Rompslomp gaf foutcode ${res.status}.` };
  }
  return { ok: true };
}

export async function bewaarRompslompToken(supabase: SupabaseClient, token: string): Promise<void> {
  const { error } = await supabase.from('app_settings').upsert(
    { key: TOKEN_SLEUTEL, value: encryptSecret(token.trim()), updated_at: new Date().toISOString() },
    { onConflict: 'key' },
  );
  if (error) throw new Error(error.message);
}

export type RompslompStatus = { ok: boolean; op: string; fout?: string | null; bron?: TokenBron };

/** Uitkomst van de laatste ophaalronde, voor het scherm Externe omzet. */
export async function bewaarRompslompStatus(supabase: SupabaseClient, status: RompslompStatus): Promise<void> {
  await supabase.from('app_settings').upsert(
    { key: STATUS_SLEUTEL, value: JSON.stringify(status), updated_at: new Date().toISOString() },
    { onConflict: 'key' },
  );
}

export async function leesRompslompStatus(supabase: SupabaseClient): Promise<RompslompStatus | null> {
  const { data } = await supabase.from('app_settings').select('value').eq('key', STATUS_SLEUTEL).maybeSingle();
  if (!data?.value) return null;
  try { return JSON.parse(String(data.value)) as RompslompStatus; } catch { return null; }
}

/** Sleutels die niet via het algemene instellingenscherm mogen worden gezet
 *  (ook de menutelling van src/lib/navGebruik.ts). */
export const BESCHERMDE_INSTELLINGEN = [TOKEN_SLEUTEL, STATUS_SLEUTEL, 'admin_nav_gebruik'];
