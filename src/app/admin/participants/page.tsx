"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { UserCheck, UserPlus, Pencil, X, Download, Printer, IdCard, Hash, Lock, Check, Loader2, Trash2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { fetchAll } from "@/lib/fetch-all";
import { countScopeRegistrations, loadScopeTeams, resolveCapScope } from "@/lib/reg-cap-scope";
import { createParticipantAdmin, updateParticipant, deleteParticipant } from "@/actions/feast";
import { ParticipantPhotoField } from "@/components/feast/participant-photo-field";
import { registerTeam, updateTeam, deleteTeam } from "@/actions/team";
import { feastCategories, fetchCompetitionCategories, getCategorySlug, CATEGORY_LABELS, formatCompetitionOptionLabel } from "@/lib/competition-categories";
import { DEFAULT_MAX_PER_SHAKHA, DEFAULT_MAX_TEAM_MEMBERS } from "@/lib/feast-data";
import { openPrintWindow, PRINT_FALLBACK_BUTTON, PRINT_PAGE_CSS, PRINT_PAGINATE_SCRIPT, wrapPrintPages, escHtml } from "@/lib/print-export";
import { loadOrgSettingsCached as getOrgSettings } from "@/hooks/use-feast";
import { useOrgHierarchy, useShakhaLineage } from "@/hooks/use-feast";
import { EMPTY_HIERARCHY_FILTER, filterShakhaIds, HierarchyFilter, HierarchyPicker, type HierarchyFilterValue } from "@/components/admin/hierarchy-picker";
import { PrintLayoutDialog, type PrintLayout } from "@/components/admin/print-layout-dialog";
import type { Competition, CompetitionCategory, Diocese, Feast, FeastCompetition, HierarchyLevel, Meghala, OrgSettings, Participant, Shakha } from "@/types";

type FCRow = FeastCompetition & { competition: Competition & { competition_category?: CompetitionCategory | null }; stage?: { number: number | null; title: string | null } | null };
// `events` = individual registrations + teams the participant is a member of.
type ParticipantRow = Participant & { shakha: Shakha | null; events: number; teamEvents: number };

// Round thumbnail of the participant photo, or initials when there's none.
function PhotoThumb({ url, name, size = 32 }: { url?: string | null; name: string; size?: number }) {
  const initials = name.trim().split(/s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" loading="lazy" className="shrink-0 rounded-full object-cover" style={{ width: size, height: size, border: "2px solid #c4b5fd" }} />
  ) : (
    <span aria-hidden="true" className="flex shrink-0 items-center justify-center rounded-full text-[11px] font-black" style={{ width: size, height: size, background: "#ede9fe", color: "#7C3AED" }}>{initials}</span>
  );
}

// "Which columns print" for the Participants/Teams PDF exports — same pattern
// as /admin/results' ResultColumns, shakha always shown, meghala/diocese
// optional and only offered once the org has opted into that hierarchy tier.
interface ParticipantPdfColumns { meghala: boolean; diocese: boolean }

const PER_PAGE = 30;

function normGender(g: string | null | undefined): "boy" | "girl" | "" {
  const v = (g ?? "").toLowerCase();
  if (v.startsWith("boy") || v === "male") return "boy";
  if (v.startsWith("girl") || v === "female") return "girl";
  return "";
}

function categoryPill(catName: string | undefined, gender: string | null) {
  const g = normGender(gender);
  const label = `${catName ?? "—"}${g ? `-${g === "boy" ? "Boy" : "Girl"}` : ""}`;
  const color = g === "boy" ? "#3B82F6" : g === "girl" ? "#EC4899" : "#6B46FF";
  return { label, color };
}

// Ticket-stub reg-no badge — matches cml-mission-hub's admin/participants table.
// Places used / allowed on one item for the cap scope (registration panel).
// Colour says it at a glance: green = room, amber = last place, violet =
// this person's pick, red = full.
function CapBadge({ taken, cap, on, full, loading, unit }: { taken: number; cap: number; on: boolean; full: boolean; loading?: boolean; unit: string }) {
  if (loading) {
    return (
      <span className="inline-flex h-7 shrink-0 items-center rounded-full bg-neutral-100 px-2.5 text-neutral-500" aria-label="Checking places">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      </span>
    );
  }
  const left = Math.max(0, cap - taken);
  const tone = full
    ? "bg-red-600 text-white shadow-sm shadow-red-600/30"
    : on
      ? "bg-violet-600 text-white shadow-sm shadow-violet-600/30"
      : left <= 1
        ? "bg-amber-100 text-amber-900 ring-1 ring-amber-300"
        : "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-300";
  const note = full ? "Full" : on ? "Selected" : left === 1 ? "1 left" : `${left} left`;
  return (
    <span className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 tabular-nums ${tone}`} aria-label={`${taken} of ${cap} ${unit} taken${full ? ", full" : ""}`}>
      {full && <Lock className="h-3 w-3" aria-hidden="true" />}
      <span className="text-[13px] font-extrabold leading-none">{taken}/{cap}</span>
      <span className="text-[10px] font-bold uppercase leading-none tracking-wide opacity-90">{note}</span>
    </span>
  );
}

function RegNoBadge({ regNo }: { regNo: string | null }) {
  if (!regNo) return <span className="text-sm font-bold" style={{ color: "#6B7280" }}>—</span>;
  return (
    <span
      className="relative inline-flex items-center px-2.5 py-1 text-[12px] tracking-wide"
      style={{
        background: "#FCD34D",
        color: "#451A03",
        fontFamily: "var(--font-anek), sans-serif",
        fontWeight: 800,
        WebkitTextStroke: "0.3px #451A03",
        borderRadius: "5px",
        border: "1px dashed rgba(120,53,15,0.4)",
        boxShadow: "0 1px 3px rgba(120,53,15,0.25)",
      }}
    >
      <span className="absolute -left-[5px] top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full" style={{ background: "#fff", boxShadow: "0 0 0 1px rgba(120,53,15,0.2)" }} aria-hidden="true" />
      {regNo}
      <span className="absolute -right-[5px] top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full" style={{ background: "#fff", boxShadow: "0 0 0 1px rgba(120,53,15,0.2)" }} aria-hidden="true" />
    </span>
  );
}

// One row of the team member picker: tick, name, then house · reg no and a
// category-gender pill so same-name people in a Shakha can be told apart.
function MemberRow({ m, checked, disabled, categoryName, onToggle }: { m: Participant; checked: boolean; disabled?: boolean; categoryName?: string; onToggle: () => void }) {
  const pill = categoryPill(categoryName, m.gender);
  return (
    <label
      className={`flex items-center gap-2.5 rounded-md px-2 py-1.5 ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-neutral-50"} ${checked ? "bg-white" : ""}`}
    >
      <input type="checkbox" className="h-4 w-4 shrink-0 accent-[#7C3AED]" checked={checked} disabled={disabled} onChange={onToggle} />
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-sm ${checked ? "font-semibold text-neutral-900" : "text-neutral-800"}`}>{m.name}</span>
        <span className="block truncate text-[11px] text-neutral-500">
          {[m.house_name, m.registration_number].filter(Boolean).join(" · ") || "—"}
        </span>
      </span>
      {(categoryName || normGender(m.gender)) && (
        <span className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold" style={{ color: pill.color, background: `${pill.color}14` }}>
          {pill.label}
        </span>
      )}
    </label>
  );
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const CARDS_PER_PAGE = 8;
const PIN_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#6B46FF" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>`;
const COMP_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="#6B46FF" style="flex-shrink:0"><path d="M12 2l2.9 6.9L22 9.3l-5.5 4.8L18 22l-6-3.6L6 22l1.5-7.9L2 9.3l7.1-.4L12 2z"/></svg>`;

// Cuttable A4 registration cards, 8 per page (2x4 grid) — the same
// landscape layout (name/regno side by side, icon-accented meta rows)
// scaled down to fit a half-width cell. Each card carries its own Shakha
// (+ Meghala/Diocese, if that level is enabled) name rather than relying
// on a page-level group header — once cards are cut apart for handout, a
// shared header would be lost, so every card has to be self-contained.
// Cards are still sorted Diocese > Meghala > Shakha > reg number so
// same-group cards land contiguously on the sheet, satisfying "group by"
// without needing fragile cross-page grid/section-header logic.
//
// The "regno" variant is the same 8-up cut sheet with only the reg number,
// printed large, and the participant's name in faint 6pt along the bottom
// edge — enough to hand the right card to the right person, without it
// reading as part of the card.
type CardVariant = "full" | "regno";

function buildRegistrationCardsHtml(
  rows: ParticipantRow[],
  org: OrgSettings | null,
  hierarchy: { shakhas: Shakha[]; meghalas: Meghala[]; dioceses: Diocese[]; hierarchyLevel: HierarchyLevel },
  participantRegs: Record<string, string[]>,
  individualFeastComps: FCRow[],
  categories: CompetitionCategory[],
  variant: CardVariant = "full"
): string {
  // "Item · Stage 2" so the participant knows where to go.
  const stageLabel = (c: FCRow) => {
    const st = Array.isArray(c.stage) ? c.stage[0] : c.stage;
    return st?.number != null ? `Stage ${st.number}` : st?.title ?? "";
  };
  const compNameById = new Map(individualFeastComps.map((c) => { const st = stageLabel(c); return [c.id, esc(c.competition.name) + (st ? ` · <span class="stg">${esc(st)}</span>` : "")]; }));
  const shakhaById = new Map(hierarchy.shakhas.map((s) => [s.id, s]));
  const meghalaById = new Map(hierarchy.meghalas.map((m) => [m.id, m]));
  const dioceseNameById = new Map(hierarchy.dioceses.map((d) => [d.id, d.name]));

  // At the diocese (3-level) hierarchy, the full breadcrumb can run too long
  // for the card's narrow location line, so it prints as two lines — Diocese
  // name alone, then "Meghala | Shakha" — rather than one long pipe-joined
  // string. Shakha/Meghala-level orgs stay a single line, as before.
  function groupInfo(shakhaId: string | null): { sortKey: [string, string, string]; line1: string; line2: string | null } {
    const shakha = shakhaId ? shakhaById.get(shakhaId) : undefined;
    const shakhaName = shakha?.name ?? "—";
    const meghala = shakha?.meghala_id ? meghalaById.get(shakha.meghala_id) : undefined;
    const dioceseName = meghala?.diocese_id ? dioceseNameById.get(meghala.diocese_id) : undefined;

    if (hierarchy.hierarchyLevel === "diocese") {
      const line1 = dioceseName ?? shakhaName;
      const line2 = dioceseName ? [meghala?.name, shakhaName].filter(Boolean).join(" | ") : null;
      return { sortKey: [dioceseName ?? "", meghala?.name ?? "", shakhaName], line1, line2 };
    }
    if (hierarchy.hierarchyLevel === "meghala") {
      const line1 = [meghala?.name, shakhaName].filter(Boolean).join(" | ");
      return { sortKey: ["", meghala?.name ?? "", shakhaName], line1, line2: null };
    }
    return { sortKey: ["", "", shakhaName], line1: shakhaName, line2: null };
  }

  // "Senior Boy" / "Sub Junior Girl" — the age category alone doesn't say
  // which competitions a participant is eligible for without the gender
  // half too, so both are shown together, not gender alone.
  function categoryGenderLabel(p: ParticipantRow): string {
    const catName = categories.find((c) => c.id === p.competition_category_id)?.name;
    const gender = normGender(p.gender);
    const genderLabel = gender === "boy" ? "Boy" : gender === "girl" ? "Girl" : "";
    return [catName, genderLabel].filter(Boolean).join(" ") || "—";
  }

  // Team-only participants get no card: they compete under their team.
  const sorted = rows.filter((p) => !(p.teamEvents > 0 && p.events === p.teamEvents)).sort((a, b) => {
    const ka = groupInfo(a.shakha_id).sortKey;
    const kb = groupInfo(b.shakha_id).sortKey;
    for (let i = 0; i < 3; i++) {
      const c = ka[i].localeCompare(kb[i]);
      if (c !== 0) return c;
    }
    return (a.registration_number ?? "").localeCompare(b.registration_number ?? "");
  });

  const orgName = org?.org_name_en ?? "";
  const areaName = org?.area_name_en ?? "";

  const cardHtml = (p: ParticipantRow) => {
    const regIds = participantRegs[p.id] ?? [];
    const compNames = regIds.map((id) => compNameById.get(id)).filter((n): n is string => !!n).slice(0, 2);
    const { line1, line2 } = groupInfo(p.shakha_id);
    const compsHtml =
      compNames.length > 0
        ? compNames.map((c) => `<span class="comp">${COMP_SVG}${c}</span>`).join("")
        : `<span class="comp muted">No individual events</span>`;
    return `<div class="card">
      <div class="hdr">
        ${orgName ? `<div class="org">${esc(orgName)}</div>` : ""}
        ${areaName ? `<div class="area">${esc(areaName)}</div>` : ""}
      </div>
      <div class="row-main">
        <div class="name-block">
          <div class="name">${esc(p.name)}</div>
          ${p.house_name ? `<div class="house">${esc(p.house_name)}</div>` : ""}
        </div>
        <div class="vdiv"></div>
        <div class="regno">${esc(p.registration_number ?? "—")}</div>
      </div>
      <div class="row-meta">
        <span>${esc(categoryGenderLabel(p))}</span>
        <span class="hdiv"></span>
        <span class="shakha">${PIN_SVG}<span class="shakha-text"><span>${esc(line1)}</span>${line2 ? `<span class="shakha-sub">${esc(line2)}</span>` : ""}</span></span>
      </div>
      <div class="row-comps">${compsHtml}</div>
    </div>`;
  };

  // Rough starting size from Arial Bold advance widths (em) so the number
  // already fills the card; FIT_REGNO_SCRIPT then measures the real
  // rendered text and refits it, since the font varies by device.
  const boldWidthEm = (ch: string) => (/[0-9]/.test(ch) ? 0.556 : /[-./ ]/.test(ch) ? 0.3 : /[A-Z]/.test(ch) ? 0.7 : 0.58);
  const regnoCardHtml = (p: ParticipantRow) => {
    const regNo = p.registration_number ?? "—";
    const widthEm = [...regNo].reduce((sum, ch) => sum + boldWidthEm(ch), 0) || 1;
    return `<div class="card rn">
      <div class="rn-num" style="font-size:${regnoFontSize(widthEm)}">${esc(regNo)}</div>
      <div class="rn-name">${esc(p.name)}</div>
    </div>`;
  };

  const pages: ParticipantRow[][] = [];
  for (let i = 0; i < sorted.length; i += CARDS_PER_PAGE) pages.push(sorted.slice(i, i + CARDS_PER_PAGE));

  const renderCard = variant === "regno" ? regnoCardHtml : cardHtml;
  const pagesHtml = pages
    .map((pageRows, i) => `<div class="page${i > 0 ? " brk" : ""}"><div class="grid${variant === "regno" ? " rn-grid" : ""}">${pageRows.map(renderCard).join("")}</div></div>`)
    .join("");

  return `<!doctype html><html><head><meta charset="utf-8"><title>${variant === "regno" ? "Registration Number Cards" : "Registration Cards"}</title><style>
    @page { size: A4 portrait; margin: 10mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; font-family: Arial, sans-serif; }
    body { margin: 0; }
    .page.brk { page-break-before: always; break-before: page; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); grid-auto-rows: 65mm; gap: 4mm; padding: 0 5px; }
    /* Reg-number sheets: 4 rows fill the printed page (100vh is the page area when printing), so 8 cards cover the sheet whatever paper size or scale the print dialog picks; fixed 65mm rows shrank with a "fit" scale and left the bottom third blank. 12mm = the 3 row gaps, 2mm = rounding slack so a full page never spills a row onto the next. */
    @media print { .grid.rn-grid { grid-auto-rows: calc((100vh - 12mm - 2mm) / 4); } }
    .card { border: 1.5px solid #6B46FF; border-radius: 10px; padding: 10px; break-inside: avoid; page-break-inside: avoid; display: flex; flex-direction: column; overflow: hidden; }
    .hdr { padding-bottom: 4px; margin-bottom: 7px; border-bottom: 1px solid #E5E7EB; }
    .org { font-size: 12px; font-weight: 800; color: #6B46FF; line-height: 1.2; }
    .area { font-size: 10px; font-weight: 600; color: #6B7280; margin-top: 1px; }
    .row-main { display: flex; align-items: center; gap: 6px; }
    .name-block { flex: 1; min-width: 0; }
    .name { font-size: 18.5px; font-weight: 800; color: #1E1B4B; line-height: 1.2; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .house { font-size: 14px; font-weight: 800; color: #6B46FF; margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .vdiv { width: 1px; align-self: stretch; background: #E5E7EB; }
    .regno { font-weight: 800; font-size: 28px; color: #4C1D95; background: #FDE68A; letter-spacing: 0.01em; padding: 5px 9px; border-radius: 8px; white-space: nowrap; flex-shrink: 0; }
    .row-meta { display: flex; align-items: center; gap: 8px; margin-top: 10px; font-size: 16px; font-weight: 800; color: #1E1B4B; flex-wrap: wrap; }
    .shakha { display: flex; align-items: flex-start; gap: 4px; font-size: 12px; }
    .shakha-text { display: flex; flex-direction: column; gap: 1px; }
    .shakha-sub { font-size: 10.5px; font-weight: 700; color: #6B7280; }
    .row-comps { display: flex; flex: 1; flex-direction: column; align-items: flex-start; justify-content: center; gap: 7px; margin-top: 10px; padding-top: 7px; border-top: 1px solid #E5E7EB; }
    .comp { display: flex; align-items: center; gap: 5px; font-size: 13.5px; font-weight: 700; color: #1E1B4B; }
    .comp.muted { color: #9CA3AF; font-weight: 500; font-style: italic; }
    .stg { font-size: 16px; font-weight: 900; color: #4C1D95; white-space: nowrap; }
    .hdiv { width: 1px; height: 12px; background: #D1D5DB; flex-shrink: 0; }
    .card.rn { position: relative; align-items: center; justify-content: center; padding: 2mm; container-type: size; }
    .rn-num { font-weight: 700; color: #1E1B4B; line-height: 1; white-space: nowrap; letter-spacing: -0.01em; }
    .rn-name { position: absolute; left: 4mm; right: 4mm; bottom: 1.8mm; text-align: center; font-size: 6pt; font-weight: 400; color: #C9C9D2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    </style></head><body>${PRINT_FALLBACK_BUTTON}${pagesHtml}${variant === "regno" ? FIT_REGNO_SCRIPT : ""}</body></html>`;
}

// Share of the card's inner box a reg number may fill: 96% of its width (a
// 5-char "F1235" spans the card edge to edge, just inside the border) and
// at most 72% of its height, leaving room top and bottom for the 6pt name
// strip.
const REGNO_FILL_W_PCT = 96;
const REGNO_FILL_H_PCT = 72;

// Sized in container units (the card is a size container), not mm or px:
// they resolve against the card as laid out on the printed page, so the
// number fills it whatever the print dialog does — a Letter printer or a
// "Fit to page" scale shrinks the mm sizes but the cards still stretch to
// the page width, which left a fixed-mm number with wide empty margins.
function regnoFontSize(widthEm: number): string {
  return `min(${(REGNO_FILL_W_PCT / widthEm).toFixed(3)}cqw, ${REGNO_FILL_H_PCT}cqh)`;
}

// Runs in the print window before its print() fires: measures each reg
// number's real width in em (font-dependent, layout-independent) and refits
// it with regnoFontSize's container units.
const FIT_REGNO_SCRIPT = `<script>
document.querySelectorAll(".rn-num").forEach(function (el) {
  var size = parseFloat(getComputedStyle(el).fontSize) || 1;
  var widthEm = (el.scrollWidth || 1) / size;
  el.style.fontSize = "min(" + (${REGNO_FILL_W_PCT} / widthEm).toFixed(3) + "cqw, ${REGNO_FILL_H_PCT}cqh)";
});
</script>`;

export default function ParticipantsPage() {
  const [org, setOrg] = useState<OrgSettings | null>(null);
  const [feasts, setFeasts] = useState<Feast[]>([]);
  const [feastId, setFeastId] = useState("");
  const selectedFeast = feasts.find((feast) => feast.id === feastId);
  const hierarchy = useOrgHierarchy();
  const { lineage, lineageCols, lineageLine } = useShakhaLineage();
  const [categories, setCategories] = useState<CompetitionCategory[]>([]);
  const [feastComps, setFeastComps] = useState<FCRow[]>([]);
  const [participants, setParticipants] = useState<ParticipantRow[]>([]);
  const [participantRegs, setParticipantRegs] = useState<Record<string, string[]>>({}); // participantId -> feastCompetitionIds

  const [hierFilter, setHierFilter] = useState<HierarchyFilterValue>(EMPTY_HIERARCHY_FILTER);
  const [compFilter, setCompFilter] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [printLayoutTarget, setPrintLayoutTarget] = useState<"individual" | "team" | null>(null);
  const [cardsDialogOpen, setCardsDialogOpen] = useState(false);
  const [stages, setStages] = useState<{ id: string; number: number; title: string; venue: string | null }[]>([]);
  const [pdfColumnOverrides, setPdfColumnOverrides] = useState<Partial<ParticipantPdfColumns>>({});

  const [panelOpen, setPanelOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState({ shakhaId: "", name: "", houseName: "", dob: "", membershipNumber: "", gender: "", phone: "" });
  const [selectedComps, setSelectedComps] = useState<string[]>([]);
  const [panelPhoto, setPanelPhoto] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  // Team events picked in this panel; on edit, the ones they were already
  // on (null until loaded, so an early save leaves their teams alone).
  const [selectedTeams, setSelectedTeams] = useState<string[]>([]);
  const [panelOnTeams, setPanelOnTeams] = useState<string[] | null>([]);
  const [panelTeamCounts, setPanelTeamCounts] = useState<Record<string, number>>({});
  const [panelTeamScope, setPanelTeamScope] = useState("");
  // Registrations already in each individual item for the picked shakha's
  // cap scope (shakha / meghala / diocese per org_settings), excluding the
  // participant being edited; `for` is the shakha the counts belong to.
  const [panelRegCounts, setPanelRegCounts] = useState<{ for: string; counts: Record<string, number> }>({ for: "", counts: {} });
  const [panelError, setPanelError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // Team events
  const [teamCompFilter, setTeamCompFilter] = useState("");
  const [teams, setTeams] = useState<
    { id: string; teamName: string; shakhaId: string; shakhaName: string; feastCompetitionId: string; compName: string; members: string[] }[]
  >([]);
  const [teamPanelOpen, setTeamPanelOpen] = useState(false);
  const [editTeamId, setEditTeamId] = useState<string | null>(null);
  const [teamForm, setTeamForm] = useState({ name: "", shakhaId: "", feastCompetitionId: "", memberIds: [] as string[] });
  const [teamError, setTeamError] = useState<string | null>(null);
  const [teamConfirmingDelete, setTeamConfirmingDelete] = useState(false);

  useEffect(() => {
    getOrgSettings().then(setOrg);
    fetchCompetitionCategories().then(setCategories);
    supabase.from("feasts").select("*").order("start_date").then(({ data }) => {
      setFeasts(data ?? []);
      if (data && data.length > 0) setFeastId(data[0].id);
    });
  }, []);

  const load = useCallback(async () => {
    if (!feastId) return;
    setLoading(true);
    // Registrations come embedded per participant — scoped to this fest (the
    // old standalone read pulled every fest's registrations) — and both the
    // roster and the team list are paged past PostgREST's 1000-row cap.
    const [{ data: fcs }, { data: parts }, { data: teamRows }] = await Promise.all([
      supabase.from("feast_competitions").select("*, competition:competitions(*, competition_category:competition_categories(*)), stage:stages(number, title)").eq("feast_id", feastId).order("display_order"),
      fetchAll((from, to) =>
        supabase
          .from("participants")
          .select("*, shakha:shakhas(*), participant_registrations(feast_competition_id)")
          .eq("feast_id", feastId)
          .order("created_at")
          .order("id")
          .range(from, to)
      ),
      fetchAll((from, to) =>
        supabase
          .from("team_registrations")
          .select("id, team_name, shakha:shakhas(id,name), feast_competition:feast_competitions(id, competition:competitions(name)), team_registration_members(participant_id, participant:participants(name))")
          .eq("feast_id", feastId)
          .order("id")
          .range(from, to)
      ),
    ]);
    const fcRows = (fcs ?? []) as unknown as FCRow[];
    setFeastComps(fcRows);
    supabase.from("stages").select("id, number, title, venue").eq("feast_id", feastId).order("number").then(({ data }) => setStages(data ?? []));

    const regByParticipant: Record<string, string[]> = {};
    for (const p of parts) {
      regByParticipant[p.id] = ((p.participant_registrations ?? []) as { feast_competition_id: string }[]).map((r) => r.feast_competition_id);
    }
    setParticipantRegs(regByParticipant);

    const teamCountByParticipant: Record<string, number> = {};
    for (const t of teamRows) {
      for (const m of t.team_registration_members ?? []) {
        teamCountByParticipant[m.participant_id] = (teamCountByParticipant[m.participant_id] ?? 0) + 1;
      }
    }

    setParticipants(
      parts.map((p) => {
        const teamEvents = teamCountByParticipant[p.id] ?? 0;
        return { ...p, events: (regByParticipant[p.id]?.length ?? 0) + teamEvents, teamEvents };
      })
    );

    setTeams(
      teamRows.map((t) => {
        const shakha = Array.isArray(t.shakha) ? t.shakha[0] : t.shakha;
        const fc = Array.isArray(t.feast_competition) ? t.feast_competition[0] : t.feast_competition;
        const comp = Array.isArray(fc?.competition) ? fc?.competition[0] : fc?.competition;
        const members = (t.team_registration_members ?? []).map((m) => {
          const p = Array.isArray(m.participant) ? m.participant[0] : m.participant;
          return p?.name ?? "";
        });
        return {
          id: t.id,
          teamName: t.team_name,
          shakhaId: shakha?.id ?? "",
          shakhaName: shakha?.name ?? "—",
          feastCompetitionId: fc?.id ?? "",
          compName: comp?.name ?? "—",
          members,
        };
      })
    );

    setLoading(false);
  }, [feastId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [feastId, hierFilter, compFilter, search]);

  const individualFeastComps = feastComps.filter((c) => c.competition.type !== "group");
  const teamFeastComps = feastComps.filter((c) => c.competition.type === "group");

  const shakhaFilterIds = useMemo(() => filterShakhaIds(hierFilter, hierarchy), [hierFilter, hierarchy]);

  const filtered = useMemo(() => {
    let rows = participants;
    if (shakhaFilterIds) rows = rows.filter((p) => !!p.shakha_id && shakhaFilterIds.has(p.shakha_id));
    if (compFilter) rows = rows.filter((p) => participantRegs[p.id]?.includes(compFilter));
    const q = search.trim().toLowerCase();
    if (q) {
      rows = rows.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.registration_number ?? "").toLowerCase().includes(q) ||
          (p.shakha?.name ?? "").toLowerCase().includes(q)
      );
    }
    return rows;
  }, [participants, shakhaFilterIds, compFilter, search, participantRegs]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PER_PAGE));
  const pageRows = filtered.slice((page - 1) * PER_PAGE, page * PER_PAGE);

  const filteredTeams = useMemo(() => {
    let rows = teams;
    if (teamCompFilter) rows = rows.filter((t) => t.feastCompetitionId === teamCompFilter);
    if (shakhaFilterIds) rows = rows.filter((t) => !!t.shakhaId && shakhaFilterIds.has(t.shakhaId));
    const q = search.trim().toLowerCase();
    if (q) rows = rows.filter((t) => t.teamName.toLowerCase().includes(q) || t.members.some((m) => m.toLowerCase().includes(q)));
    return rows;
  }, [teams, teamCompFilter, shakhaFilterIds, search]);

  // ── Individual panel ────────────────────────────────────────────────────
  function openCreate() {
    setEditId(null);
    setForm({ shakhaId: "", name: "", houseName: "", dob: "", membershipNumber: "", gender: "", phone: "" });
    setSelectedComps([]);
    setPanelPhoto(null);
    setSelectedTeams([]);
    setPanelOnTeams([]);
    setPanelError(null);
    setConfirmingDelete(false);
    setPanelOpen(true);
  }

  function openEdit(p: ParticipantRow) {
    setEditId(p.id);
    setForm({
      shakhaId: p.shakha_id ?? "",
      name: p.name,
      houseName: p.house_name ?? "",
      dob: p.date_of_birth ?? "",
      membershipNumber: p.membership_number ?? "",
      gender: p.gender ?? "",
      phone: p.phone ?? "",
    });
    setSelectedComps(participantRegs[p.id] ?? []);
    setPanelPhoto(p.photo_url ?? null);
    setSelectedTeams([]);
    setPanelOnTeams(null);
    supabase
      .from("team_registration_members")
      .select("feast_competition_id")
      .eq("participant_id", p.id)
      .then(({ data }) => {
        const ids = (data ?? []).map((m) => m.feast_competition_id);
        setSelectedTeams(ids);
        setPanelOnTeams(ids);
      });
    setPanelError(null);
    setConfirmingDelete(false);
    setPanelOpen(true);
  }

  // Only this fest's categories: another fest's can overlap by DOB.
  const catSlug = getCategorySlug(form.dob, feastCategories(categories, feastComps.map((c) => c.competition.competition_category?.slug)));
  const fitsForm = (c: FCRow) => {
    const compCatSlug = c.competition.competition_category?.slug;
    const compGender = normGender(c.competition.gender);
    const genderOk = !compGender || compGender === normGender(form.gender);
    const catOk = !compCatSlug || compCatSlug === catSlug;
    return genderOk && catOk;
  };
  const eligibleComps = individualFeastComps.filter(fitsForm);
  const eligibleTeamComps = teamFeastComps.filter(fitsForm);
  const teamMax = (c: FCRow) => c.competition.max_team_size ?? DEFAULT_MAX_TEAM_MEMBERS;

  // Members already on the picked shakha's scope team for each team event
  // (one team per shakha/meghala/diocese — see lib/scope-teams), leaving
  // out the participant being edited.
  const teamCompKey = teamFeastComps.map((c) => c.id).join(",");
  const onTeamsKey = panelOnTeams?.join(",") ?? null;
  useEffect(() => {
    if (!panelOpen || !form.shakhaId || !teamCompKey || onTeamsKey === null) return;
    let cancelled = false;
    (async () => {
      const scope = await resolveCapScope(supabase, form.shakhaId);
      const teams = await loadScopeTeams(supabase, teamCompKey.split(","), scope.shakhaIds);
      if (cancelled) return;
      const mine = new Set(onTeamsKey ? onTeamsKey.split(",") : []);
      setPanelTeamCounts(Object.fromEntries(Object.entries(teams).map(([id, t]) => [id, Math.max(0, t.members - (mine.has(id) ? 1 : 0))])));
      setPanelTeamScope(scope.name);
    })();
    return () => { cancelled = true; };
  }, [panelOpen, form.shakhaId, teamCompKey, onTeamsKey]);

  // Individual items: max_per_shakha is enforced across the whole cap scope
  // (lib/reg-cap-scope), so an item the scope has filled can't be picked.
  // The server re-checks on save (createParticipantAdmin/updateParticipant).
  const regCap = (c: FCRow) => c.competition.max_per_shakha ?? DEFAULT_MAX_PER_SHAKHA;
  const indivCapKey = individualFeastComps.map((c) => `${c.id}:${regCap(c)}`).join(",");
  useEffect(() => {
    if (!panelOpen || !form.shakhaId || !indivCapKey) return;
    let cancelled = false;
    const shakhaId = form.shakhaId;
    (async () => {
      const caps = new Map(indivCapKey.split(",").map((p) => { const [id, cap] = p.split(":"); return [id, Number(cap)] as const; }));
      const scope = await resolveCapScope(supabase, shakhaId);
      const counts = await countScopeRegistrations(supabase, [...caps.keys()], scope.shakhaIds, editId ?? undefined);
      if (cancelled) return;
      setPanelRegCounts({ for: shakhaId, counts });
      setPanelTeamScope(scope.name);
      // Picks the newly chosen shakha's scope has already filled drop out.
      setSelectedComps((prev) => prev.filter((id) => (counts[id] ?? 0) < (caps.get(id) ?? DEFAULT_MAX_PER_SHAKHA)));
    })();
    return () => { cancelled = true; };
  }, [panelOpen, form.shakhaId, indivCapKey, editId]);
  const regCountsReady = !!form.shakhaId && panelRegCounts.for === form.shakhaId;
  const regTaken = (c: FCRow) => (regCountsReady ? panelRegCounts.counts[c.id] ?? 0 : 0);
  const regFull = (c: FCRow) => regCountsReady && !selectedComps.includes(c.id) && regTaken(c) >= regCap(c);

  function toggleComp(c: FCRow) {
    setSelectedComps((prev) => {
      if (prev.includes(c.id)) return prev.filter((x) => x !== c.id);
      if (prev.length >= 2 || regFull(c)) return prev;
      return [...prev, c.id];
    });
  }

  function toggleTeamComp(c: FCRow) {
    setSelectedTeams((prev) => {
      if (prev.includes(c.id)) return prev.filter((x) => x !== c.id);
      if ((panelTeamCounts[c.id] ?? 0) >= teamMax(c)) return prev;
      return [...prev, c.id];
    });
  }

  function handleDobOrGenderChange(patch: Partial<typeof form>) {
    setForm((f) => ({ ...f, ...patch }));
    setSelectedComps([]);
    // Team picks stay (they're mostly open to everyone); any that stop
    // fitting are dropped at save.
  }

  async function handleSaveParticipant() {
    if (!form.name.trim() || !form.membershipNumber.trim() || (selectedFeast?.requires_dob !== false && !form.dob) || !form.gender || !form.shakhaId) {
      setPanelError("Fill in the required participant fields.");
      return;
    }
    if (saving) return;
    setSaving(true);
    setPanelError(null);
    const teamIds = selectedTeams.filter((id) => eligibleTeamComps.some((c) => c.id === id));
    const result = editId
      ? await updateParticipant({
          participantId: editId,
          name: form.name,
          houseName: form.houseName,
          dob: form.dob,
          membershipNumber: form.membershipNumber,
          gender: form.gender,
          phone: form.phone,
          feastCompetitionIds: selectedComps,
          // Until their current teams have loaded, leave them as they are.
          teamCompetitionIds: panelOnTeams === null ? undefined : teamIds,
          photoUrl: panelPhoto,
        })
      : await createParticipantAdmin({
          feastId,
          shakhaId: form.shakhaId,
          name: form.name,
          houseName: form.houseName,
          dob: form.dob,
          membershipNumber: form.membershipNumber,
          gender: form.gender,
          phone: form.phone,
          feastCompetitionIds: selectedComps,
          teamCompetitionIds: teamIds,
          photoUrl: selectedComps.length > 0 ? panelPhoto : null,
        });
    setSaving(false);
    if (result.error) {
      setPanelError(result.error);
      return;
    }
    setPanelOpen(false);
    load();
  }

  async function handleDeleteParticipant() {
    if (!editId) return;
    const result = await deleteParticipant(editId);
    if (result.error) {
      setPanelError(result.error);
      return;
    }
    setPanelOpen(false);
    load();
  }

  // ── Team panel ───────────────────────────────────────────────────────────
  function openCreateTeam() {
    setEditTeamId(null);
    setTeamForm({ name: "", shakhaId: "", feastCompetitionId: "", memberIds: [] });
    setTeamError(null);
    setTeamConfirmingDelete(false);
    setQuickAddOpen(false);
    setMemberSearch("");
    setTeamPanelOpen(true);
  }

  function openEditTeam(t: (typeof teams)[number]) {
    setEditTeamId(t.id);
    setTeamForm({ name: t.teamName, shakhaId: t.shakhaId, feastCompetitionId: t.feastCompetitionId, memberIds: [] });
    setTeamError(null);
    setTeamConfirmingDelete(false);
    setQuickAddOpen(false);
    setMemberSearch("");
    // resolve member participant ids
    supabase
      .from("team_registration_members")
      .select("participant_id")
      .eq("team_registration_id", t.id)
      .then(({ data }) => setTeamForm((f) => ({ ...f, memberIds: (data ?? []).map((m) => m.participant_id) })));
    setTeamPanelOpen(true);
  }

  const [eligibleMembers, setEligibleMembers] = useState<Participant[]>([]);
  const loadEligibleMembers = useCallback(async () => {
    if (!teamForm.shakhaId) return;
    const { data } = await supabase.from("participants").select("*").eq("feast_id", feastId).eq("shakha_id", teamForm.shakhaId);
    setEligibleMembers(data ?? []);
  }, [teamForm.shakhaId, feastId]);
  useEffect(() => {
    if (!teamPanelOpen || !teamForm.shakhaId) return;
    loadEligibleMembers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamPanelOpen, teamForm.shakhaId, feastId]);

  // Quick-add — for when the person being added to a team hasn't been
  // registered as a participant yet. Creates a bare participant (shakha
  // inherited from the team form, no gender/individual-competition entry —
  // this is purely to unblock team member selection) and slots them
  // straight into the eligible list + the team roster.
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddForm, setQuickAddForm] = useState({ name: "", houseName: "", dob: "", membershipNumber: "" });
  const [quickAddError, setQuickAddError] = useState<string | null>(null);
  const [quickAddSaving, setQuickAddSaving] = useState(false);

  function openQuickAdd() {
    setQuickAddForm({ name: "", houseName: "", dob: "", membershipNumber: "" });
    setQuickAddError(null);
    setQuickAddOpen(true);
  }

  async function handleQuickAddParticipant() {
    if (!teamForm.shakhaId) return;
    if (!quickAddForm.name.trim() || !quickAddForm.dob || !quickAddForm.membershipNumber.trim()) {
      setQuickAddError("Name, DOB and membership number are required.");
      return;
    }
    setQuickAddSaving(true);
    setQuickAddError(null);
    const result = await createParticipantAdmin({
      feastId,
      shakhaId: teamForm.shakhaId,
      name: quickAddForm.name,
      houseName: quickAddForm.houseName,
      dob: quickAddForm.dob,
      membershipNumber: quickAddForm.membershipNumber,
      gender: "",
      feastCompetitionIds: [],
    });
    setQuickAddSaving(false);
    if (result.error || !result.participantId) {
      setQuickAddError(result.error ?? "Failed to add participant.");
      return;
    }
    await loadEligibleMembers();
    toggleMember(result.participantId);
    setQuickAddOpen(false);
  }

  const teamComp = feastComps.find((c) => c.id === teamForm.feastCompetitionId);
  const maxTeamSize = teamComp?.competition.max_team_size ?? DEFAULT_MAX_TEAM_MEMBERS;

  // Member picker: selected people pinned on top (in pick order), then a
  // divider, then everyone else A–Z, narrowed by the member search.
  const [memberSearch, setMemberSearch] = useState("");
  const selectedMembers = teamForm.memberIds
    .map((id) => eligibleMembers.find((m) => m.id === id))
    .filter((m): m is Participant => !!m);
  const memberQuery = memberSearch.trim().toLowerCase();
  const unselectedMembers = eligibleMembers
    .filter((m) => !teamForm.memberIds.includes(m.id))
    .filter((m) => !memberQuery || [m.name, m.house_name, m.registration_number].some((v) => v?.toLowerCase().includes(memberQuery)))
    .sort((a, b) => a.name.localeCompare(b.name));
  const teamFull = teamForm.memberIds.length >= maxTeamSize;

  function toggleMember(id: string) {
    setTeamForm((f) => {
      if (f.memberIds.includes(id)) return { ...f, memberIds: f.memberIds.filter((x) => x !== id) };
      if (f.memberIds.length >= maxTeamSize) return f;
      return { ...f, memberIds: [...f.memberIds, id] };
    });
  }

  async function handleSaveTeam() {
    if (!editTeamId && (!teamForm.shakhaId || !teamForm.feastCompetitionId || !teamForm.name.trim())) {
      setTeamError("Shakha, competition and team name are required.");
      return;
    }
    setSaving(true);
    setTeamError(null);
    const result = editTeamId
      ? await updateTeam({ teamId: editTeamId, teamName: teamForm.name, participantIds: teamForm.memberIds })
      : await registerTeam({
          feastId,
          feastCompetitionId: teamForm.feastCompetitionId,
          shakhaId: teamForm.shakhaId,
          teamName: teamForm.name,
          participantIds: teamForm.memberIds,
        });
    setSaving(false);
    if (result.error) {
      setTeamError(result.error);
      return;
    }
    setTeamPanelOpen(false);
    load();
  }

  async function handleDeleteTeam() {
    if (!editTeamId) return;
    await deleteTeam(editTeamId);
    setTeamPanelOpen(false);
    load();
  }

  // ── Exports ──────────────────────────────────────────────────────────────
  function exportCSV() {
    const header = ["Reg No", "Name", "House Name", "Shakha", ...lineageCols.map((c) => c.label), "Gender", "Category", "Events", "Team Events", "Phone", "Registered"];
    const rows = filtered.map((p) => {
      const cat = categories.find((c) => c.id === p.competition_category_id);
      const l = lineage(p.shakha_id);
      return [
        p.registration_number ?? "",
        p.name,
        p.house_name ?? "",
        p.shakha?.name ?? "",
        ...lineageCols.map((c) => l[c.key]),
        p.gender ?? "",
        cat?.name ?? "",
        String(p.events),
        String(p.teamEvents),
        p.phone ?? "",
        new Date(p.created_at).toLocaleDateString("en-IN"),
      ];
    });
    const csv = [header, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "participants.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  // Shared by exportPDF (individual competitions) and exportTeamPDF (team
  // events) — same sheet/header/table look for both, just different rows.
  function buildEventPdfHtml(sections: string[], layout: PrintLayout): string {
    return `<!DOCTYPE html><html><head><meta charset="utf-8">
      <link rel="preconnect" href="https://fonts.googleapis.com">
      <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
      <link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700;800&display=swap" rel="stylesheet">
      <style>
      @page { size: A4 portrait; }
      * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      body { font-family: 'Poppins', Arial, sans-serif; margin: 0; color: #1e1b4b; }
      ${layout === "per-page" ? ".sheet:not(:last-child) { page-break-before: always; }" : ".sheet:not(:last-child) { margin-bottom: 22px; }"}
      .hdr { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; padding-bottom: 10px; margin-bottom: 12px; border-bottom: 3px solid #7C3AED; }
      .org { font-size: 10.5px; font-weight: 600; letter-spacing: 0.1em; text-transform: uppercase; color: #6B7280; }
      .comp-name { font-size: 24px; font-weight: 800; line-height: 1.15; color: #1e1b4b; margin-top: 3px; }
      .chips { margin-top: 8px; }
      .chip.stage { background: #7C3AED; color: #fff; }
      table { width: 100%; border-collapse: collapse; }
      thead { display: table-header-group; }
      tr { page-break-inside: avoid; }
      th { background: #4C1D95; color: #fff; padding: 8px 8px; font-size: 10.5px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; text-align: left; }
      td { padding: 7px 8px; font-size: 12.5px; text-align: left; vertical-align: middle; border-top: 1px solid #E9E5FF; }
      tbody tr:nth-child(even) td { background: #FAF8FF; }
      td.sl { width: 28px; color: #6B7280; font-weight: 600; }
      td.name { font-weight: 700; color: #1e1b4b; white-space: nowrap; }
      td.sign { width: 100px; min-width: 100px; border-left: 1px solid #E9E5FF; }
      td.blank { width: 62px; min-width: 62px; border-left: 1px solid #E9E5FF; border-right: 1px solid #E9E5FF; }
      .reg { font-family: ui-monospace, Menlo, Consolas, monospace; font-weight: 700; color: #4C1D95; white-space: nowrap; }
      ${PRINT_PAGE_CSS}
      </style></head><body${layout === "per-page" ? " data-per-page" : ""}>${PRINT_FALLBACK_BUTTON}${wrapPrintPages(sections.join(""))}${PRINT_PAGINATE_SCRIPT}</body></html>`;
  }

  // The competition's stage number ("2"), if it has one.
  function stageLabelFor(fc: FCRow): string {
    const st = fc.stage_id ? stages.find((x) => x.id === fc.stage_id) : undefined;
    return st ? String(st.number) : "";
  }

  // Competition heading shared by both exports: org line, name, category /
  // and stage chips.
  function sheetHeaderHtml(fc: FCRow, orgLine: string): string {
    const sub = competitionSubLine(fc);
    const stage = stageLabelFor(fc);
    return `<div class="hdr">
      <div>
        ${orgLine ? `<div class="org">${escHtml(orgLine)}</div>` : ""}
        <div class="comp-name">${escHtml(fc.competition.name)}${sub ? ` – ${escHtml(sub)}` : ""}</div>
        <div class="chips"></div>
      </div>
      ${stage ? `<div class="stagebox"><span>Stage</span><b>${escHtml(stage)}</b></div>` : ""}
    </div>`;
  }

  // Shakha and Meghala share one two-line cell (Diocese keeps its own column).
  function locCellHtml(shakha: string, meghala: string): string {
    return `<td class="loc"><div class="l1">${escHtml(shakha)}</div>${pdfColumns.meghala && meghala ? `<div class="l2">${escHtml(meghala)}</div>` : ""}</td>`;
  }

  function competitionSubLine(fc: FCRow): string {
    return [
      fc.competition.competition_category?.name,
      fc.competition.gender && fc.competition.gender !== "common" ? (fc.competition.gender === "boy" ? "Boys" : fc.competition.gender === "girl" ? "Girls" : fc.competition.gender) : null,
    ]
      .filter(Boolean)
      .join(" · ");
  }

  function hierarchyNamesFor(shakhaId: string | null): { meghalaName: string; dioceseName: string } {
    const l = lineage(shakhaId);
    return { meghalaName: l.meghala, dioceseName: l.diocese };
  }

  // Meghala/Diocese print by default once the org has that tier — the toggle
  // below only records an admin's override. Derived rather than seeded into
  // state, since the hierarchy loads async.
  const pdfColumns: ParticipantPdfColumns = {
    meghala: hierarchy.hierarchyLevel !== "shakha" && (pdfColumnOverrides.meghala ?? true),
    diocese: hierarchy.hierarchyLevel === "diocese" && (pdfColumnOverrides.diocese ?? true),
  };

  function togglePdfColumn(key: keyof ParticipantPdfColumns) {
    setPdfColumnOverrides((prev) => ({ ...prev, [key]: !pdfColumns[key] }));
  }

  // Shared "which columns print" toggle — mirrors /admin/results' columnsPicker,
  // rendered inside the PrintLayoutDialog for both individual and team exports.
  const pdfColumnsPicker =
    hierarchy.hierarchyLevel === "shakha" ? null : (
      <div className="mb-4">
        <p className="mb-2 text-xs font-bold uppercase tracking-wide text-neutral-500">Extra columns to print</p>
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { key: "meghala", label: "Meghala" },
              ...(hierarchy.hierarchyLevel === "diocese" ? [{ key: "diocese", label: "Diocese" }] : []),
            ] as { key: keyof ParticipantPdfColumns; label: string }[]
          ).map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => togglePdfColumn(c.key)}
              className={`rounded-lg border-2 px-2.5 py-1.5 text-xs font-bold ${pdfColumns[c.key] ? "border-[#6B46FF] bg-[#EDE9FE] text-[#4C1D95]" : "border-neutral-200 text-neutral-400"}`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>
    );

  function exportPDF(layout: PrintLayout) {
    const compsToprint = compFilter ? feastComps.filter((c) => c.id === compFilter) : feastComps;
    const orgLine = [org?.org_name_en, org?.area_name_en].filter(Boolean).join(" — ");
    const locHead = pdfColumns.meghala ? "Shakha / Meghala" : "Shakha";
    const sections = compsToprint
      .map((fc) => {
        const rows = filtered.filter((p) => participantRegs[p.id]?.includes(fc.id));
        if (rows.length === 0) return "";
        const rowsHtml = rows
          .map((p, i) => {
            const { meghalaName, dioceseName } = hierarchyNamesFor(p.shakha_id);
            return `<tr><td class="sl">${i + 1}</td><td class="reg">${escHtml(p.registration_number)}</td><td class="blank"></td><td class="name">${escHtml(p.name)}</td><td>${escHtml(p.house_name)}</td>${locCellHtml(p.shakha?.name ?? "", meghalaName)}${
              pdfColumns.diocese ? `<td>${escHtml(dioceseName)}</td>` : ""
            }<td class="sign"></td></tr>`;
          })
          .join("");
        return `<div class="sheet">
          ${sheetHeaderHtml(fc, orgLine)}
          <div class="tbl"><table><thead><tr><th>SL</th><th>Reg No</th><th>Chance No</th><th>Name</th><th>House Name</th><th>${locHead}</th>${
            pdfColumns.diocese ? "<th>Diocese</th>" : ""
          }<th>Sign</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>
        </div>`;
      })
      .filter(Boolean);

    openPrintWindow(buildEventPdfHtml(sections, layout));
  }

  function exportTeamPDF(layout: PrintLayout) {
    const compsToprint = teamCompFilter ? teamFeastComps.filter((c) => c.id === teamCompFilter) : teamFeastComps;
    const orgLine = [org?.org_name_en, org?.area_name_en].filter(Boolean).join(" — ");
    const locHead = pdfColumns.meghala ? "Shakha / Meghala" : "Shakha";
    const sections = compsToprint
      .map((fc) => {
        const rows = teams.filter((t) => t.feastCompetitionId === fc.id && (!shakhaFilterIds || (!!t.shakhaId && shakhaFilterIds.has(t.shakhaId))));
        if (rows.length === 0) return "";
        const rowsHtml = rows
          .map((t, i) => {
            const { meghalaName, dioceseName } = hierarchyNamesFor(t.shakhaId);
            return `<tr><td class="sl">${i + 1}</td><td class="blank"></td><td class="name">${escHtml(t.teamName)}</td>${locCellHtml(t.shakhaName, meghalaName)}${
              pdfColumns.diocese ? `<td>${escHtml(dioceseName)}</td>` : ""
            }<td>${escHtml(t.members.join(", ") || "—")}</td><td class="sign"></td></tr>`;
          })
          .join("");
        return `<div class="sheet">
          ${sheetHeaderHtml(fc, orgLine)}
          <div class="tbl"><table><thead><tr><th>SL</th><th>Chance No</th><th>Team</th><th>${locHead}</th>${
            pdfColumns.diocese ? "<th>Diocese</th>" : ""
          }<th>Members</th><th>Sign</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>
        </div>`;
      })
      .filter(Boolean);

    openPrintWindow(buildEventPdfHtml(sections, layout));
  }

  function exportRegistrationCards(variant: CardVariant) {
    const html = buildRegistrationCardsHtml(filtered, org, hierarchy, participantRegs, individualFeastComps, categories, variant);
    openPrintWindow(html);
  }

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-gradient-to-br from-[#7C3AED] to-[#A855F7] text-white">
            <UserCheck className="h-5 w-5" />
          </span>
          <h1 className="text-xl font-semibold text-neutral-800">Participants</h1>
        </div>
        <div className="flex gap-2">
          <button onClick={exportCSV} className="flex items-center gap-1 rounded-lg border border-neutral-300 px-2.5 py-1.5 text-xs font-semibold">
            <Download className="h-3.5 w-3.5" /> CSV
          </button>
          <button onClick={() => setPrintLayoutTarget("individual")} className="flex items-center gap-1 rounded-lg border border-neutral-300 px-2.5 py-1.5 text-xs font-semibold">
            <Printer className="h-3.5 w-3.5" /> PDF
          </button>
          <button onClick={() => setCardsDialogOpen(true)} className="flex items-center gap-1 rounded-lg border border-neutral-300 px-2.5 py-1.5 text-xs font-semibold">
            <IdCard className="h-3.5 w-3.5" /> Cards
          </button>
          <button onClick={openCreate} className="rounded-lg bg-[#7C3AED] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#6D28D9]">
            Register
          </button>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        <select className="input max-w-xs" value={feastId} onChange={(e) => setFeastId(e.target.value)}>
          {feasts.map((f) => (
            <option key={f.id} value={f.id}>{f.name}</option>
          ))}
        </select>
        <HierarchyFilter value={hierFilter} onChange={setHierFilter} hierarchy={hierarchy} className="input max-w-xs" />
        <select className="input max-w-xs" value={compFilter} onChange={(e) => setCompFilter(e.target.value)}>
          <option value="">All Competitions</option>
          {individualFeastComps.map((c) => (
            <option key={c.id} value={c.id}>
              {formatCompetitionOptionLabel(c.competition.name, c.competition.gender, c.competition.competition_category?.name)}
            </option>
          ))}
        </select>
        <div className="relative">
          <input className="input pr-7" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
          {search && (
            <button onClick={() => setSearch("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-400">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <p className="text-sm text-neutral-500">Loading…</p>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden overflow-x-auto rounded-xl border border-[#1e1b4b] bg-white shadow-md sm:block">
            <table className="min-w-[680px] w-full text-sm">
              <thead style={{ background: "linear-gradient(90deg,#ede9fe,#f5f3ff)" }}>
                <tr className="border-b-2" style={{ borderColor: "#c4b5fd" }}>
                  {["Reg No", "Name", "House", "Shakha", ...lineageCols.map((c) => c.label), "Category", "Events", ""].map((h) => (
                    <th key={h} className="whitespace-nowrap px-3 py-3 text-left text-[11px] font-black uppercase tracking-wider" style={{ color: "#1e1b4b" }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((p, i) => {
                  const cat = categories.find((c) => c.id === p.competition_category_id);
                  const pill = categoryPill(cat?.name, p.gender);
                  const l = lineage(p.shakha_id);
                  const isEven = i % 2 === 0;
                  return (
                    <tr
                      key={p.id}
                      className="border-b transition-colors"
                      style={{ borderColor: "#e5e7eb", background: isEven ? "#fff" : "#f8f7ff" }}
                      onMouseEnter={(ev) => (ev.currentTarget.style.background = "#ede9fe")}
                      onMouseLeave={(ev) => (ev.currentTarget.style.background = isEven ? "#fff" : "#f8f7ff")}
                    >
                      <td className="whitespace-nowrap px-3 py-3"><RegNoBadge regNo={p.registration_number} /></td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-2.5">
                          <PhotoThumb url={p.photo_url} name={p.name} />
                          <p className="text-[14px] font-bold leading-tight" style={{ color: "#1e1b4b" }}>{p.name}</p>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3"><span className="text-[13px] font-semibold" style={{ color: "#5B21B6" }}>{p.house_name || "—"}</span></td>
                      <td className="whitespace-nowrap px-3 py-3"><span className="text-[13px] font-semibold" style={{ color: "#374151" }}>{p.shakha?.name ?? "—"}</span></td>
                      {lineageCols.map((c) => (
                        <td key={c.key} className="whitespace-nowrap px-3 py-3"><span className="text-[13px] font-semibold" style={{ color: "#374151" }}>{l[c.key]}</span></td>
                      ))}
                      <td className="whitespace-nowrap px-3 py-3">
                        <span className="inline-block rounded-lg px-2.5 py-1 text-[12px] font-black text-white" style={{ background: pill.color }}>{pill.label}</span>
                      </td>
                      <td className="px-3 py-3 text-center">
                        <span title={`${p.events - p.teamEvents} individual · ${p.teamEvents} team`} className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#4C1D95] text-xs font-black text-white">{p.events}</span>
                      </td>
                      <td className="px-3 py-3">
                        <button onClick={() => openEdit(p)} className="flex h-7 w-7 items-center justify-center rounded-lg text-neutral-400 hover:bg-purple-50 hover:text-[#7C3AED]"><Pencil className="h-3.5 w-3.5" /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="space-y-2.5 sm:hidden">
            {pageRows.map((p) => {
              const cat = categories.find((c) => c.id === p.competition_category_id);
              const pill = categoryPill(cat?.name, p.gender);
              const line = lineageLine(p.shakha_id);
              return (
                <div key={p.id} className="overflow-hidden rounded-xl bg-white" style={{ border: "1.5px solid #ddd6fe", boxShadow: "0 2px 8px rgba(107,70,255,0.08)" }}>
                  <div className="px-3.5 py-3">
                    <div className="flex items-start justify-between gap-2">
                      <PhotoThumb url={p.photo_url} name={p.name} size={40} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[15px] font-black leading-tight" style={{ color: "#1e1b4b" }}>{p.name}</p>
                        {p.house_name && <p className="mt-0.5 text-[12px] font-black" style={{ color: "#5B21B6" }}>{p.house_name}</p>}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span title={`${p.events - p.teamEvents} individual · ${p.teamEvents} team`} className="flex h-6 w-6 items-center justify-center rounded-full bg-[#4C1D95] text-[11px] font-black text-white">{p.events}</span>
                        <button onClick={() => openEdit(p)} className="flex h-7 w-7 items-center justify-center rounded-lg text-neutral-400 hover:bg-purple-50 hover:text-[#7C3AED]"><Pencil className="h-3.5 w-3.5" /></button>
                      </div>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <RegNoBadge regNo={p.registration_number} />
                      <span className="flex flex-col" style={{ color: "#374151" }}>
                        <span className="text-[12px] font-bold">{p.shakha?.name ?? "—"}</span>
                        {line && <span className="text-[10.5px] font-semibold">{line}</span>}
                      </span>
                      <span className="rounded-lg px-2 py-1 text-[11px] font-black text-white" style={{ background: pill.color }}>{pill.label}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="mt-3 flex items-center justify-center gap-2 text-sm">
              <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded px-2 py-1 disabled:opacity-40">Prev</button>
              <span className="text-neutral-500">{page} / {totalPages}</span>
              <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="rounded px-2 py-1 disabled:opacity-40">Next</button>
            </div>
          )}
        </>
      )}

      {/* Team Events */}
      <section className="mt-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-neutral-700">Team Events</h2>
          <div className="flex flex-wrap items-center gap-2">
            <select className="input max-w-xs" value={teamCompFilter} onChange={(e) => setTeamCompFilter(e.target.value)}>
              <option value="">All Team Events</option>
              {teamFeastComps.map((c) => (
                <option key={c.id} value={c.id}>
                  {formatCompetitionOptionLabel(c.competition.name, c.competition.gender, c.competition.competition_category?.name)}
                </option>
              ))}
            </select>
            <button
              onClick={() => setPrintLayoutTarget("team")}
              disabled={filteredTeams.length === 0}
              className="flex items-center gap-1 rounded-lg border border-neutral-300 px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50"
            >
              <Printer className="h-3.5 w-3.5" /> Team PDF
            </button>
            <button onClick={openCreateTeam} className="rounded-lg bg-[#7C3AED] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#6D28D9]">
              Register Team
            </button>
          </div>
        </div>

        <div className="hidden overflow-x-auto rounded-xl border border-[#1e1b4b] bg-white shadow-md sm:block">
          <table className="w-full text-sm">
            <thead style={{ background: "linear-gradient(90deg,#ede9fe,#f5f3ff)" }}>
              <tr className="border-b-2" style={{ borderColor: "#c4b5fd" }}>
                {["Team", "Shakha", ...lineageCols.map((c) => c.label), "Competition", "Members", ""].map((h) => (
                  <th key={h} className="whitespace-nowrap px-3 py-3 text-left text-[11px] font-black uppercase tracking-wider" style={{ color: "#1e1b4b" }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredTeams.map((t, i) => {
                const isEven = i % 2 === 0;
                const l = lineage(t.shakhaId);
                return (
                  <tr
                    key={t.id}
                    className="border-b transition-colors"
                    style={{ borderColor: "#e5e7eb", background: isEven ? "#fff" : "#f8f7ff" }}
                    onMouseEnter={(ev) => (ev.currentTarget.style.background = "#ede9fe")}
                    onMouseLeave={(ev) => (ev.currentTarget.style.background = isEven ? "#fff" : "#f8f7ff")}
                  >
                    <td className="px-3 py-3"><p className="text-[14px] font-bold leading-tight" style={{ color: "#1e1b4b" }}>{t.teamName}</p></td>
                    <td className="whitespace-nowrap px-3 py-3"><span className="text-[13px] font-semibold" style={{ color: "#374151" }}>{t.shakhaName}</span></td>
                    {lineageCols.map((c) => (
                      <td key={c.key} className="whitespace-nowrap px-3 py-3"><span className="text-[13px] font-semibold" style={{ color: "#374151" }}>{l[c.key]}</span></td>
                    ))}
                    <td className="whitespace-nowrap px-3 py-3"><span className="text-[13px] font-semibold" style={{ color: "#5B21B6" }}>{t.compName}</span></td>
                    <td className="px-3 py-3"><span className="text-[12.5px]" style={{ color: "#6B7280" }}>{t.members.join(", ") || "—"}</span></td>
                    <td className="px-3 py-3">
                      <button onClick={() => openEditTeam(t)} className="flex h-7 w-7 items-center justify-center rounded-lg text-neutral-400 hover:bg-purple-50 hover:text-[#7C3AED]"><Pencil className="h-3.5 w-3.5" /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="space-y-2.5 sm:hidden">
          {filteredTeams.map((t) => (
            <div key={t.id} className="overflow-hidden rounded-xl bg-white" style={{ border: "1.5px solid #ddd6fe", boxShadow: "0 2px 8px rgba(107,70,255,0.08)" }}>
              <div className="px-3.5 py-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[15px] font-black leading-tight" style={{ color: "#1e1b4b" }}>{t.teamName}</p>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-[12px] font-bold" style={{ color: "#374151" }}>{t.shakhaName}</span>
                    <button onClick={() => openEditTeam(t)} className="flex h-7 w-7 items-center justify-center rounded-lg text-neutral-400 hover:bg-purple-50 hover:text-[#7C3AED]"><Pencil className="h-3.5 w-3.5" /></button>
                  </div>
                </div>
                {lineageCols.length > 0 && <p className="mt-0.5 text-[11px] font-semibold" style={{ color: "#6B7280" }}>{lineageLine(t.shakhaId)}</p>}
                <p className="mt-1 text-[12px] font-semibold" style={{ color: "#5B21B6" }}>{t.compName}</p>
                {t.members.length > 0 && <p className="mt-1.5 text-[12px] leading-snug" style={{ color: "#6B7280" }}>{t.members.join(", ")}</p>}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Register/Edit slide-over */}
      {panelOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-neutral-900/40 backdrop-blur-[2px]" onClick={() => setPanelOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reg-panel-title"
            className="reg-panel flex h-full w-full max-w-lg flex-col bg-neutral-50 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center gap-3 border-b border-neutral-200 bg-white px-5 py-4">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ background: "linear-gradient(135deg,#7C3AED,#A855F7)" }}>
                {editId ? <UserCheck className="h-5 w-5 text-white" aria-hidden="true" /> : <UserPlus className="h-5 w-5 text-white" aria-hidden="true" />}
              </span>
              <div className="min-w-0 flex-1">
                <h2 id="reg-panel-title" className="text-base font-bold text-neutral-900">{editId ? "Edit participant" : "Register participant"}</h2>
                <p className="truncate text-xs text-neutral-500">{feasts.find((f) => f.id === feastId)?.name ?? "Fest"}</p>
              </div>
              <button type="button" onClick={() => setPanelOpen(false)} aria-label="Close" className="flex h-9 w-9 items-center justify-center rounded-lg text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
              {/* Shakha */}
              <section className="rounded-2xl border border-neutral-200 bg-white p-4">
                <h3 className="reg-label mb-2">Shakha</h3>
                <HierarchyPicker
                  value={form.shakhaId}
                  onChange={(shakhaId) => setForm({ ...form, shakhaId })}
                  hierarchy={hierarchy}
                  disabled={!!editId}
                />
                {form.shakhaId && hierarchy.hierarchyLevel !== "shakha" && (
                  <p className="mt-2 text-[11px] text-neutral-500">
                    Item limits count across the whole {hierarchy.hierarchyLevel}
                    {panelTeamScope ? <>: <strong className="text-neutral-700">{panelTeamScope}</strong></> : ""}.
                  </p>
                )}
              </section>

              {/* Participant details */}
              <section className="rounded-2xl border border-neutral-200 bg-white p-4">
                <h3 className="reg-label mb-3">Participant</h3>
                <div className="space-y-3">
                  <div>
                    <label htmlFor="reg-name" className="reg-field-label">Name <span className="text-red-500">*</span></label>
                    <input id="reg-name" className="input" placeholder="Full name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                  </div>
                  <div>
                    <label htmlFor="reg-house" className="reg-field-label">{selectedFeast?.house_label ?? "House Name"}</label>
                    <input id="reg-house" className="input" placeholder={selectedFeast?.house_label ?? "House Name"} value={form.houseName} onChange={(e) => setForm({ ...form, houseName: e.target.value })} />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {selectedFeast?.requires_dob !== false && <div>
                      <label htmlFor="reg-dob" className="reg-field-label">Date of birth <span className="text-red-500">*</span></label>
                      <input id="reg-dob" type="date" className="input" value={form.dob} onChange={(e) => handleDobOrGenderChange({ dob: e.target.value })} />
                      {catSlug && (
                        <span className="mt-1.5 inline-flex items-center rounded-full bg-violet-50 px-2.5 py-0.5 text-[11px] font-semibold text-violet-700">
                          {CATEGORY_LABELS[catSlug]}
                        </span>
                      )}
                    </div>}
                    <div>
                      <span className="reg-field-label" id="reg-gender-label">Gender <span className="text-red-500">*</span></span>
                      <div role="group" aria-labelledby="reg-gender-label" className="grid grid-cols-2 gap-1 rounded-xl bg-neutral-100 p-1">
                        {([["boy", "Boy", "#2563EB"], ["girl", "Girl", "#DB2777"]] as const).map(([value, label, color]) => {
                          const on = form.gender === value;
                          return (
                            <button
                              key={value}
                              type="button"
                              aria-pressed={on}
                              onClick={() => handleDobOrGenderChange({ gender: value })}
                              className="rounded-lg py-2 text-sm font-semibold transition-colors"
                              style={on ? { background: color, color: "#fff", boxShadow: "0 2px 8px rgba(0,0,0,.12)" } : { color: "#525252" }}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="reg-membership" className="reg-field-label">Membership number <span className="text-red-500">*</span></label>
                    <input id="reg-membership" className="input" placeholder="Membership number" value={form.membershipNumber} onChange={(e) => setForm({ ...form, membershipNumber: e.target.value })} />
                  </div>
                  <div>
                    <label htmlFor="reg-phone" className="reg-field-label">Phone</label>
                    <input id="reg-phone" className="input" placeholder="Phone number" type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                  </div>
                </div>
              </section>

              {/* Individual competitions */}
              <section className="rounded-2xl border border-neutral-200 bg-white p-4">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <h3 className="reg-label">Competitions</h3>
                  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums ${selectedComps.length >= 2 ? "bg-amber-50 text-amber-700" : "bg-neutral-100 text-neutral-600"}`}>
                    {selectedComps.length} / 2 selected
                  </span>
                </div>
                <p className="mb-3 text-[11px] text-neutral-500">
                  {!form.shakhaId
                    ? "Pick a shakha first — limits are counted per " + (hierarchy.hierarchyLevel === "shakha" ? "shakha" : hierarchy.hierarchyLevel) + "."
                    : (selectedFeast?.requires_dob !== false && !form.dob) || !form.gender
                      ? "Enter date of birth and gender to see the items this person can enter."
                      : selectedComps.length >= 2
                        ? "Maximum 2 items. Deselect one to change."
                        : "Up to 2 items. Items whose limit is already filled are locked."}
                </p>
                <div className="space-y-2">
                  {eligibleComps.map((c) => {
                    const on = selectedComps.includes(c.id);
                    const full = regFull(c);
                    const atMax = !on && selectedComps.length >= 2;
                    const locked = !form.shakhaId || full || atMax;
                    const cap = regCap(c);
                    const taken = regTaken(c) + (on ? 1 : 0);
                    return (
                      <label
                        key={c.id}
                        className={`reg-option ${on ? "is-on" : ""} ${full ? "is-full" : ""} ${locked && !full ? "is-dim" : ""}`}
                        title={full ? `Limit reached for ${panelTeamScope || "this " + hierarchy.hierarchyLevel}` : undefined}
                      >
                        <input type="checkbox" className="sr-only" checked={on} disabled={locked && !on} onChange={() => toggleComp(c)} />
                        <span className="reg-check" aria-hidden="true">{on ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : full ? <Lock className="h-3 w-3" /> : null}</span>
                        <span className="min-w-0 flex-1 text-sm font-semibold">{c.competition.name}</span>
                        {form.shakhaId && <CapBadge taken={taken} cap={cap} on={on} full={full} loading={!regCountsReady} unit="places" />}
                      </label>
                    );
                  })}
                  {eligibleComps.length === 0 && (
                    <p className="rounded-xl border border-dashed border-neutral-200 px-3 py-4 text-center text-xs text-neutral-400">No eligible competitions for this category and gender.</p>
                  )}
                </div>
              </section>

              {/* Photo — individual events only (posters, /screen) */}
              {selectedFeast?.collect_photos !== false && (selectedComps.length > 0 || panelPhoto) && (
                <section className="rounded-2xl border border-neutral-200 bg-white p-4">
                  <h3 className="reg-label mb-3">Photo</h3>
                  <ParticipantPhotoField feastId={feastId} value={panelPhoto} onChange={setPanelPhoto} onBusyChange={setPhotoBusy} personName={form.name} variant="admin" />
                </section>
              )}

              {/* Team events */}
              {eligibleTeamComps.length > 0 && (
                <section className="rounded-2xl border border-neutral-200 bg-white p-4">
                  <h3 className="reg-label mb-1">Team events</h3>
                  <p className="mb-3 text-[11px] text-neutral-500">
                    {form.shakhaId
                      ? <>Adds this person to the <strong className="text-neutral-700">{panelTeamScope || "…"}</strong> team. The first registration starts the team.</>
                      : "Pick a shakha to see its team counts."}
                  </p>
                  <div className="space-y-2">
                    {eligibleTeamComps.map((c) => {
                      const max = teamMax(c);
                      const on = selectedTeams.includes(c.id);
                      const count = panelTeamCounts[c.id] ?? 0;
                      const full = !on && count >= max;
                      return (
                        <label key={c.id} className={`reg-option ${on ? "is-on" : ""} ${full ? "is-full" : ""} ${!form.shakhaId ? "is-dim" : ""}`}>
                          <input type="checkbox" className="sr-only" checked={on} disabled={full || !form.shakhaId} onChange={() => toggleTeamComp(c)} />
                          <span className="reg-check" aria-hidden="true">{on ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : full ? <Lock className="h-3 w-3" /> : null}</span>
                          <span className="min-w-0 flex-1 text-sm font-semibold">{c.competition.name}</span>
                          <CapBadge taken={count + (on ? 1 : 0)} cap={max} on={on} full={full} unit="members" />
                        </label>
                      );
                    })}
                  </div>
                </section>
              )}

              {editId && (
                <section className="rounded-2xl border border-red-200 bg-white p-4">
                  {!confirmingDelete ? (
                    <button type="button" onClick={() => setConfirmingDelete(true)} className="flex w-full items-center justify-center gap-2 rounded-xl py-2 text-sm font-semibold text-red-600 hover:bg-red-50">
                      <Trash2 className="h-4 w-4" aria-hidden="true" /> Delete registration
                    </button>
                  ) : (
                    <div>
                      <p className="mb-2 text-sm text-red-700">Permanently delete this registration?</p>
                      <div className="flex gap-2">
                        <button type="button" onClick={() => setConfirmingDelete(false)} className="flex-1 rounded-xl border border-neutral-300 py-2 text-sm font-semibold">Cancel</button>
                        <button type="button" onClick={handleDeleteParticipant} className="flex-1 rounded-xl bg-red-600 py-2 text-sm font-semibold text-white">Yes, delete</button>
                      </div>
                    </div>
                  )}
                </section>
              )}
            </div>

            {/* Footer */}
            <div className="border-t border-neutral-200 bg-white px-5 py-4">
              {panelError && <p role="alert" className="mb-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{panelError}</p>}
              <div className="flex gap-2">
                <button type="button" onClick={() => setPanelOpen(false)} className="rounded-xl border border-neutral-300 px-4 py-2.5 text-sm font-semibold text-neutral-700 hover:bg-neutral-50">
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveParticipant}
                  disabled={saving || photoBusy}
                  aria-busy={saving}
                  className="flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold text-white shadow-sm disabled:opacity-70"
                  style={{ background: "linear-gradient(135deg,#7C3AED,#A855F7)" }}
                >
                  {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  {saving ? "Saving…" : editId ? "Save changes" : "Register"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Team edit slide-over */}
      {teamPanelOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={() => setTeamPanelOpen(false)}>
          <div className="h-full w-full max-w-md overflow-y-auto bg-white p-5" onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-semibold">{editTeamId ? "Edit Team" : "Register Team"}</h2>
              <button onClick={() => setTeamPanelOpen(false)}><X className="h-5 w-5 text-neutral-400" /></button>
            </div>
            <div className="space-y-3">
              {editTeamId ? (
                <p className="text-xs text-neutral-500">Competition: {teamComp?.competition.name}</p>
              ) : (
                <>
                  <HierarchyPicker
                    value={teamForm.shakhaId}
                    onChange={(shakhaId) => setTeamForm({ ...teamForm, shakhaId, memberIds: [] })}
                    hierarchy={hierarchy}
                  />
                  <select
                    className="input"
                    value={teamForm.feastCompetitionId}
                    onChange={(e) => setTeamForm({ ...teamForm, feastCompetitionId: e.target.value, memberIds: [] })}
                  >
                    <option value="">Select Competition…</option>
                    {teamFeastComps.map((c) => (
                      <option key={c.id} value={c.id}>
                        {formatCompetitionOptionLabel(c.competition.name, c.competition.gender, c.competition.competition_category?.name)}
                      </option>
                    ))}
                  </select>
                </>
              )}
              <input className="input" placeholder="Team name" value={teamForm.name} onChange={(e) => setTeamForm({ ...teamForm, name: e.target.value })} />
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-xs font-medium text-neutral-600">Members</span>
                  <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[10px] font-semibold text-neutral-500">{teamForm.memberIds.length} / {maxTeamSize} selected</span>
                </div>
                {eligibleMembers.length > 8 && (
                  <div className="relative mb-1.5">
                    <input className="input pr-7" placeholder="Search name, house or reg. no…" value={memberSearch} onChange={(e) => setMemberSearch(e.target.value)} />
                    {memberSearch && (
                      <button onClick={() => setMemberSearch("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-400">
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
                <div className="max-h-[50vh] overflow-y-auto rounded-lg border border-neutral-200">
                  {eligibleMembers.length === 0 ? (
                    <p className="p-3 text-xs text-neutral-400">{teamForm.shakhaId ? "No participants registered for this Shakha yet." : "Select a Shakha to see eligible participants."}</p>
                  ) : (
                    <>
                      {selectedMembers.length > 0 && (
                        <div className="bg-[#faf8ff] p-1">
                          <p className="px-2 pb-0.5 pt-1 text-[10px] font-semibold uppercase tracking-wide text-[#7C3AED]">Selected · {selectedMembers.length}</p>
                          {selectedMembers.map((m) => (
                            <MemberRow key={m.id} m={m} checked categoryName={categories.find((c) => c.id === m.competition_category_id)?.name} onToggle={() => toggleMember(m.id)} />
                          ))}
                        </div>
                      )}
                      {selectedMembers.length > 0 && <div className="border-t-2 border-[#ddd6fe]" />}
                      <div className="p-1">
                        <p className="px-2 pb-0.5 pt-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-400">
                          {selectedMembers.length > 0 ? "Not selected" : "Participants"} · {unselectedMembers.length}
                          {teamFull && <span className="ml-1 normal-case tracking-normal text-amber-600">— team is full</span>}
                        </p>
                        {unselectedMembers.map((m) => (
                          <MemberRow key={m.id} m={m} checked={false} disabled={teamFull} categoryName={categories.find((c) => c.id === m.competition_category_id)?.name} onToggle={() => toggleMember(m.id)} />
                        ))}
                        {unselectedMembers.length === 0 && (
                          <p className="px-2 py-1.5 text-xs text-neutral-400">{memberQuery ? "No one matches this search." : "Everyone in this Shakha is selected."}</p>
                        )}
                      </div>
                    </>
                  )}
                </div>

                {teamForm.shakhaId && !quickAddOpen && (
                  <button onClick={openQuickAdd} className="mt-1.5 text-xs font-semibold text-[#7C3AED] hover:underline">
                    + Person not in this list? Add them
                  </button>
                )}

                {quickAddOpen && (
                  <div className="mt-2 space-y-2 rounded-lg border border-[#ddd6fe] bg-[#faf8ff] p-3">
                    <p className="text-xs font-semibold text-neutral-600">Quick-add participant · {hierarchy.shakhas.find((s) => s.id === teamForm.shakhaId)?.name}</p>
                    <input className="input" placeholder="Name" value={quickAddForm.name} onChange={(e) => setQuickAddForm({ ...quickAddForm, name: e.target.value })} />
                    <input className="input" placeholder="House Name" value={quickAddForm.houseName} onChange={(e) => setQuickAddForm({ ...quickAddForm, houseName: e.target.value })} />
                    <input type="date" className="input" value={quickAddForm.dob} onChange={(e) => setQuickAddForm({ ...quickAddForm, dob: e.target.value })} />
                    <input className="input" placeholder="Membership number" value={quickAddForm.membershipNumber} onChange={(e) => setQuickAddForm({ ...quickAddForm, membershipNumber: e.target.value })} />
                    {quickAddError && <p className="text-xs text-red-600">{quickAddError}</p>}
                    <div className="flex gap-2">
                      <button onClick={() => setQuickAddOpen(false)} className="flex-1 rounded-lg border border-neutral-300 py-1.5 text-xs font-semibold">Cancel</button>
                      <button onClick={handleQuickAddParticipant} disabled={quickAddSaving} className="flex-1 rounded-lg bg-[#7C3AED] py-1.5 text-xs font-semibold text-white disabled:opacity-60">
                        {quickAddSaving ? "Adding…" : "Save & Add to Team"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
              {teamError && <p className="text-sm text-red-600">{teamError}</p>}
              <button onClick={handleSaveTeam} disabled={saving} className="w-full rounded-lg bg-[#7C3AED] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
                {saving ? "Saving…" : "Save"}
              </button>
              {editTeamId && !teamConfirmingDelete && (
                <button onClick={() => setTeamConfirmingDelete(true)} className="w-full rounded-lg border border-red-300 px-4 py-2 text-sm font-semibold text-red-600">
                  Delete Team Registration
                </button>
              )}
              {editTeamId && teamConfirmingDelete && (
                <div className="rounded-lg border border-red-300 bg-red-50 p-3">
                  <p className="mb-2 text-sm text-red-700">Permanently delete this team?</p>
                  <div className="flex gap-2">
                    <button onClick={() => setTeamConfirmingDelete(false)} className="flex-1 rounded-lg border border-neutral-300 py-1.5 text-sm">Cancel</button>
                    <button onClick={handleDeleteTeam} className="flex-1 rounded-lg bg-red-600 py-1.5 text-sm font-semibold text-white">Yes, Delete</button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {printLayoutTarget && (
        <PrintLayoutDialog
          onClose={() => setPrintLayoutTarget(null)}
          onChoose={(layout) => {
            const target = printLayoutTarget;
            setPrintLayoutTarget(null);
            if (target === "team") exportTeamPDF(layout);
            else exportPDF(layout);
          }}
          columnsPicker={pdfColumnsPicker}
        />
      )}

      {cardsDialogOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={() => setCardsDialogOpen(false)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-5" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-bold text-neutral-800">Registration Cards</h2>
              <button onClick={() => setCardsDialogOpen(false)}>
                <X className="h-5 w-5 text-neutral-400" />
              </button>
            </div>
            <p className="mb-4 text-sm text-neutral-600">8 cards per A4 sheet. Which design?</p>
            <div className="space-y-2">
              {(
                [
                  { variant: "full", Icon: IdCard, title: "Full card", desc: "Name, house, reg number, category, Shakha and events." },
                  { variant: "regno", Icon: Hash, title: "Reg number only", desc: "Large reg number, with the name in faint small print at the edge." },
                ] as const
              ).map(({ variant, Icon, title, desc }) => (
                <button
                  key={variant}
                  onClick={() => {
                    setCardsDialogOpen(false);
                    exportRegistrationCards(variant);
                  }}
                  className="flex w-full items-start gap-3 rounded-xl border-2 border-neutral-200 p-3 text-left transition-colors hover:border-[#6B46FF] hover:bg-[#6B46FF]/5"
                >
                  <Icon className="mt-0.5 h-5 w-5 shrink-0 text-[#6B46FF]" />
                  <span>
                    <span className="block text-sm font-bold text-neutral-800">{title}</span>
                    <span className="block text-xs text-neutral-500">{desc}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <style jsx>{`
        .input { border-radius: 0.5rem; border: 1px solid #d4d4d8; padding: 0.5rem 0.75rem; font-size: 0.8125rem; width: 100%; }
        .reg-panel .input { border-radius: 0.75rem; border-color: #e5e5e5; padding: 0.6rem 0.8rem; font-size: 0.875rem; background: #fff; transition: border-color .15s, box-shadow .15s; }
        .reg-panel .input:focus { outline: none; border-color: #7C3AED; box-shadow: 0 0 0 3px rgba(124, 58, 237, .15); }
        .reg-label { font-size: 11px; font-weight: 800; letter-spacing: .12em; text-transform: uppercase; color: #737373; }
        .reg-field-label { display: block; margin-bottom: 4px; font-size: 12px; font-weight: 600; color: #404040; }
        .reg-option { display: flex; align-items: center; gap: 12px; min-height: 44px; padding: 8px 12px; border-radius: 12px; border: 1.5px solid #e5e5e5; background: #fff; color: #262626; cursor: pointer; transition: border-color .15s, background .15s; }
        .reg-option:hover { border-color: #c4b5fd; }
        .reg-option:focus-within { box-shadow: 0 0 0 3px rgba(124, 58, 237, .18); }
        .reg-option.is-on { border-color: #7C3AED; background: #f5f3ff; }
        .reg-option.is-full { border-style: dashed; background: #fafafa; color: #a3a3a3; cursor: not-allowed; }
        .reg-option.is-dim { opacity: .55; cursor: not-allowed; }
        .reg-check { display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; flex: none; border-radius: 6px; border: 1.5px solid #d4d4d4; background: #fff; color: #fff; }
        .reg-option.is-on .reg-check { border-color: #7C3AED; background: #7C3AED; }
        .reg-option.is-full .reg-check { border-color: #e5e5e5; background: #f5f5f5; color: #a3a3a3; }
      `}</style>
    </div>
  );
}
