import { NextRequest, NextResponse } from 'next/server';
import { veldenUitWebhook, veldSleutel } from '@/lib/webhookVelden';
import { OOK_INTERESSE_SLEUTEL, ookInteresseUitBody } from '@/lib/ookInteresse';
import { verwerkOokInteresse } from '@/lib/kruisverkoopServer';
import { createServerClient } from '@/lib/supabase';
import { enrichLeadAddress, isValidPlace } from '@/lib/pdok';
import { distributeLead } from '@/lib/distribution';
import { isPhoneValid } from '@/lib/phoneValidation';
import { checkLeadProfanity } from '@/lib/profanityFilter';
import { quarantaineReden, zetInQuarantaine } from '@/lib/leadQuarantaine';
import { checkRateLimit } from '@/lib/rateLimit';
import { calculateQualityScore } from '@/lib/leadQuality';
import { fireLeadCapi } from '@/lib/aiCapiHooks';
import { isPartnerBranch } from '@/lib/branchPolicy';
import {
  buildPartnerProspectInsertRow,
  findRecentPartnerProspectByEmail,
  insertPartnerProspect,
  partnerProspectIngestLabel,
  type PartnerProspectPayload,
} from '@/lib/partnerProspectIngest';
import { resolvePartnerProspectAccountManagerId } from '@/lib/partnerProspectAssignment';

const COMMON_KEYS = new Set([
  'branch', 'customer_id', 'naam_klant', 'name', 'email', 'telefoonnummer', 'phone',
  'postcode', 'huisnummer', 'plaatsnaam', 'city', 'provincie', 'wervingsdatum',
  'status', 'bron', 'notities', 'land',
  'meta_campaign_id', 'meta_adset_id', 'meta_ad_id',
  'campaign_id', 'adset_id', 'ad_id',
  // Meta Lead Ads submission id (verschillende Zapier mapping namen);
  // gebruikt door CAPI for Lead Ads om events terug te matchen aan campagnes.
  'meta_leadgen_id', 'leadgen_id', 'lead_id', 'fb_lead_id',
  'bedrijfsnaam', 'company_name',
]);

/** Interne vraag bewaren; een fout mag de lead zelf niet tegenhouden. */
async function bewaarOokInteresse(supabase: ReturnType<typeof createServerClient>, leadId: string, antwoord: string, overschrijf: boolean) {
  const { error } = await supabase
    .from('lead_ook_interesse')
    .upsert({ lead_id: leadId, antwoord }, { onConflict: 'lead_id', ignoreDuplicates: !overschrijf });
  if (error) console.error('[webhook/leads] ook_interesse niet bewaard', leadId, error.message);
}

async function kruisverkoop(supabase: ReturnType<typeof createServerClient>, leadId: string, antwoord: string) {
  try {
    await verwerkOokInteresse(supabase, leadId, antwoord);
  } catch (e) {
    console.error('[webhook/leads] kruisverkoop mislukt', leadId, e);
  }
}

export async function POST(request: NextRequest) {
  try {
    const apiKey = request.headers.get('X-API-Key');
    if (!apiKey) {
      return NextResponse.json({ error: 'API key ontbreekt' }, { status: 401 });
    }

    const supabase = createServerClient();

    const { data: keyRecord, error: keyError } = await supabase
      .from('webhook_keys')
      .select('*, customers(id, name)')
      .eq('key', apiKey)
      .eq('is_active', true)
      .single();

    if (keyError || !keyRecord) {
      return NextResponse.json({ error: 'Ongeldige of inactieve API key' }, { status: 401 });
    }

    const rl = await checkRateLimit(`webhook:${apiKey}`, 100, 60 * 1000);
    if (!rl.allowed) {
      return NextResponse.json({ error: 'Rate limit overschreden' }, { status: 429 });
    }

    const body = await request.json();
    const branchSlug = body.branch || keyRecord.branch;

    const { data: branchRow } = await supabase
      .from('branches')
      .select('id, is_partner_branch')
      .eq('slug', branchSlug)
      .maybeSingle();

    const isPartnerProspectBranchHere = isPartnerBranch({
      slug: branchSlug,
      is_partner_branch:
        (branchRow as { is_partner_branch?: boolean | null } | null)?.is_partner_branch ?? null,
    });

    const { data: branchFields } = await supabase
      .from('branch_fields')
      .select('key')
      .eq('branch_id', branchRow?.id || '');

    const fieldKeys = new Set((branchFields || []).map((f: { key: string }) => f.key));

    /* Ook een veld dat in Zapier net anders heet telt mee; wat niet past,
       komt (alleen de namen, geen inhoud) in de logs. */
    /* "Ook interesse in andere producten?" is alleen voor ons: apart bewaren
       (lead_ook_interesse) en nooit als brancheveld, want die gaan naar de klant. */
    const ookInteresse = ookInteresseUitBody(body);
    const zonderIntern = Object.fromEntries(Object.entries(body).filter(([k]) => !veldSleutel(k).startsWith(OOK_INTERESSE_SLEUTEL)));
    const uitWebhook = veldenUitWebhook(zonderIntern, fieldKeys, COMMON_KEYS);
    const customFields: Record<string, string> = uitWebhook.velden;
    if (uitWebhook.leeg.length > 0 || uitWebhook.onbekend.length > 0) {
      console.warn('[webhook/leads] velden niet overgenomen', JSON.stringify({ branch: branchSlug, sleutel: keyRecord.label ?? null, leeg: uitWebhook.leeg, onbekend: uitWebhook.onbekend.slice(0, 30) }));
    }

    // Sommige Zapier-koppelingen mappen per ongeluk een keuzevraag (bv.
    // "wanneer wil je laten plaatsen?") op `plaatsnaam` i.p.v. op het juiste
    // branche-veld. De waarde is dan een ruwe optie ("binnen_1_maand") en geen
    // echte plaats. We slaan die niet als plaatsnaam op (PDOK vult de echte
    // plaats o.b.v. postcode), en bewaren de waarde alsnog in een passend
    // tijds-/planning-veld van de branche als dat nog leeg is.
    const rawPlace = body.plaatsnaam || body.city || '';
    let plaatsnaam = rawPlace;
    if (rawPlace && !isValidPlace(rawPlace)) {
      plaatsnaam = '';
      const timingKey = [...fieldKeys].find((k) => /wanneer|installat|planning/i.test(k));
      if (timingKey && !customFields[timingKey]) {
        customFields[timingKey] = String(rawPlace);
      }
    }

    const phone = body.telefoonnummer || body.phone || '';
    const metaCampaignId = body.meta_campaign_id || body.campaign_id || null;
    const metaAdsetId = body.meta_adset_id || body.adset_id || null;
    const metaAdId = body.meta_ad_id || body.ad_id || null;
    const metaLeadgenId =
      body.meta_leadgen_id || body.leadgen_id || body.lead_id || body.fb_lead_id || null;

    const lead = await enrichLeadAddress({
      branch: branchSlug,
      naam_klant: body.naam_klant || body.name || '',
      email: body.email || '',
      telefoonnummer: phone,
      phone_valid: isPhoneValid(phone),
      postcode: body.postcode || '',
      huisnummer: body.huisnummer || '',
      plaatsnaam,
      provincie: body.provincie || '',
      land: body.land || '',
      wervingsdatum: body.wervingsdatum || new Date().toISOString().split('T')[0],
      status: 'nieuw',
      bron: 'zapier',
      notities: body.notities || '',
      custom_fields: Object.keys(customFields).length > 0 ? customFields : {},
      ...(metaCampaignId && { meta_campaign_id: metaCampaignId }),
      ...(metaAdsetId && { meta_adset_id: metaAdsetId }),
      ...(metaAdId && { meta_ad_id: metaAdId }),
      ...(metaLeadgenId && { meta_leadgen_id: String(metaLeadgenId) }),
    });

    if (!lead.naam_klant) {
      return NextResponse.json({ error: 'naam_klant is verplicht' }, { status: 400 });
    }

    /* ── Partner-branches → prospects (geen lead-pool / distributie) ── */
    if (isPartnerProspectBranchHere) {
      const partnerBranch = branchSlug as string;
      if (lead.email) {
        const dup = await findRecentPartnerProspectByEmail(supabase, lead.email, partnerBranch);
        if (dup) {
          await supabase
            .from('webhook_keys')
            .update({
              last_used_at: new Date().toISOString(),
              request_count: (keyRecord.request_count || 0) + 1,
            })
            .eq('id', keyRecord.id);
          return NextResponse.json({
            success: true,
            prospect_id: dup.id,
            deduplicated: true,
            ingest: 'prospect',
          });
        }
      }

      const quality_score = calculateQualityScore(lead);

      const payload: PartnerProspectPayload = {
        ...body,
        naam_klant: lead.naam_klant,
        email: lead.email,
        telefoonnummer: lead.telefoonnummer,
        postcode: lead.postcode,
        huisnummer: lead.huisnummer,
        plaatsnaam: lead.plaatsnaam,
        provincie: lead.provincie,
        land: lead.land,
        wervingsdatum: lead.wervingsdatum as string | undefined,
        bron: lead.bron as string | undefined,
        meta_campaign_id: lead.meta_campaign_id as string | undefined,
        meta_adset_id: lead.meta_adset_id as string | undefined,
        meta_ad_id: lead.meta_ad_id as string | undefined,
        notities: lead.notities,
        custom_fields: lead.custom_fields as Record<string, unknown> | undefined,
        lat: lead.lat as number | undefined,
        lng: lead.lng as number | undefined,
        phone_valid: lead.phone_valid as boolean | undefined,
        quality_score,
        lead_status: lead.status as string | undefined,
        lead_customer_id: lead.customer_id != null ? String(lead.customer_id) : undefined,
      };

      const accountManagerId = await resolvePartnerProspectAccountManagerId(supabase, partnerBranch);

      const row = buildPartnerProspectInsertRow(
        partnerBranch,
        payload,
        customFields,
        {
          plaatsnaam: lead.plaatsnaam,
          provincie: lead.provincie,
          postcode: lead.postcode,
          land: lead.land,
        },
        accountManagerId,
      );

      const pr = await insertPartnerProspect(supabase, row, {
        title: 'Ingekomen via partner-webhook',
        body: `${partnerProspectIngestLabel(partnerBranch)} (Zapier/Meta).`,
        type: 'created',
      });

      if (!pr) {
        return NextResponse.json({ error: 'Prospect opslaan mislukt' }, { status: 500 });
      }

      await supabase
        .from('webhook_keys')
        .update({
          last_used_at: new Date().toISOString(),
          request_count: (keyRecord.request_count || 0) + 1,
        })
        .eq('id', keyRecord.id);

      return NextResponse.json({
        success: true,
        prospect_id: pr.id,
        ingest: 'prospect',
      });
    }

    // Deduplication: if same email+branch exists within 30 days, don't create
    // a new record but still run distribution on the existing lead
    if (lead.email) {
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      const { data: existing } = await supabase
        .from('leads')
        .select('id, branch, lat, lng')
        .eq('email', lead.email)
        .eq('branch', lead.branch)
        .gte('created_at', thirtyDaysAgo)
        .limit(1);
      if (existing && existing.length > 0) {
        const dup = existing[0];
        if (dup.lat && dup.lng) {
          try {
            await distributeLead({ id: dup.id, branch: dup.branch, lat: dup.lat, lng: dup.lng });
          } catch { /* distribution failure should not block webhook */ }
        }
        if (ookInteresse) {
          await bewaarOokInteresse(supabase, dup.id, ookInteresse, false);
          await kruisverkoop(supabase, dup.id, ookInteresse);
        }
        // Dedup-pad: nieuwe Lead-CAPI event is overbodig; oorspronkelijke lead is al verstuurd.
        return NextResponse.json({ success: true, lead_id: dup.id, deduplicated: true });
      }
    }

    const profanity = checkLeadProfanity(lead as Record<string, unknown>);
    if (profanity.blocked) {
      /* Niet weggooien: een beheerder beoordeelt hem (de woordenlijst raakt
         ook gewone achternamen). Antwoord 200, anders blijft Zapier het
         opnieuw proberen. Lukt het bewaren niet, dan 500: dan probeert Zapier
         het later opnieuw en raakt de lead niet kwijt. */
      const q = await zetInQuarantaine(supabase, {
        route: 'webhook',
        reden: quarantaineReden(profanity),
        lead: lead as Record<string, unknown>,
        metaLeadgenId: typeof lead.meta_leadgen_id === 'string' ? lead.meta_leadgen_id : null,
      });
      if (!q.ok) {
        console.error('Webhook quarantaine mislukt:', q.fout);
        return NextResponse.json({ error: 'Verwerking mislukt' }, { status: 500 });
      }
      return NextResponse.json({ success: true, quarantaine: true, quarantaine_id: q.id });
    }

    const quality_score = calculateQualityScore(lead);

    const { data, error } = await supabase.from('leads').insert({ ...lead, quality_score }).select().single();

    if (error) {
      console.error('Webhook lead insert error:', error);
      return NextResponse.json({ error: 'Lead opslaan mislukt' }, { status: 500 });
    }

    if (ookInteresse) await bewaarOokInteresse(supabase, data.id, ookInteresse, true);

    await supabase
      .from('webhook_keys')
      .update({
        last_used_at: new Date().toISOString(),
        request_count: (keyRecord.request_count || 0) + 1,
      })
      .eq('id', keyRecord.id);

    if (data.lat && data.lng) {
      try {
        await distributeLead({ id: data.id, branch: data.branch, lat: data.lat, lng: data.lng });
      } catch { /* distribution failure should not block webhook */ }
    }

    /* Pas na de eigen verdeling: interesse in een andere branche wordt daar
       een eigen lead, die ook verdeeld wordt. */
    if (ookInteresse) await kruisverkoop(supabase, data.id, ookInteresse);

    fireLeadCapi(data.id);

    return NextResponse.json({ success: true, lead_id: data.id });
  } catch (err) {
    console.error('Webhook error:', err);
    return NextResponse.json({ error: 'Verwerking mislukt' }, { status: 500 });
  }
}
