import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { PCS_DEFAUT_MJ_M3 } from "@/lib/energyParams";
import { parseBuildingRow, compteursBatiment } from "@/lib/building";
import { parseNombreFr } from "@/lib/format";
import FacturesClient from "./FacturesClient";
import type { FactureRow } from "./actions";

export const instant = false;

export default async function FacturesPage({
  params,
}: PageProps<"/dossiers/[id]/factures">) {
  await connection();
  const { id } = await params;
  const supabase = await createClient();

  const [{ data: settings }, { data: factures }, { data: buildingRow }] = await Promise.all([
    supabase
      .from("energy_settings")
      .select(
        "pouvoir_calorifique_mj_m3, annee_reference, titre_apercu, texte_s4_intro, texte_s41_gaz, texte_s42_elec, texte_s43_bilan, titre_tableau_gaz, titre_tableau_elec, degres_jours, facteur_ges_gaz, facteur_ges_gaz_source, facteur_ges_elec, facteur_ges_elec_source, s4_donnees_statut",
      )
      .eq("project_id", id)
      .maybeSingle(),
    supabase
      .from("factures")
      .select("id, source, numero_compteur, date_debut, date_fin, consommation, montant_ttc, montant_avtx, montant_avtx_manuel, puissance_appelee, fichier_path, fichier_type, statut, position")
      .eq("project_id", id)
      .order("position", { ascending: true }),
    // Description CONFIRMÉE : superficie (intensités) + nb compteurs (avertissement US-38a).
    supabase
      .from("building_description")
      .select("superficie_brute_totale, superficie_brute_totale_etat, fields")
      .eq("project_id", id)
      .eq("statut", "confirme")
      .maybeSingle(),
  ]);

  const bf = buildingRow ? parseBuildingRow(buildingRow) : null;
  const superficiePi2 =
    bf && bf.superficie_brute_totale.etat === "valeur"
      ? parseNombreFr(bf.superficie_brute_totale.valeur)
      : null;
  const compteurs = bf ? compteursBatiment(bf) : { elec: null, gaz: null };
  const dj = (settings?.degres_jours ?? null) as
    | { annee: number | null; chauffage: (number | null)[]; climatisation: (number | null)[] }
    | null;

  return (
    <FacturesClient
      projectId={id}
      initialRows={(factures ?? []) as FactureRow[]}
      initialPcs={settings?.pouvoir_calorifique_mj_m3 ?? PCS_DEFAUT_MJ_M3}
      initialAnnee={settings?.annee_reference ?? null}
      initialTitre={settings?.titre_apercu ?? ""}
      initialS4={{
        intro: settings?.texte_s4_intro ?? "",
        s41: settings?.texte_s41_gaz ?? "",
        s42: settings?.texte_s42_elec ?? "",
        s43: settings?.texte_s43_bilan ?? "",
        titreGaz: settings?.titre_tableau_gaz ?? "",
        titreElec: settings?.titre_tableau_elec ?? "",
      }}
      initialDj={dj}
      initialFacteurs={{
        gaz: settings?.facteur_ges_gaz ?? null,
        gazSource: settings?.facteur_ges_gaz_source ?? "",
        elec: settings?.facteur_ges_elec ?? null,
        elecSource: settings?.facteur_ges_elec_source ?? "",
      }}
      initialS4Statut={settings?.s4_donnees_statut ?? "brouillon"}
      superficiePi2={superficiePi2}
      compteurs={compteurs}
    />
  );
}
