import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { chargerDonnees } from "@/lib/report/sourceSnapshot";
import { sourceHash, estPerime } from "@/lib/ai/sourceData";
import { chargerBilan } from "@/lib/report/bilanDossier";
import { avertissements, bilanCoherence, coherenceCompteurs, coutUniteAberrant } from "@/lib/factures/coherence";

const MOIS = [
  "janvier","février","mars","avril","mai","juin",
  "juillet","août","septembre","octobre","novembre","décembre",
];

export const instant = false;

export default async function ExportPage({
  params,
}: PageProps<"/dossiers/[id]/export">) {
  await connection();
  const { id } = await params;
  const supabase = await createClient();

  const { data: cards } = await supabase
    .from("equipment_cards")
    .select("statut")
    .eq("project_id", id);

  const { data: building } = await supabase
    .from("building_description")
    .select("statut")
    .eq("project_id", id)
    .maybeSingle();

  const confirmees = cards?.filter((c) => c.statut === "confirme").length ?? 0;
  const brouillons = (cards?.length ?? 0) - confirmees;
  const descriptionConfirmee = building?.statut === "confirme";

  // US-28 : sections confirmées mais périmées → export bloqué.
  const { data: sectionRows } = await supabase
    .from("report_sections")
    .select("titre, statut, source_hash_confirme, section_types(titre)")
    .eq("project_id", id)
    .eq("statut", "confirme");
  const hashCourant = sourceHash((await chargerDonnees(supabase, id)).donnees);
  const perimees = (sectionRows ?? [])
    .filter((r) => estPerime(r.statut, r.source_hash_confirme, hashCourant))
    .map((r) => {
      const st = r.section_types as unknown as { titre: string } | null;
      return st?.titre || r.titre?.trim() || "Section";
    });
  const exportBloque = confirmees === 0 || perimees.length > 0;

  // Section 4 (non bloquant) : quels tableaux/figures sortent et pourquoi un manque.
  const {
    bilan, annee, brouillons: facturesBrouillon, dj, s4Confirme, facteursPresents,
    superficiePi2, fournisseurs, compteurs, facturesNorm,
  } = await chargerBilan(supabase, id);
  const moisList = (idx: number[]) => idx.map((i) => MOIS[i]).join(", ");
  const complet = !!bilan && bilan.gazComplet && bilan.elecComplet;
  const s4: string[] = [];
  if (annee == null) {
    s4.push("Aucune année de référence choisie — aucun tableau de la section 4 (les textes sortent quand même).");
  } else {
    s4.push(
      bilan?.gazComplet
        ? "Tableau gaz : complet — inclus."
        : `Tableau gaz : non généré (mois manquants : ${bilan ? moisList(bilan.gazMoisManquants) || "aucun" : "aucune facture"}).`,
    );
    s4.push(
      bilan?.elecComplet
        ? "Tableau électricité : complet — inclus."
        : `Tableau électricité : non généré (mois manquants : ${bilan ? moisList(bilan.elecMoisManquants) || "aucun" : "aucune facture"}).`,
    );
    s4.push(
      complet
        ? "Tableau bilan : complet — inclus."
        : "Tableau bilan : non généré (gaz et électricité doivent être complets).",
    );
    // Figures A/B/C : exigent le bloc DJ+facteurs confirmé + des DJ complets de la bonne année.
    const djPret = dj != null; // chargerBilan ne renvoie dj que si confirmé + année OK + complet
    const raisonDj = !s4Confirme
      ? "bloc « Degrés-jours et facteurs GES » non confirmé"
      : "degrés-jours incomplets ou année ≠ année de référence";
    s4.push(bilan?.gazComplet && djPret ? "Figure A (gaz + DJ) : incluse." : `Figure A : non générée (${bilan?.gazComplet ? raisonDj : "gaz incomplet"}).`);
    s4.push(bilan?.elecComplet && djPret ? "Figure B (élec + DJ) : incluse." : `Figure B : non générée (${bilan?.elecComplet ? raisonDj : "électricité incomplète"}).`);
    s4.push(complet && djPret ? "Figure C (énergie + DJ) : incluse." : `Figure C : non générée (${complet ? raisonDj : "bilan incomplet"}).`);
    s4.push(complet ? "Figures D et E (coûts / énergie) : incluses." : "Figures D et E : non générées (bilan incomplet).");
    // Tableau Coût moyen (bilan complet) et Ratio (+ facteurs confirmés + superficie).
    s4.push(complet ? "Tableau Coût moyen : inclus." : "Tableau Coût moyen : non généré (bilan incomplet).");
    s4.push(
      complet && facteursPresents && superficiePi2 != null
        ? "Tableau Ratio : inclus."
        : `Tableau Ratio : non généré (${!complet ? "bilan incomplet" : !facteursPresents ? "facteurs GES non confirmés" : "superficie absente de la description confirmée"}).`,
    );
    // Phrase de provenance (fournisseurs) : omise si l'un manque.
    if (!(fournisseurs.elec && fournisseurs.gaz))
      s4.push("Phrase de provenance (fournisseurs) : omise — renseignez les deux fournisseurs dans la description.");
    if (facturesBrouillon > 0)
      s4.push(`${facturesBrouillon} facture${facturesBrouillon > 1 ? "s" : ""} en brouillon — exclue${facturesBrouillon > 1 ? "s" : ""} des calculs.`);
  }

  // Avertissements de cohérence (non bloquants) : périodes + calcul défensif + US-38.
  const coherence =
    annee == null
      ? []
      : [
          ...avertissements(facturesNorm, annee),
          ...bilanCoherence(bilan),
          ...coherenceCompteurs(facturesNorm, compteurs),
          ...coutUniteAberrant(facturesNorm),
        ];

  return (
    <div className="flex max-w-xl flex-col gap-4">
      <h2 className="font-display text-lg font-bold text-navy">
        Export Word (.docx)
      </h2>

      {/* Checklist légère (la checklist complète = Phase 10). */}
      <ul className="flex flex-col gap-1.5 text-sm text-navy">
        <li className={descriptionConfirmee ? "" : "text-warning"}>
          {descriptionConfirmee
            ? "Description du bâtiment confirmée — incluse au rapport."
            : "Description du bâtiment non confirmée — section vide à l'export."}
        </li>
        <li>
          <span className="font-medium">{confirmees}</span> fiche
          {confirmees > 1 ? "s" : ""} confirmée{confirmees > 1 ? "s" : ""} —
          incluse{confirmees > 1 ? "s" : ""} au rapport.
        </li>
        {brouillons > 0 && (
          <li className="text-warning">
            {brouillons} fiche{brouillons > 1 ? "s" : ""} en brouillon — exclue
            {brouillons > 1 ? "s" : ""} de l&apos;export.
          </li>
        )}
        {perimees.length > 0 && (
          <li className="text-warning">
            Données modifiées depuis la confirmation — reconfirmez avant l&apos;export :{" "}
            {perimees.join(", ")}.
          </li>
        )}
      </ul>

      {/* Section 4 — état des tableaux (non bloquant : les textes/titres sortent toujours). */}
      <div className="flex flex-col gap-1.5">
        <h3 className="text-sm font-semibold text-navy">Section 4 — Référence énergétique</h3>
        <ul className="flex flex-col gap-1 text-sm text-navy">
          {s4.map((t, i) => (
            <li key={i} className={t.includes("non généré") || t.includes("Aucune") || t.includes("brouillon") ? "text-warning" : ""}>
              {t}
            </li>
          ))}
        </ul>
      </div>

      {coherence.length > 0 && (
        <div className="flex flex-col gap-1.5 rounded-md border border-warning bg-amber-tint px-4 py-3">
          <h3 className="text-sm font-semibold text-warning">Avertissements de cohérence (non bloquants)</h3>
          <ul className="list-disc pl-5 text-sm text-navy">
            {coherence.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        </div>
      )}

      <a
        href={`/dossiers/${id}/export/download`}
        className={`inline-flex h-11 w-fit items-center rounded-md px-4 text-sm font-medium ${
          exportBloque
            ? "pointer-events-none bg-n100 text-n500"
            : "bg-amber text-navy hover:bg-amber-hover"
        }`}
        aria-disabled={exportBloque}
      >
        Télécharger le .docx
      </a>
      {confirmees === 0 && (
        <p className="text-sm text-n500">
          Confirmez au moins une fiche pour exporter.
        </p>
      )}
    </div>
  );
}
