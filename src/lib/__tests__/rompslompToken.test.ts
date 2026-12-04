import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { encryptSecret } from '@/lib/integrations/tokenEncrypt';
import {
  TOKEN_SLEUTEL,
  bewaarRompslompToken,
  haalRompslompToken,
  testRompslompToken,
} from '@/lib/rompslompToken';

/* app_settings als simpele map. */
function nepInstellingen(begin: Record<string, string> = {}) {
  const rijen = new Map(Object.entries(begin));
  const db = {
    from: () => ({
      select: () => ({
        eq: (_k: string, key: string) => ({
          maybeSingle: async () => ({ data: rijen.has(key) ? { value: rijen.get(key) } : null, error: null }),
        }),
      }),
      upsert: async (r: { key: string; value: string }) => { rijen.set(r.key, r.value); return { error: null }; },
    }),
  } as unknown as SupabaseClient;
  return { db, rijen };
}

const antwoord = (status: number) => new Response('{}', { status });

describe('Rompslomp-token', () => {
  const vorigeSleutel = process.env.INTEGRATION_TOKEN_ENCRYPTION_KEY;
  const vorigeToken = process.env.ROMPSLOMP_API_TOKEN;
  beforeEach(() => {
    process.env.INTEGRATION_TOKEN_ENCRYPTION_KEY = 'test-integration-encryption-key-32chars!!';
    process.env.ROMPSLOMP_API_TOKEN = 'uit-vercel';
  });
  afterEach(() => {
    if (vorigeSleutel === undefined) delete process.env.INTEGRATION_TOKEN_ENCRYPTION_KEY;
    else process.env.INTEGRATION_TOKEN_ENCRYPTION_KEY = vorigeSleutel;
    if (vorigeToken === undefined) delete process.env.ROMPSLOMP_API_TOKEN;
    else process.env.ROMPSLOMP_API_TOKEN = vorigeToken;
  });

  it('gebruikt de opgeslagen token vóór die uit Vercel, en slaat hem versleuteld op', async () => {
    const { db, rijen } = nepInstellingen();
    await bewaarRompslompToken(db, '  nieuwe-token-1234567890  ');
    expect(rijen.get(TOKEN_SLEUTEL)).not.toContain('nieuwe-token');
    expect(await haalRompslompToken(db)).toEqual({ token: 'nieuwe-token-1234567890', bron: 'database' });
  });

  it('valt terug op Vercel als er niets is opgeslagen of de opslag onleesbaar is', async () => {
    expect(await haalRompslompToken(nepInstellingen().db)).toEqual({ token: 'uit-vercel', bron: 'vercel' });
    expect(await haalRompslompToken(nepInstellingen({ [TOKEN_SLEUTEL]: 'kapot' }).db)).toEqual({ token: 'uit-vercel', bron: 'vercel' });
    delete process.env.ROMPSLOMP_API_TOKEN;
    expect(await haalRompslompToken(nepInstellingen().db)).toEqual({ token: null, bron: 'geen' });
  });

  it('leest een eerder versleutelde token', async () => {
    const { db } = nepInstellingen({ [TOKEN_SLEUTEL]: encryptSecret('bestaand') });
    expect((await haalRompslompToken(db)).token).toBe('bestaand');
  });

  it('test de token alleen-lezend bij beide administraties', async () => {
    const urls: string[] = [];
    const ok = await testRompslompToken('t', (async (u: string) => { urls.push(u); return antwoord(200); }) as unknown as typeof fetch);
    expect(ok).toEqual({ ok: true });
    expect(urls).toHaveLength(2);
    expect(urls.every(u => u.includes('/sales_invoices?per_page=1'))).toBe(true);
  });

  it('geeft een duidelijke reden als Rompslomp de token weigert of geen toegang geeft', async () => {
    const r401 = await testRompslompToken('t', (async () => antwoord(401)) as unknown as typeof fetch);
    expect(r401.ok).toBe(false);
    expect(!r401.ok && r401.reden).toMatch(/weigert/);

    let n = 0;
    const r403 = await testRompslompToken('t', (async () => antwoord(n++ === 0 ? 200 : 403)) as unknown as typeof fetch);
    expect(!r403.ok && r403.reden).toMatch(/Warme Thuisbatterij Leads/);

    const weg = await testRompslompToken('t', (async () => { throw new Error('netwerk'); }) as unknown as typeof fetch);
    expect(!weg.ok && weg.reden).toMatch(/niet bereikbaar/);
  });
});
