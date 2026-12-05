"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { analyseFacturePdf, type FactureProposition } from "@/lib/ai/generate";

const FICHIERS_BUCKET = "facture-fichiers";

// Valeurs d'une facture recopiées à la main (nombres/dates concrets, pas de 3-états).
export type FacturePayload = {
  source: "gaz" | "elec";
  numero_compteur: string | null;
  date_debut: string | null;
  date_fin: string | null;
  consommation: number | null;
  montant_ttc: number | null;
  montant_avtx: number | null;
  montant_avtx_manuel: boolean;
  puissance_appelee: number | null;
};

function factureUpdate(p: FacturePayload, statut: "brouillon" | "confirme") {
  return { ...p, statut, updated_at: new Date().toISOString() };
}

async function client() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return supabase;
}

// Colonnes relues par la liste inline (une par facture).
const COLS =
  "id, source, numero_compteur, date_debut, date_fin, consommation, montant_ttc, montant_avtx, montant_avtx_manuel, puissance_appelee, fichier_path, fichier_type, statut, position";

export type FactureRow = {
  id: string;
  source: string;
  numero_compteur: string | null;
  date_debut: string | null;
  date_fin: string | null;
  consommation: number | null;
  montant_ttc: number | null;
  montant_avtx: number | null;
  montant_avtx_manuel: boolean;
  puissance_appelee: number | null;
  fichier_path: string | null;
  fichier_type: string | null;
  statut: string;
  position: number;
};

// Ajoute une facture (saisie inline, pas de redirection) et renvoie la ligne créée.
// `prefill` : source/compteur/début proposés (p. ex. lendemain de la période précédente).
export async function createFacture(
  projectId: string,
  prefill?: { source?: "gaz" | "elec"; numero_compteur?: string | null; date_debut?: string | null },
): Promise<FactureRow> {
  const supabase = await client();
  const { data: last } = await supabase
    .from("factures")
    .select("position")
    .eq("project_id", projectId)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data, error } = await supabase
    .from("factures")
    .insert({
      project_id: projectId,
      position: (last?.position ?? -1) + 1,
      source: prefill?.source ?? "gaz",
      numero_compteur: prefill?.numero_compteur ?? null,
      date_debut: prefill?.date_debut ?? null,
    })
    .select(COLS)
    .single();
  if (error) throw error;

  revalidatePath(`/dossiers/${projectId}/factures`);
  return data as FactureRow;
}

// R1 : toute modification repasse la facture en brouillon.
export async function updateFacture(
  factureId: string,
  projectId: string,
  values: FacturePayload,
) {
  const supabase = await client();
  const { error } = await supabase
    .from("factures")
    .update(factureUpdate(values, "brouillon"))
    .eq("id", factureId);
  if (error) throw error;
  revalidatePath(`/dossiers/${projectId}/factures`);
}

// Confirme en écrivant valeurs + statut en un seul update (même garde que confirmCard).
export async function confirmFacture(
  factureId: string,
  projectId: string,
  values: FacturePayload,
) {
  const supabase = await client();
  const { error } = await supabase
    .from("factures")
    .update(factureUpdate(values, "confirme"))
    .eq("id", factureId);
  if (error) throw error;
  revalidatePath(`/dossiers/${projectId}/factures`);
}

export async function setStatut(
  factureId: string,
  projectId: string,
  statut: "brouillon" | "confirme",
) {
  const supabase = await client();
  const { error } = await supabase
    .from("factures")
    .update({ statut, updated_at: new Date().toISOString() })
    .eq("id", factureId);
  if (error) throw error;
  revalidatePath(`/dossiers/${projectId}/factures`);
}

// Déplace d'un cran (position = ordre d'apparition, R8 ; recalcul à l'affichage).
export async function moveFacture(
  factureId: string,
  projectId: string,
  direction: "up" | "down",
) {
  const supabase = await client();
  const { data: rows } = await supabase
    .from("factures")
    .select("id, position")
    .eq("project_id", projectId)
    .order("position", { ascending: true });
  if (!rows) return;
  const idx = rows.findIndex((r) => r.id === factureId);
  const swap = direction === "up" ? idx - 1 : idx + 1;
  if (idx < 0 || swap < 0 || swap >= rows.length) return;
  const a = rows[idx];
  const b = rows[swap];
  await supabase.from("factures").update({ position: b.position }).eq("id", a.id);
  await supabase.from("factures").update({ position: a.position }).eq("id", b.id);
  revalidatePath(`/dossiers/${projectId}/factures`);
}

// Fichier source (1 par facture) : upload fait côté client (Storage) ; ici on note
// le chemin + type. N'affecte pas le statut (image/PDF = source de recopie, pas calcul).
export async function setFichier(
  factureId: string,
  projectId: string,
  path: string,
  type: string,
) {
  const supabase = await client();
  const { error } = await supabase
    .from("factures")
    .update({ fichier_path: path, fichier_type: type })
    .eq("id", factureId);
  if (error) throw error;
  revalidatePath(`/dossiers/${projectId}/factures`);
}

export async function deleteFichier(
  factureId: string,
  projectId: string,
  path: string,
) {
  const supabase = await client();
  await supabase.storage.from(FICHIERS_BUCKET).remove([path]);
  const { error } = await supabase
    .from("factures")
    .update({ fichier_path: null, fichier_type: null })
    .eq("id", factureId);
  if (error) throw error;
  revalidatePath(`/dossiers/${projectId}/factures`);
}

// Phase 7b (US-54) : lecture assistée d'une facture PDF. Télécharge le PDF côté serveur,
// le fait transcrire par Claude, renvoie les propositions. N'écrit RIEN (transitoire, R5) :
// le formulaire pré-remplit un brouillon que l'humain vérifie et confirme.
export async function lireFacturePdf(
  factureId: string,
): Promise<{ ok: true; proposition: FactureProposition } | { ok: false; message: string }> {
  const supabase = await client();
  const { data: row } = await supabase
    .from("factures")
    .select("fichier_path, fichier_type")
    .eq("id", factureId)
    .maybeSingle();
  if (!row?.fichier_path || row.fichier_type !== "pdf")
    return { ok: false, message: "Aucun PDF à lire pour cette facture." };

  const { data: file, error } = await supabase.storage
    .from(FICHIERS_BUCKET)
    .download(row.fichier_path);
  if (error || !file) return { ok: false, message: "Téléchargement du PDF échoué." };

  const base64 = Buffer.from(await file.arrayBuffer()).toString("base64");
  return analyseFacturePdf(base64);
}

export async function deleteFacture(factureId: string, projectId: string) {
  const supabase = await client();
  const { error } = await supabase.from("factures").delete().eq("id", factureId);
  if (error) throw error;
  revalidatePath(`/dossiers/${projectId}/factures`);
}

// Réglages énergie du dossier (1 ligne, conflit project_id). PCS + année de référence.
export async function saveEnergySettings(
  projectId: string,
  values: { pouvoir_calorifique_mj_m3: number; annee_reference: number | null; titre_apercu: string | null },
) {
  const supabase = await client();
  const { error } = await supabase.from("energy_settings").upsert(
    { project_id: projectId, ...values, updated_at: new Date().toISOString() },
    { onConflict: "project_id" },
  );
  if (error) throw error;
  revalidatePath(`/dossiers/${projectId}/factures`);
}

// Section 4 : textes rédigés + titres de tableaux (gaz/élec). Upsert PARTIEL : n'écrit que
// ces colonnes → ne touche ni PCS ni année ni titre_apercu (PostgREST ne met à jour que les
// colonnes fournies on conflict). Champ vide → null (le défaut s'affiche/s'exporte alors).
export type Section4Texts = {
  intro: string;
  s41: string;
  s42: string;
  s43: string;
  titreGaz: string;
  titreElec: string;
};
// Renvoie le message d'erreur Supabase (au lieu de throw opaque) pour l'afficher EN CLAIR
// à l'écran (ex. colonne manquante tant que la migration n'est pas appliquée).
export async function saveSection4Texts(
  projectId: string,
  v: Section4Texts,
): Promise<{ error: string | null }> {
  const supabase = await client();
  const nz = (s: string) => (s.trim() ? s : null);
  const { error } = await supabase.from("energy_settings").upsert(
    {
      project_id: projectId,
      texte_s4_intro: nz(v.intro),
      texte_s41_gaz: nz(v.s41),
      texte_s42_elec: nz(v.s42),
      texte_s43_bilan: nz(v.s43),
      titre_tableau_gaz: nz(v.titreGaz),
      titre_tableau_elec: nz(v.titreElec),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "project_id" },
  );
  if (error) return { error: `${error.message}${error.code ? ` (${error.code})` : ""}` };
  revalidatePath(`/dossiers/${projectId}/factures`);
  return { error: null };
}

// Bloc « Degrés-jours et facteurs GES » (Phase 8, R1). Upsert PARTIEL (ne touche pas PCS/année/
// textes). Toute sauvegarde repasse le bloc en « brouillon » : le Word ne lit DJ/facteurs que
// confirmés. `degres_jours` = { annee, chauffage:(num|null)[12], climatisation:(num|null)[12] }.
export type S4Donnees = {
  degres_jours: { annee: number | null; chauffage: (number | null)[]; climatisation: (number | null)[] } | null;
  facteur_ges_gaz: number | null;
  facteur_ges_gaz_source: string | null;
  facteur_ges_elec: number | null;
  facteur_ges_elec_source: string | null;
};
export async function saveS4Donnees(projectId: string, v: S4Donnees): Promise<{ error: string | null }> {
  const supabase = await client();
  const { error } = await supabase.from("energy_settings").upsert(
    {
      project_id: projectId,
      degres_jours: v.degres_jours,
      facteur_ges_gaz: v.facteur_ges_gaz,
      facteur_ges_gaz_source: v.facteur_ges_gaz_source,
      facteur_ges_elec: v.facteur_ges_elec,
      facteur_ges_elec_source: v.facteur_ges_elec_source,
      s4_donnees_statut: "brouillon",
      updated_at: new Date().toISOString(),
    },
    { onConflict: "project_id" },
  );
  if (error) return { error: `${error.message}${error.code ? ` (${error.code})` : ""}` };
  revalidatePath(`/dossiers/${projectId}/factures`);
  return { error: null };
}

/** Confirme (ou rouvre) le bloc DJ+facteurs (R1). */
export async function setS4DonneesStatut(projectId: string, statut: "brouillon" | "confirme") {
  const supabase = await client();
  const { error } = await supabase.from("energy_settings").upsert(
    { project_id: projectId, s4_donnees_statut: statut, updated_at: new Date().toISOString() },
    { onConflict: "project_id" },
  );
  if (error) throw error;
  revalidatePath(`/dossiers/${projectId}/factures`);
}

// PCS seul (depuis le bloc gaz d'une facture). Upsert ciblé : n'écrit que la colonne PCS
// → ne touche pas annee_reference d'une ligne existante (PostgREST met à jour les seules
// colonnes fournies on conflict).
export async function savePcs(projectId: string, pcs: number) {
  const supabase = await client();
  const { error } = await supabase.from("energy_settings").upsert(
    { project_id: projectId, pouvoir_calorifique_mj_m3: pcs, updated_at: new Date().toISOString() },
    { onConflict: "project_id" },
  );
  if (error) throw error;
  revalidatePath(`/dossiers/${projectId}/factures`);
}
