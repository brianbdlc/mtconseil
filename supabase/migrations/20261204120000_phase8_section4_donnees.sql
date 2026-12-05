-- Phase 8 — Section 4 : données de calcul (degrés-jours + facteurs GES) + statut du bloc.
-- Additif strict sur energy_settings. Aucune valeur par défaut pour les facteurs GES
-- (doivent être saisis ; « manquant » ≠ 0). Base DJ 18 °C = constante code (energyParams.ts),
-- pas une colonne.

alter table public.energy_settings
  -- Degrés-jours base 18 °C, saisis par dossier : { annee, chauffage:(num|null)[12],
  -- climatisation:(num|null)[12] }. Si annee ≠ annee_reference → DJ considérés manquants.
  add column if not exists degres_jours jsonb,
  -- Facteurs d'émission (R6, aucun défaut). Gaz en kg CO₂/m³, élec en kg CO₂/kWh ; ≥ 4 déc.
  add column if not exists facteur_ges_gaz         numeric,
  add column if not exists facteur_ges_gaz_source  text,
  add column if not exists facteur_ges_elec        numeric,
  add column if not exists facteur_ges_elec_source text,
  -- Statut du bloc « Degrés-jours et facteurs GES » (R1) : le Word ne lit DJ/facteurs que
  -- si « confirme » ; toute modif (autosave) le repasse « brouillon ».
  add column if not exists s4_donnees_statut text not null default 'brouillon';

notify pgrst, 'reload schema';
