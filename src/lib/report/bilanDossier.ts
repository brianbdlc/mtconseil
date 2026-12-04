// Charge le bilan énergétique d'un dossier (SERVEUR) : factures CONFIRMÉES normalisées puis
// construireBilan. Source unique pour la route d'export ET la page d'export (quel tableau
// sort et pourquoi). La liste des compteurs vient de TOUTES les factures, `retenue` =
// confirmée (brouillons comptés pour la liste mais exclus de la couverture/montants).

import type { createClient } from "@/lib/supabase/server";
import { normaliser, type FactureNorm } from "@/lib/factures/normalize";
import { construireBilan, type Bilan } from "@/lib/factures/bilan";
import { PCS_DEFAUT_MJ_M3 } from "@/lib/energyParams";

export type BilanDossier = {
  bilan: Bilan | null;
  annee: number | null;
  brouillons: number; // nb de factures non confirmées (exclues des calculs)
};

export async function chargerBilan(
  supabase: Awaited<ReturnType<typeof createClient>>,
  projectId: string,
): Promise<BilanDossier> {
  const { data: es } = await supabase
    .from("energy_settings")
    .select("pouvoir_calorifique_mj_m3, annee_reference")
    .eq("project_id", projectId)
    .maybeSingle();
  const { data: rows } = await supabase
    .from("factures")
    .select("source, numero_compteur, date_debut, date_fin, consommation, montant_avtx, statut")
    .eq("project_id", projectId);

  const annee = es?.annee_reference ?? null;
  const brouillons = (rows ?? []).filter((r) => r.statut !== "confirme").length;
  if (!annee || !rows?.length) return { bilan: null, annee, brouillons };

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
  return { bilan: construireBilan(normaliser(norms, annee), annee, pcs), annee, brouillons };
}
