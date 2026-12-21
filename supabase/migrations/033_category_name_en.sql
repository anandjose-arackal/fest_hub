-- competition_categories.name_en: English category name for the
-- certificate builder's "Category (EN)" field (src/actions/certificates.ts),
-- e.g. "പൂമ്പാറ്റ 1" -> "Poombatta 1". Unset falls back to name.
-- Idempotent: only fills NULLs, so names an admin has since edited stay.

alter table competition_categories add column if not exists name_en text;

update competition_categories c
set name_en = v.name_en
from (values
  ('poombatta_1', 'Poombatta 1'),
  ('poombatta_2', 'Poombatta 2')
) as v(slug, name_en)
where c.slug = v.slug
  and c.name_en is null;
