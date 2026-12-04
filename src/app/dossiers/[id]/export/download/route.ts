import { existsSync } from "node:fs";
import { createClient } from "@/lib/supabase/server";
import { buildingPhotos } from "@/lib/building";
import { buildReport, TEMPLATE_PATH } from "@/lib/docx/report";
import { chargerDonnees } from "@/lib/report/sourceSnapshot";
import { sourceHash, estPerime } from "@/lib/ai/sourceData";
import { section4Blocks } from "@/lib/docx/section4";
import { figuresSection4 } from "@/lib/docx/section4Figures";
import { chargerBilan } from "@/lib/report/bilanDossier";

export async function GET(
  _req: Request,
  { params }: RouteContext<"/dossiers/[id]/export/download">,
) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return new Response("Non autorisé", { status: 401 });

  if (!existsSync(TEMPLATE_PATH)) {
    return new Response(
      "Gabarit assets/report-template.docx manquant (voir Phase 2, étape gabarit).",
      { status: 503 },
    );
  }

  const { data: project } = await supabase
    .from("projects")
    .select("numero_projet, client_nom, client_adresse, type_service")
    .eq("id", id)
    .single();
  if (!project) return new Response("Dossier introuvable", { status: 404 });

  const { data: cards } = await supabase
    .from("equipment_cards")
    .select("*")
    .eq("project_id", id)
    .eq("statut", "confirme")
    .order("position", { ascending: true });

  // Description du bâtiment (Phase 4) : seulement si confirmée → sinon section vide.
  const { data: buildingRow } = await supabase
    .from("building_description")
    .select("*")
    .eq("project_id", id)
    .eq("statut", "confirme")
    .maybeSingle();

  let building = null;
  if (buildingRow) {
    const photos = [];
    for (const { path, titre } of buildingPhotos(buildingRow)) {
      const { data: blob } = await supabase.storage.from("equipment-photos").download(path);
      if (blob) photos.push({ data: Buffer.from(await blob.arrayBuffer()), titre: titre || null });
    }
    building = { row: buildingRow, photos };
  }

  // Photos (US-15) : téléchargées côté serveur depuis Storage, dans l'ordre, par fiche.
  const reportCards = await Promise.all(
    (cards ?? []).map(async (c) => {
      const { data: rows } = await supabase
        .from("card_photos")
        .select("storage_path, titre")
        .eq("card_id", c.id)
        .order("position", { ascending: true });
      const photos = [];
      for (const r of rows ?? []) {
        const { data: blob } = await supabase.storage
          .from("equipment-photos")
          .download(r.storage_path);
        if (blob)
          photos.push({ data: Buffer.from(await blob.arrayBuffer()), titre: r.titre });
      }
      return { titre: c.titre, intro: c.intro, row: c, photos };
    }),
  );

  // Sections rédigées confirmées (Phase 5). Type admin → zone/ordre du section_type ;
  // section « Autre » (sans section_type) → zone apres_fiches en fin, titre libre en Titre2.
  const { data: sectionRows } = await supabase
    .from("report_sections")
    .select("texte, titre, statut, source_hash_confirme, section_types(zone, ordre, titre)")
    .eq("project_id", id)
    .eq("statut", "confirme");

  // US-28 : une section confirmée mais périmée (donnée source modifiée depuis) bloque
  // l'export tant qu'elle n'est pas reconfirmée/régénérée.
  const hashCourant = sourceHash((await chargerDonnees(supabase, id)).donnees);
  const perimees = (sectionRows ?? [])
    .filter((r) => estPerime(r.statut, r.source_hash_confirme, hashCourant))
    .map((r) => {
      const st = r.section_types as unknown as { titre: string } | null;
      return st?.titre || r.titre?.trim() || "Section";
    });
  if (perimees.length > 0) {
    return new Response(
      `Export bloqué — données modifiées depuis la confirmation. Reconfirmez ou régénérez :\n- ${perimees.join("\n- ")}`,
      { status: 409 },
    );
  }

  let autreN = 0;
  const sections = (sectionRows ?? [])
    .filter((r) => r.texte.trim())
    .map((r) => {
      const st = r.section_types as unknown as { zone: string; ordre: number } | null;
      if (st) return { zone: st.zone, ordre: st.ordre, texte: r.texte };
      // Custom : préfixe le titre comme Titre2 (le texte n'en contient pas forcément).
      const titre = r.titre?.trim() || "Autre";
      return { zone: "apres_fiches", ordre: 1000 + autreN++, texte: `# ${titre}\n\n${r.texte}` };
    });

  // --- Section 4 « Référence énergétique » ---------------------------------
  // construireBilan (via chargerBilan) est la seule source du dérivé (R6) ; section4Blocks la
  // lit. Textes/titres du dossier à part. Texte 4.3 de repli = section confirmée « bilan ».
  const { data: es } = await supabase
    .from("energy_settings")
    .select(
      "titre_apercu, texte_s4_intro, texte_s41_gaz, texte_s42_elec, texte_s43_bilan, titre_tableau_gaz, titre_tableau_elec",
    )
    .eq("project_id", id)
    .maybeSingle();

  const { bilan, annee, dj, fournisseurs } = await chargerBilan(supabase, id);
  const figures = figuresSection4(bilan, dj);

  const bilanSection = (sectionRows ?? []).find(
    (r) => (r.section_types as unknown as { zone?: string } | null)?.zone === "bilan" && r.texte.trim(),
  )?.texte;

  const section4 = section4Blocks({
    bilan,
    annee,
    textes: {
      intro: es?.texte_s4_intro ?? "",
      s41: es?.texte_s41_gaz ?? "",
      s42: es?.texte_s42_elec ?? "",
      s43: es?.texte_s43_bilan ?? "",
    },
    titres: { gaz: es?.titre_tableau_gaz ?? "", elec: es?.titre_tableau_elec ?? "", bilan: es?.titre_apercu ?? "" },
    bilanSection,
    figures,
    fournisseurs,
  });

  const buffer = await buildReport(project, reportCards, building, sections, section4);
  const nom = `${project.numero_projet?.trim() || "rapport"}.docx`;

  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Content-Disposition": `attachment; filename="${nom}"`,
    },
  });
}
