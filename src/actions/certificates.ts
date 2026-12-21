"use server";

import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { fetchAllIn } from "@/lib/fetch-all";
import type { CertificateField, CertificateRosterRow, CertificateTemplate } from "@/types";
import { requireRole } from "@/lib/require-role";

// certificate_templates has no RLS (no public consumer — only this file's
// actions and the admin designer page touch it), so every read/write here
// goes through the service-role client, same convention as
// shakha_feast_standings / competition_results.

const MAX_ASSET_BYTES = 4 * 1024 * 1024; // 4MB — leaves headroom under next.config.ts's 5mb server-action body limit

// Uploads a background/signature image to the public "certificate-assets"
// bucket (001_schema.sql). Goes through the service-role client — same
// reason as everything else in this file — so the bucket itself needs no
// storage RLS policies, just public:true for the printed <img> URLs.
// Takes the File itself, not a base64 string: React's server-action decoder
// counts every character of a string argument against a 1M-slot limit, so
// any image over ~750KB sent as base64 failed with "Maximum array nesting
// exceeded". A File travels as a multipart part and isn't counted.
export async function uploadCertificateAsset(feastId: string, file: File): Promise<{ url?: string; error?: string }> {
  const auth = await requireRole("certificates.manage");
  if ("error" in auth) return { error: auth.error };
  if (!(file instanceof Blob)) return { error: "Invalid file data." };
  if (file.size === 0) return { error: "File is empty." };
  if (file.size > MAX_ASSET_BYTES) return { error: "Image is too large — please use a file under 4MB." };
  const contentType = file.type;
  if (!contentType.startsWith("image/")) return { error: "Only image files are supported." };
  const buffer = Buffer.from(await file.arrayBuffer());

  const safeName = (file.name || "image").replace(/[^a-zA-Z0-9._-]/g, "_");
  const path = `${feastId}/${Date.now()}-${safeName}`;
  const admin = getSupabaseAdmin();
  const { error } = await admin.storage.from("certificate-assets").upload(path, buffer, { contentType, upsert: false });
  if (error) return { error: error.message };
  const { data } = admin.storage.from("certificate-assets").getPublicUrl(path);
  return { url: data.publicUrl };
}

export async function getCertificateTemplate(feastId: string): Promise<{ data?: CertificateTemplate | null; error?: string }> {
  const auth = await requireRole("certificates.manage");
  if ("error" in auth) return { error: auth.error };
  const { data, error } = await getSupabaseAdmin()
    .from("certificate_templates")
    .select("feast_id, paper_width_mm, paper_height_mm, background_image_url, fields, created_at, updated_at")
    .eq("feast_id", feastId)
    .maybeSingle();
  if (error) return { error: error.message };
  return { data: data as CertificateTemplate | null };
}

export interface SaveCertificateTemplateInput {
  feastId: string;
  paperWidthMm: number;
  paperHeightMm: number;
  backgroundImageUrl: string;
  fields: CertificateField[];
}

export async function saveCertificateTemplate(input: SaveCertificateTemplateInput): Promise<{ error?: string }> {
  const auth = await requireRole("certificates.manage");
  if ("error" in auth) return { error: auth.error };
  if (!(input.paperWidthMm > 0) || !(input.paperHeightMm > 0)) {
    return { error: "Paper width and height must be positive." };
  }
  const { error } = await getSupabaseAdmin()
    .from("certificate_templates")
    .upsert(
      {
        feast_id: input.feastId,
        paper_width_mm: input.paperWidthMm,
        paper_height_mm: input.paperHeightMm,
        background_image_url: input.backgroundImageUrl,
        fields: input.fields,
      },
      { onConflict: "feast_id" }
    );
  if (error) return { error: error.message };
  return {};
}

interface CompInfo {
  name: string;
  /** name prefixed with age category + gender, e.g. "Sub Junior Boys Elocution" — gender omitted when "common"/null. */
  label: string;
  /** competitions.name_en, falling back to name when unset. */
  nameEn: string;
  /** nameEn prefixed with age category + gender, same convention as label. */
  labelEn: string;
  /** Age category + gender only, e.g. "Sub Junior Boys". */
  categoryLabel: string;
  /** categoryLabel with competition_categories.name_en (falls back to name), e.g. "Poombatta 1 Boys". */
  categoryLabelEn: string;
}

// English names for categories stored in Malayalam (Category (EN) certificate field).
// shortcut: hard-coded by slug, no DB column; move to competition_categories.name_en if more are needed.
const CATEGORY_NAME_EN: Record<string, string> = { poombatta_1: "Poombatta 1", poombatta_2: "Poombatta 2" };

function buildCompetitionLabel(name: string, gender: string | null, categoryName: string | null): string {
  // Elder-category entrants are adults — "Boys"/"Girls" reads wrong for them,
  // so that category (any org's rename of it, e.g. "Elders") gets "Men"/"Women" instead.
  const isElder = (categoryName ?? "").toLowerCase().startsWith("elder");
  const genderWord = gender === "boy" ? (isElder ? "Men" : "Boys") : gender === "girl" ? (isElder ? "Women" : "Girls") : null; // "common" and null both stay unlabeled
  return [categoryName, genderWord, name].filter(Boolean).join(" ");
}

// Shared by both roster queries below — given a set of published
// feast_competition ids (and their names), returns one CertificateRosterRow
// per published individual result plus one row per member of every
// published team result (so each teammate gets their own certificate while
// sharing the team's place/grade/shakha).
async function buildRosterRows(
  admin: ReturnType<typeof getSupabaseAdmin>,
  fcIds: string[],
  compInfoByFc: Map<string, CompInfo>
): Promise<{ data?: CertificateRosterRow[]; error?: string }> {
  const rows: CertificateRosterRow[] = [];

  // Both reads are independent and can each exceed 1000 rows for a whole fest.
  const [indiv, team] = await Promise.all([
    fetchAllIn(fcIds, (ids, from, to) =>
      admin
        .from("competition_results")
        .select(
          "id, feast_competition_id, grade, position, participant_registration:participant_registrations(participant:participants(name, house_name, shakha:shakhas(name, meghala:meghalas(name, diocese:dioceses(name)))))"
        )
        .in("feast_competition_id", ids)
        .not("published_at", "is", null)
        .order("id")
        .range(from, to)
    ),
    fetchAllIn(fcIds, (ids, from, to) =>
      admin
        .from("team_results")
        .select(
          "id, feast_competition_id, grade, position, team_registration:team_registrations(shakha:shakhas(name, meghala:meghalas(name, diocese:dioceses(name))), team_registration_members(participant:participants(name, house_name)))"
        )
        .in("feast_competition_id", ids)
        .not("published_at", "is", null)
        .order("id")
        .range(from, to)
    ),
  ]);
  if (indiv.error) return { error: indiv.error };
  if (team.error) return { error: team.error };

  for (const r of indiv.data) {
    const partReg = Array.isArray(r.participant_registration) ? r.participant_registration[0] : r.participant_registration;
    const participant = Array.isArray(partReg?.participant) ? partReg?.participant[0] : partReg?.participant;
    const shakha = Array.isArray(participant?.shakha) ? participant?.shakha[0] : participant?.shakha;
    const meghala = Array.isArray(shakha?.meghala) ? shakha?.meghala[0] : shakha?.meghala;
    const diocese = Array.isArray(meghala?.diocese) ? meghala?.diocese[0] : meghala?.diocese;
    if (!participant) continue;
    const compInfo = compInfoByFc.get(r.feast_competition_id);
    rows.push({
      name: participant.name,
      houseName: participant.house_name ?? "",
      shakhaName: shakha?.name ?? "—",
      meghalaName: meghala?.name ?? "",
      dioceseName: diocese?.name ?? "",
      competitionName: compInfo?.name ?? "Competition",
      competitionLabel: compInfo?.label ?? "Competition",
      competitionNameEn: compInfo?.nameEn ?? "Competition",
      competitionLabelEn: compInfo?.labelEn ?? "Competition",
      categoryLabel: compInfo?.categoryLabel ?? "",
      categoryLabelEn: compInfo?.categoryLabelEn ?? "",
      place: r.position,
      grade: r.grade as "A" | "B" | "C" | null,
      feastCompetitionId: r.feast_competition_id,
    });
  }

  for (const r of team.data) {
    const teamReg = Array.isArray(r.team_registration) ? r.team_registration[0] : r.team_registration;
    const shakha = Array.isArray(teamReg?.shakha) ? teamReg?.shakha[0] : teamReg?.shakha;
    const meghala = Array.isArray(shakha?.meghala) ? shakha?.meghala[0] : shakha?.meghala;
    const diocese = Array.isArray(meghala?.diocese) ? meghala?.diocese[0] : meghala?.diocese;
    const members = teamReg?.team_registration_members ?? [];
    const compInfo = compInfoByFc.get(r.feast_competition_id);
    for (const m of members) {
      const participant = Array.isArray(m.participant) ? m.participant[0] : m.participant;
      if (!participant) continue;
      rows.push({
        name: participant.name,
        houseName: participant.house_name ?? "",
        shakhaName: shakha?.name ?? "—",
        meghalaName: meghala?.name ?? "",
        dioceseName: diocese?.name ?? "",
        competitionName: compInfo?.name ?? "Competition",
        competitionLabel: compInfo?.label ?? "Competition",
        competitionNameEn: compInfo?.nameEn ?? "Competition",
        competitionLabelEn: compInfo?.labelEn ?? "Competition",
        categoryLabel: compInfo?.categoryLabel ?? "",
        categoryLabelEn: compInfo?.categoryLabelEn ?? "",
        place: r.position,
        grade: r.grade as "A" | "B" | "C" | null,
        feastCompetitionId: r.feast_competition_id,
      });
    }
  }

  return { data: rows };
}

// Every participant with a published result across the whole feast.
export async function getCertificateRoster(feastId: string): Promise<{ data?: CertificateRosterRow[]; error?: string }> {
  const auth = await requireRole("certificates.manage");
  if ("error" in auth) return { error: auth.error };
  const admin = getSupabaseAdmin();

  const { data: fcs, error: fcErr } = await admin
    .from("feast_competitions")
    .select("id, competition:competitions(name, name_en, gender, competition_category:competition_categories(name, slug))")
    .eq("feast_id", feastId)
    .eq("result_status", "published");
  if (fcErr) return { error: fcErr.message };
  if (!fcs || fcs.length === 0) return { data: [] };

  const compInfoByFc = new Map<string, CompInfo>();
  for (const fc of fcs) {
    const competition = Array.isArray(fc.competition) ? fc.competition[0] : fc.competition;
    const category = Array.isArray(competition?.competition_category) ? competition?.competition_category[0] : competition?.competition_category;
    const name = competition?.name ?? "Competition";
    const nameEn = competition?.name_en || name;
    const gender = competition?.gender ?? null;
    const categoryName = category?.name ?? null;
    const categoryNameEn = (category?.slug && CATEGORY_NAME_EN[category.slug]) || categoryName;
    compInfoByFc.set(fc.id, {
      name,
      label: buildCompetitionLabel(name, gender, categoryName),
      nameEn,
      labelEn: buildCompetitionLabel(nameEn, gender, categoryName),
      categoryLabel: buildCompetitionLabel("", gender, categoryName),
      categoryLabelEn: buildCompetitionLabel("", gender, categoryNameEn),
    });
  }

  return buildRosterRows(admin, fcs.map((f) => f.id), compInfoByFc);
}

// Every participant with a published result for ONE competition — used by
// the "Print Certificate" button on /admin/results, scoped to whichever
// competition is currently selected there.
export async function getCertificateRosterForCompetition(feastCompetitionId: string): Promise<{ data?: CertificateRosterRow[]; error?: string }> {
  const auth = await requireRole("certificates.manage");
  if ("error" in auth) return { error: auth.error };
  const admin = getSupabaseAdmin();

  const { data: fc, error: fcErr } = await admin
    .from("feast_competitions")
    .select("id, competition:competitions(name, name_en, gender, competition_category:competition_categories(name, slug))")
    .eq("id", feastCompetitionId)
    .single();
  if (fcErr || !fc) return { error: fcErr?.message ?? "Competition not found" };

  const competition = Array.isArray(fc.competition) ? fc.competition[0] : fc.competition;
  const category = Array.isArray(competition?.competition_category) ? competition?.competition_category[0] : competition?.competition_category;
  const name = competition?.name ?? "Competition";
  const nameEn = competition?.name_en || name;
  const gender = competition?.gender ?? null;
  const categoryName = category?.name ?? null;
  const categoryNameEn = (category?.slug && CATEGORY_NAME_EN[category.slug]) || categoryName;
  const compInfoByFc = new Map([
    [fc.id, { name, label: buildCompetitionLabel(name, gender, categoryName), nameEn, labelEn: buildCompetitionLabel(nameEn, gender, categoryName), categoryLabel: buildCompetitionLabel("", gender, categoryName), categoryLabelEn: buildCompetitionLabel("", gender, categoryNameEn) }],
  ]);

  return buildRosterRows(admin, [fc.id], compInfoByFc);
}
