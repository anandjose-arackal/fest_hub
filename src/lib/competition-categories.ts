import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import type { CompetitionCategory } from "@/types";

export type CategorySlug = "sub_junior" | "junior" | "senior" | "super_senior" | "elder";

// Cosmetic labels/colors — not DOB logic, safe to keep as static maps.
// This is the one palette both the app and /screen import (Decision #4:
// the source app had a second, disagreeing CAT_COLOR map inside /screen —
// unified here).
export const CATEGORY_LABELS: Record<string, string> = {
  sub_junior: "Sub Junior",
  junior: "Junior",
  senior: "Senior",
  super_senior: "Super Senior",
  elder: "Elder",
  poombatta_1: "Poombatta 1",
  poombatta_2: "Poombatta 2",
};

// Every known age category in display order, for category tabs/sections —
// includes org-specific ones (e.g. Poombatta), not only the standard five.
export const CATEGORY_TABS: { slug: string; label: string }[] = Object.entries(CATEGORY_LABELS).map(([slug, label]) => ({ slug, label }));

export const CATEGORY_COLORS: Record<string, string> = {
  sub_junior: "#34D3EE",
  junior: "#22C55E",
  senior: "#6B46FF",
  super_senior: "#F5A742",
  elder: "#9D99BC",
  poombatta_1: "#F472B6",
  poombatta_2: "#FB923C",
};

// Offline-dev fallback only, mirrors the seed in
// supabase/migrations/001_schema.sql — never used once Supabase is
// configured, since fetchCompetitionCategories() reads the DB then.
const FALLBACK_CATEGORIES: CompetitionCategory[] = [
  { id: "sub_junior", slug: "sub_junior", name: "Sub Junior", min_dob: "2014-01-01", max_dob: null, sort_order: 1, created_at: "" },
  { id: "junior", slug: "junior", name: "Junior", min_dob: "2011-01-01", max_dob: "2013-12-31", sort_order: 2, created_at: "" },
  { id: "senior", slug: "senior", name: "Senior", min_dob: "2007-01-01", max_dob: "2010-12-31", sort_order: 3, created_at: "" },
  { id: "super_senior", slug: "super_senior", name: "Super Senior", min_dob: "1986-01-01", max_dob: "2006-12-31", sort_order: 4, created_at: "" },
  { id: "elder", slug: "elder", name: "Elder", min_dob: null, max_dob: "1985-12-31", sort_order: 5, created_at: "" },
];

let cached: Promise<CompetitionCategory[]> | null = null;

// Decision #3: the DB (competition_categories) is the single source of
// truth for age-category DOB cutoffs — this replaces the source app's
// hardcoded duplicate threshold (which disagreed with the DB seed by 2
// years). Cached module-wide since the categories rarely change.
export function fetchCompetitionCategories(): Promise<CompetitionCategory[]> {
  if (cached) return cached;
  if (!isSupabaseConfigured) {
    cached = Promise.resolve(FALLBACK_CATEGORIES);
    return cached;
  }
  cached = (async () => {
    const { data, error } = await supabase
      .from("competition_categories")
      .select("*")
      .order("sort_order", { ascending: true });
    if (error || !data || data.length === 0) {
      cached = null; // don't keep a failed read — the next call retries the DB
      return FALLBACK_CATEGORIES;
    }
    return data as CompetitionCategory[];
  })();
  return cached;
}

// Shared "boy"/"girl" -> display-word mapping for any competition/gender +
// category-name pair — null for "common"/unset (callers decide their own
// fallback text for that case). Elder-category entrants are adults —
// "Boy(s)"/"Girl(s)" reads wrong for them, so that category (any org's
// rename of it, e.g. "Elders") gets "Men"/"Women" instead, singular or not.
export function genderDisplayWord(
  gender: string | null | undefined,
  categoryName: string | null | undefined,
  plural: boolean = false
): string | null {
  const g = (gender ?? "").toLowerCase();
  const isElder = (categoryName ?? "").toLowerCase().startsWith("elder");
  if (g.startsWith("boy") || g === "male") return isElder ? "Men" : plural ? "Boys" : "Boy";
  if (g.startsWith("girl") || g === "female") return isElder ? "Women" : plural ? "Girls" : "Girl";
  return null;
}

// "Elocution | Sub Junior | Boy" — used by the competition dropdowns on
// /admin/participants and /admin/results. Category/gender are omitted
// (no dangling separator) when the competition doesn't carry one.
export function formatCompetitionOptionLabel(
  name: string,
  gender: string | null | undefined,
  categoryName: string | null | undefined
): string {
  return [name, categoryName, genderDisplayWord(gender, categoryName)].filter(Boolean).join(" | ");
}

export function getCategorySlug(dob: string, categories: CompetitionCategory[]): CategorySlug | "" {
  if (!dob) return "";
  const d = new Date(dob + "T00:00:00");
  if (isNaN(d.getTime())) return "";
  for (const cat of [...categories].sort((a, b) => a.sort_order - b.sort_order)) {
    const min = cat.min_dob ? new Date(cat.min_dob + "T00:00:00") : null;
    const max = cat.max_dob ? new Date(cat.max_dob + "T00:00:00") : null;
    if (min && d < min) continue;
    if (max && d > max) continue;
    return cat.slug as CategorySlug;
  }
  return "";
}

// The categories a feast's competitions use, so getCategorySlug can't pick an
// overlapping category from another feast (sub_junior has no upper bound and
// would swallow every poombatta DOB). All categories when any competition is
// open to every age.
export function feastCategories(
  categories: CompetitionCategory[],
  compCategorySlugs: (string | null | undefined)[]
): CompetitionCategory[] {
  if (compCategorySlugs.length === 0 || compCategorySlugs.some((s) => !s)) return categories;
  const used = categories.filter((c) => compCategorySlugs.includes(c.slug));
  return used.length > 0 ? used : categories;
}

// The DOB window a feast accepts: the span of the categories its competitions
// use. null when any competition is open to every age (no category) or the
// feast uses no categories — then any DOB is allowed.
export function feastDobRange(
  categories: CompetitionCategory[],
  compCategorySlugs: (string | null | undefined)[]
): { min: string | null; max: string | null; slugs: string[] } | null {
  if (compCategorySlugs.length === 0 || compCategorySlugs.some((s) => !s)) return null;
  const slugs = [...new Set(compCategorySlugs as string[])];
  const used = categories.filter((c) => slugs.includes(c.slug));
  if (used.length === 0) return null;
  const mins = used.map((c) => c.min_dob);
  const maxs = used.map((c) => c.max_dob);
  return {
    min: mins.includes(null) ? null : (mins as string[]).sort()[0],
    max: maxs.includes(null) ? null : (maxs as string[]).sort().at(-1)!,
    slugs,
  };
}

// "This Thirubalasakhyam fest is only for those born between 01-01-2016 and
// 31-12-2021." when dob is set and falls outside the range, else null.
export function dobRangeError(
  dob: string,
  catSlug: string,
  range: ReturnType<typeof feastDobRange>,
  feastName?: string | null
): string | null {
  if (!dob || !range || range.slugs.includes(catSlug)) return null;
  const fmt = (d: string) => d.split("-").reverse().join("-");
  const name = (feastName ?? "").trim();
  // "Literature Fest" already says fest; don't add a second one.
  const fest = !name ? "This fest" : /\bfest$/i.test(name) ? `This ${name}` : `This ${name} fest`;
  if (range.min && range.max) return `${fest} is only for those born between ${fmt(range.min)} and ${fmt(range.max)}.`;
  if (range.min) return `${fest} is only for those born on or after ${fmt(range.min)}.`;
  if (range.max) return `${fest} is only for those born on or before ${fmt(range.max)}.`;
  return "This date of birth doesn't fit any category in this fest.";
}
