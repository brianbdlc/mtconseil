-- Section 4 (Référence énergétique) : textes rédigés à la main + titres de tableaux,
-- stockés par dossier dans energy_settings. Additif, colonnes text nullables.
-- titre_apercu (existant) sert de titre du tableau 3 (bilan).

alter table public.energy_settings
  add column if not exists texte_s4_intro    text,
  add column if not exists texte_s41_gaz     text,
  add column if not exists texte_s42_elec    text,
  add column if not exists texte_s43_bilan   text,
  add column if not exists titre_tableau_gaz  text,
  add column if not exists titre_tableau_elec text;

notify pgrst, 'reload schema';
