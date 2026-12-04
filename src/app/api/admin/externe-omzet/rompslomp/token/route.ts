import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/adminAuth';
import { createServerClient } from '@/lib/supabase';
import { logAudit } from '@/lib/audit';
import {
  TOKEN_SLEUTEL,
  bewaarRompslompToken,
  haalRompslompToken,
  leesRompslompStatus,
  testRompslompToken,
} from '@/lib/rompslompToken';

/**
 * GET  — waar komt de Rompslomp-token vandaan en hoe ging de laatste ronde.
 * POST { token } — eerst testen bij Rompslomp (alleen lezen), dan versleuteld
 *       opslaan. De token zelf gaat nooit terug naar de browser of de audit-log.
 * Alleen superadmins.
 */

export async function GET(request: NextRequest) {
  const { error } = await requireSuperAdmin(request);
  if (error) return error;
  const supabase = createServerClient();
  const [{ bron }, status, { data: rij }] = await Promise.all([
    haalRompslompToken(supabase),
    leesRompslompStatus(supabase),
    supabase.from('app_settings').select('updated_at').eq('key', TOKEN_SLEUTEL).maybeSingle(),
  ]);
  return NextResponse.json({ bron, token_bijgewerkt_op: rij?.updated_at ?? null, laatste_ronde: status });
}

export async function POST(request: NextRequest) {
  const { admin, error } = await requireSuperAdmin(request);
  if (error) return error;

  let body: { token?: unknown };
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Ongeldige invoer' }, { status: 400 });
  }
  const token = typeof body.token === 'string' ? body.token.replace(/[\s\u2028\u2029]+/g, '') : '';
  if (token.length < 20 || token.length > 200) {
    return NextResponse.json({ error: 'Dit lijkt geen Rompslomp-token. Kopieer de hele token uit Rompslomp.' }, { status: 400 });
  }

  const test = await testRompslompToken(token);
  if (!test.ok) return NextResponse.json({ error: test.reden }, { status: 422 });

  const supabase = createServerClient();
  try {
    await bewaarRompslompToken(supabase, token);
  } catch (err) {
    console.error('[rompslomp/token] opslaan mislukt', err);
    return NextResponse.json({ error: 'Opslaan mislukt' }, { status: 500 });
  }

  await logAudit({
    adminId: admin?.id ?? null,
    adminName: admin?.name ?? null,
    action: 'rompslomp_token_vervangen',
    entityType: 'instelling',
    entityId: TOKEN_SLEUTEL,
    details: { getest: true, eindigt_op: token.slice(-4) },
  }).catch(() => {});

  return NextResponse.json({ ok: true });
}
