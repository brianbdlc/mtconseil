// Charge le bilan énergétique d'un dossier (SERVEUR) : factures CONFIRMÉES normalisées puis
// construireBilan. Source unique pour la route d'export ET la page d'export (quel tableau/figure
// sort et pourquoi). La liste des compteurs vient de TOUTES les factures, `retenue` = confirmée
// (brouillons comptés pour la liste mais exclus de la couverture/montants).
//
// Dérivés section 4 : les facteurs GES et les degrés-jours ne sont lus QUE si le bloc
// « Degrés-jours et facteurs GES » est CONFIRMÉ (R1, s4_donnees_statut). La superficie vient de
// la description du bâtiment CONFIRMÉE (intensités). Ces entrées alimentent construireBilan.

import type { createClient } from "@/lib/supabase/server";
import { normaliser, type FactureNorm } from "@/lib/factures/normalize";
import { construireBilan, type Bilan, type Cell } from "@/lib/factures/bilan";
import { PCS_DEFAUT_MJ_M3 } from "@/lib/energyParams";
import { parseBuildingRow, fournisseursBatiment, compteursBatiment } from "@/lib/building";
import { parseNombreFr } from "@/lib/format";
import type { DegresJours } from "@/lib/docx/section4Figures";

export type BilanDossier = {
  bilan: Bilan | null;
  annee: number | null;
  brouillons: number; // nb de factures non confirmées (exclues des calculs)
  dj: DegresJours; // degrés-jours confirmés + année OK, sinon null
  s4Confirme: boolean; // bloc DJ+facteurs confirmé
  facteursPresents: boolean; // les deux facteurs GES saisis (et confirmés)
  superficiePi2: number | null; // superficie brute confirmée (intensités)
  fournisseurs: { elec: string | null; gaz: string | null };
  compteurs: { elec: number | null; gaz: number | null };
  facturesNorm: FactureNorm[]; // factures RETENUES (confirmées) normalisées (cohérence Export)
};

const douzeNombres = (x: unknown): Cell[] | null => {
  if (!Array.isArray(x) || x.length !== 12) return null;
  return x.map((v) => (typeof v === "number" ? v : null));
};

export async function chargerBilan(
  supabase: Awaited<ReturnType<typeof createClient>>,
  projectId: string,
): Promise<BilanDossier> {
  const { data: es } = await supabase
    .from("energy_settings")
    .select(
      "pouvoir_calorifique_mj_m3, annee_reference, facteur_ges_gaz, facteur_ges_elec, degres_jours, s4_donnees_statut",
    )
    .eq("project_id", projectId)
    .maybeSingle();
  const { data: rows } = await supabase
    .from("factures")
    .select("source, numero_compteur, date_debut, date_fin, consommation, montant_avtx, statut")
    .eq("project_id", projectId);

  // Description confirmée : superficie (intensités) + fournisseurs/compteurs (provenance, US-38a).
  const { data: buildingRow } = await supabase
    .from("building_description")
    .select("superficie_brute_totale, superficie_brute_totale_etat, fields")
    .eq("project_id", projectId)
    .eq("statut", "confirme")
    .maybeSingle();
  const bf = buildingRow ? parseBuildingRow(buildingRow) : null;
  const superficiePi2 =
    bf && bf.superficie_brute_totale.etat === "valeur"
      ? parseNombreFr(bf.superficie_brute_totale.valeur)
      : null;
  const fournisseurs = bf ? fournisseursBatiment(bf) : { elec: null, gaz: null };
  const compteurs = bf ? compteursBatiment(bf) : { elec: null, gaz: null };

  const annee = es?.annee_reference ?? null;
  const s4Confirme = es?.s4_donnees_statut === "confirme";
  const facteursPresents = s4Confirme && es?.facteur_ges_gaz != null && es?.facteur_ges_elec != null;

  // Degrés-jours : seulement si bloc confirmé ET année des DJ = année de référence.
  let dj: DegresJours = null;
  if (s4Confirme && annee != null && es?.degres_jours) {
    const o = es.degres_jours as { annee?: number; chauffage?: unknown; climatisation?: unknown };
    const ch = douzeNombres(o.chauffage);
    const cl = douzeNombres(o.climatisation);
    if (o.annee === annee && ch && cl) dj = { chauffage: ch, climatisation: cl, annee };
  }

  const brouillons = (rows ?? []).filter((r) => r.statut !== "confirme").length;
  const base = { annee, brouillons, dj, s4Confirme, facteursPresents, superficiePi2, fournisseurs, compteurs };
  if (!annee || !rows?.length) return { bilan: null, ...base, facturesNorm: [] };

  const pcs = es?.pouvoir_calorifique_mj_m3 ?? PCS_DEFAUT_MJ_M3;
  const norms: FactureNorm[] = rows
    .filter((f) => f.date_debut && f.date_fin)
    .map((f) => ({
      source: f.source as "gaz" | "elec",
      compteur: f.numero_compteur ?? "",
      debut: new Date(`${f.date_debut}T00:00:00Z`),
      fin: new Date(`${f.date_fin}T00:00:00Z`),
      consommation: f.consommation,
      coutAvtx: f.montant_avtx,
      retenue: f.statut === "confirme",
    }));
  const bilan = construireBilan(normaliser(norms, annee), annee, pcs, {
    facteurGesGaz: facteursPresents ? es?.facteur_ges_gaz : null,
    facteurGesElec: facteursPresents ? es?.facteur_ges_elec : null,
    superficiePi2,
  });
  return { bilan, ...base, facturesNorm: norms.filter((f) => f.retenue) };
}
