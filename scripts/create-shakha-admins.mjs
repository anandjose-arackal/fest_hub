// Creates one sa_admin login per shakha, scoped to that shakha — the same
// account /api/admin/create-user makes (fh_provisioned + profile row).
//   email:    <shakhaname>@cmlfest.in   (lowercase, letters/digits only)
//   password: <ShakhaName>@<4 random digits>
// Shakhas whose email already exists are skipped, so it's safe to re-run.
// New credentials are written to shakha-admin-credentials.csv (gitignored).
//
//   node --env-file=.env.local scripts/create-shakha-admins.mjs

import { createClient } from "@supabase/supabase-js";
import { randomInt } from "node:crypto";
import { writeFileSync } from "node:fs";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY missing");
const admin = createClient(url, key, { auth: { persistSession: false } });

const words = (name) => name.split(/[^A-Za-z0-9]+/).filter(Boolean);
const emailFor = (name) => `${words(name).join("").toLowerCase()}@cmlfest.in`;
const camel = (name) => words(name).map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase()).join("");
const passwordFor = (name) => `${camel(name)}@${String(randomInt(0, 10000)).padStart(4, "0")}`;

const { data: shakhas, error } = await admin.from("shakhas").select("id, name").order("name").range(0, 9999);
if (error) throw error;

const existing = new Set();
for (let page = 1; ; page++) {
  const { data, error: e } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
  if (e) throw e;
  data.users.forEach((u) => existing.add(u.email?.toLowerCase()));
  if (data.users.length < 1000) break;
}

const created = [];
for (const s of shakhas) {
  const email = emailFor(s.name);
  if (existing.has(email)) { console.log(`skip  ${email} (exists)`); continue; }
  const password = passwordFor(s.name);
  const { data, error: ce } = await admin.auth.admin.createUser({
    email, password, email_confirm: true,
    user_metadata: { full_name: s.name },
    app_metadata: { fh_provisioned: true },
  });
  if (ce) { console.error(`FAIL  ${email}: ${ce.message}`); continue; }
  const { error: pe } = await admin.from("profiles").upsert({
    id: data.user.id, email, full_name: s.name, role: "sa_admin",
    shakha_id: s.id, meghala_id: null, diocese_id: null,
  });
  if (pe) {
    await admin.auth.admin.deleteUser(data.user.id); // so a re-run can retry it
    console.error(`FAIL  ${email} profile: ${pe.message}`);
    continue;
  }
  existing.add(email);
  created.push([s.name, email, password]);
  console.log(`ok    ${email}`);
}

if (created.length) {
  const csv = ["shakha,email,password", ...created.map((r) => r.map((v) => `"${v.replace(/"/g, '""')}"`).join(","))].join("\n");
  writeFileSync("shakha-admin-credentials.csv", csv + "\n");
}
console.log(`\n${created.length} created, ${shakhas.length - created.length} skipped/failed.`);
