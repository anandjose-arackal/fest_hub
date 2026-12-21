// Hand-written interfaces matching supabase/migrations/*.sql. Query results
// are cast into these (`as Participant`, etc.) rather than inferred through
// a generated Database type — matches the source app's pattern. Keep these
// in sync with the SQL by hand; the SQL is ground truth.

// trophy_manager: back-office login whose only screens are /admin/trophies
// (trophy + certificate handover tracking) — see src/lib/permissions.ts.
export type UserRole = "admin" | "me_admin" | "sa_admin" | "trophy_manager";

// Optional org hierarchy (see supabase/migrations/001_schema.sql):
// Diocese -> Meghala -> Shakha, Shakha is the default/leaf level. Which
// tiers are in play for an org is org_settings.hierarchy_level, not a
// per-row flag — dioceses/meghalas simply sit unused for a 'shakha'-level
// org rather than being conditionally absent from the schema.
export type HierarchyLevel = "shakha" | "meghala" | "diocese";

export interface Diocese {
  id: string;
  name: string;
  slug: string;
  color: string;
  created_at: string;
}

export interface Meghala {
  id: string;
  name: string;
  slug: string;
  diocese_id: string | null;
  color: string;
  created_at: string;
  diocese?: Diocese | null;
}

export interface Shakha {
  id: string;
  name: string;
  slug: string;
  color: string;
  meghala_id: string | null;
  created_at: string;
  meghala?: Meghala | null;
}

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  shakha_id: string | null;
  meghala_id: string | null;
  diocese_id: string | null;
  created_at: string;
  updated_at: string;
  shakha?: Shakha | null;
  meghala?: Meghala | null;
  diocese?: Diocese | null;
}

export type FeastStatus = "draft" | "registration_open" | "ongoing" | "completed";
export type FeastType = "literature" | "arts" | "sports" | "general" | string;

export interface Feast {
  id: string;
  name: string;
  slug: string;
  type: FeastType;
  year: string;
  status: FeastStatus | string;
  description: string | null;
  venue: string | null;
  start_date: string | null;
  end_date: string | null;
  registration_edit_deadline: string | null;
  registration_deadline: string | null;
  is_external: boolean;
  include_in_overall: boolean;
  requires_dob: boolean;
  collect_photos: boolean;
  house_label: string;
  created_at: string;
  updated_at: string;
}

export interface Stage {
  id: string;
  feast_id: string;
  number: number;
  title: string;
  venue: string | null;
  created_at: string;
}

export interface CompetitionCategory {
  id: string;
  slug: string;
  name: string;
  min_dob: string | null;
  max_dob: string | null;
  sort_order: number;
  created_at: string;
}

export type CompetitionGender = "boy" | "girl" | "common" | null;

export interface Competition {
  id: string;
  name: string;
  /** English competition name — used by the certificate builder's "Competition Name (English)" field. NULL until set. */
  name_en: string | null;
  type: "individual" | "group" | string;
  category: string | null;
  description: string | null;
  gender: CompetitionGender;
  competition_category_id: string | null;
  icon: string | null;
  max_per_shakha: number;
  max_team_size: number | null;
  created_at: string;
}

export type CompStatus = "upcoming" | "progressing" | "completed" | "published";
export type ResultStatus = "draft" | "published";

export interface FeastCompetition {
  id: string;
  feast_id: string;
  competition_id: string;
  display_order: number;
  time_slot: string | null;
  venue: string | null;
  max_slots: number | null;
  stage_id: string | null;
  scheduled_time: string | null;
  comp_status: CompStatus;
  progress_pct: number | null;
  info: string | null;
  max_score: number | null;
  result_status: ResultStatus;
  created_at: string;
  competition?: Competition;
  stage?: Stage | null;
}

export interface Participant {
  id: string;
  feast_id: string;
  shakha_id: string | null;
  name: string;
  house_name: string | null;
  date_of_birth: string | null;
  membership_number?: string | null;
  gender: string | null;
  category: string | null;
  competition_category_id: string | null;
  phone: string | null;
  registration_number: string | null;
  photo_url?: string | null;
  created_at: string;
  updated_at: string;
  shakha?: Shakha | null;
}

export interface ParticipantRegistration {
  id: string;
  participant_id: string;
  feast_competition_id: string;
  participated: boolean;
  chance_no: number | null;
  created_at: string;
  participant?: Participant;
  feast_competition?: FeastCompetition;
}

export interface TeamRegistration {
  id: string;
  feast_id: string;
  feast_competition_id: string;
  shakha_id: string;
  team_name: string;
  participated: boolean;
  chance_no: number | null;
  created_at: string;
  updated_at: string;
  shakha?: Shakha;
}

export interface TeamRegistrationMember {
  id: string;
  team_registration_id: string;
  participant_id: string;
  feast_competition_id: string;
  created_at: string;
  participant?: Participant;
}

export type Grade = "A" | "B" | "C" | null;

export interface CompetitionResult {
  id: string;
  feast_competition_id: string;
  participant_registration_id: string;
  score: number;
  grade: Grade;
  grade_points: number;
  position: number | null;
  position_points: number;
  total_points: number;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface TeamResult {
  id: string;
  feast_competition_id: string;
  team_registration_id: string;
  score: number;
  grade: Grade;
  grade_points: number;
  position: number | null;
  position_points: number;
  total_points: number;
  published_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ShakhaFeastStanding {
  id: string;
  feast_id: string;
  shakha_id: string;
  sub_junior_points: number;
  junior_points: number;
  senior_points: number;
  super_senior_points: number;
  elder_points: number;
  team_points: number;
  grand_total: number;
  first_place_count: number;
  second_place_count: number;
  third_place_count: number;
  a_grade_count: number;
  b_grade_count: number;
  c_grade_count: number;
  rank: number | null;
  updated_at: string;
  shakha?: Shakha;
}

export type PortalTheme = "violet" | "ocean" | "sunset" | "aurora" | "carnival" | "amethyst" | "golden" | "plum" | "midnight" | "emerald" | "championship" | "burgundy" | "nebula";

export interface OrgSettings {
  id: true;
  app_name: string;
  org_name_en: string;
  org_name_local: string;
  area_name_en: string;
  area_name_local: string;
  tagline: string;
  logo_url: string;
  hierarchy_level: HierarchyLevel;
  theme: PortalTheme;
  created_at: string;
  updated_at: string;
}

export type CertificateFieldType = "name" | "house_name" | "name_house" | "place" | "place_grade" | "place_grade_short" | "shakha" | "meghala" | "shakha_meghala" | "diocese" | "grade_text" | "grade_tick" | "competition" | "competition_en" | "competition_name" | "competition_name_en" | "category" | "category_en" | "image" | "custom_text" | "paragraph";

export interface CertificateField {
  id: string;
  type: CertificateFieldType;
  /** Center anchor, both text and image fields. */
  x_mm: number;
  y_mm: number;
  rotation_deg: number;
  font_size_pt: number;
  color: string;
  /** "justify" is only offered for "paragraph" fields. */
  text_align: "left" | "center" | "right" | "justify";
  /** CSS font-family value actually applied, e.g. "'Dancing Script', cursive". */
  font_family: string;
  /** Google Fonts API family segment to load, e.g. "Dancing+Script:wght@700" — null for system fonts that need no fetch. */
  google_font: string | null;
  /** Only meaningful when type === "grade_tick" — which grade this marker represents. */
  gradeValue?: "A" | "B" | "C";
  /** Only meaningful when type === "image" (e.g. an imported signature). */
  image_url?: string;
  /** Image width, or for "paragraph" the width of the box the sentence wraps within. */
  width_mm?: number;
  height_mm?: number;
  /** "custom_text": the literal text an admin typed, same on every printed certificate (unlike name/shakha/etc., which come from the roster row). "paragraph": a sentence with {placeholders} filled in per row — see PARAGRAPH_TOKENS. */
  text?: string;
  /** Only meaningful when type === "paragraph" — unitless CSS line-height. */
  line_height?: number;
  /** Only meaningful when type === "paragraph" — prints the filled-in {placeholders} in bold. */
  bold_data?: boolean;
}

export interface CertificateTemplate {
  feast_id: string;
  paper_width_mm: number;
  paper_height_mm: number;
  background_image_url: string;
  fields: CertificateField[];
  created_at?: string;
  updated_at?: string;
}

export interface CertificateRosterRow {
  name: string;
  /** Empty string when the participant has no house name set — the field simply doesn't render on that certificate. */
  houseName: string;
  shakhaName: string;
  /** The shakha's meghala — empty when the org has no Meghala tier or the shakha isn't placed in one; the field then doesn't render. */
  meghalaName: string;
  /** The meghala's diocese — empty when the org has no Diocese tier or the meghala isn't placed in one; the field then doesn't render. */
  dioceseName: string;
  competitionName: string;
  /** competitionName prefixed with age category + gender, e.g. "Sub Junior Boys Elocution" — gender omitted when "common". */
  competitionLabel: string;
  /** English competition name — competitions.name_en, falling back to competitionName when unset. */
  competitionNameEn: string;
  /** competitionNameEn prefixed with age category + gender, same convention as competitionLabel. */
  competitionLabelEn: string;
  /** Age category + gender only, e.g. "Poombatta 1 Boys" — same wording as the prefix of competitionLabel. */
  categoryLabel: string;
  /** categoryLabel in English (competition_categories.name_en), e.g. "Poombatta 1 Boys". */
  categoryLabelEn: string;
  place: number | null;
  grade: "A" | "B" | "C" | null;
  /** The item this certificate belongs to — printing marks it printed (feast_competition_prints). */
  feastCompetitionId: string;
}
