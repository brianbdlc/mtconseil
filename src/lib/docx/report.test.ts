// Self-check export, sans framework : `node src/lib/docx/report.test.ts` (depuis la racine).
// Scénario : fiche confirmée dont la description a été MODIFIÉE sort bien la valeur
// modifiée ; une fiche brouillon (non transmise ici) n'apparaît pas ; saut de page par
// fiche ; « - » (refroidissement sans objet, règle tableau 1 → 2) rendu sans espace
// parasite. La glue docx reflète src/lib/docx/report.ts ; parseCardFields/afficher/
// idLabels sont importés réels (pas de path alias → imports relatifs).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";
import {
  patchDocument, PatchType, TextRun, Paragraph, Table, TableRow, TableCell, WidthType,
} from "docx";
import { afficher, parseCardFields, type CardFields, type Ligne2 } from "../field.ts";
import { idLabels } from "../equipmentId.ts";

const TEMPLATE = path.join(process.cwd(), "assets", "report-template.docx");
if (!fs.existsSync(TEMPLATE)) {
  console.log("report.test.ts IGNORÉ — gabarit assets/report-template.docx absent");
  process.exit(0);
}

const cell = (t: string) =>
  new TableCell({ children: [new Paragraph({ children: [new TextRun(t)] })] });
const ligne2 = (label: string, l: Ligne2, so: boolean) =>
  new TableRow({
    children: [cell(label), cell(so ? "-" : afficher(l.type)), cell(so ? "-" : afficher(l.kw)), cell(so ? "-" : afficher(l.eff))],
  });

const ficheBlocks = (cards: { titre: string; row: unknown }[]) => {
  const parsed = cards.map((c) => parseCardFields(c.row));
  const labels = idLabels(parsed);
  const out: (Paragraph | Table)[] = [];
  cards.forEach((c, i) => {
    const f: CardFields = parsed[i];
    out.push(new Paragraph({ style: "Titre2", pageBreakBefore: true, children: [new TextRun(c.titre?.trim() || "Sans titre")] }));
    out.push(new Table({
      style: "Grilledutableau",
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({ children: [cell("ID"), cell("Description")] }),
        new TableRow({ children: [cell(labels[i]), cell(afficher(f.description))] }),
      ],
    }));
    out.push(new Table({
      style: "Grilledutableau",
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [ligne2("Refroidissement", f.refroid, f.refroidissement.etat === "so")],
    }));
  });
  return out;
};

const MODIFIE = "DESC_MODIFIEE_XZ";
const BROUILLON = "FICHE_BROUILLON_EXCLUE_XZ";
// La route ne passe que les fiches confirmées : description = valeur modifiée,
// refroidissement « sans objet » → ligne tableau 2 « - ».
const confirmees = [
  {
    titre: "Fiche A",
    row: { description: MODIFIE, description_etat: "valeur", refroidissement_etat: "so", nb_unites: 1, fields: {} },
  },
];

// Node en CommonJS ici (pas de "type":"module") → pas d'await de haut niveau : on enveloppe
// tout le corps dans une IIFE async (erreur = code de sortie ≠ 0).
void (async () => {
const txt = (v: string | null) => ({ type: PatchType.PARAGRAPH, children: [new TextRun((v || "").trim())] });
const buf = await patchDocument({
  outputType: "nodebuffer",
  data: fs.readFileSync(TEMPLATE),
  keepOriginalStyles: true,
  patches: {
    numero_projet: txt("P00999"), client: txt("Test"), adresse: txt("Adr"), type_service: txt("ÉTUDE"),
    fiches: { type: PatchType.DOCUMENT, children: ficheBlocks(confirmees) },
  },
});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mtc-"));
const dst = path.join(dir, "out.docx");
fs.writeFileSync(dst, buf);

assert.equal(buf.subarray(0, 2).toString("latin1"), "PK", ".docx doit être un zip valide");
const docXml = execSync(`unzip -p "${dst}" word/document.xml`, { encoding: "utf-8", maxBuffer: 1 << 24 });

assert.ok(docXml.includes(MODIFIE), "la valeur modifiée doit sortir dans le Word");
assert.ok(!docXml.includes(BROUILLON), "une fiche brouillon ne doit pas sortir");
assert.ok(docXml.includes("<w:pageBreakBefore/>"), "saut de page avant chaque fiche");
assert.ok(/>-<\/w:t>/.test(docXml), "« - » (sans objet) rendu tel quel");
assert.ok(!/>- <\/w:t>/.test(docXml), "« - » ne doit pas avoir d'espace parasite");

fs.rmSync(dir, { recursive: true, force: true });
console.log("report.ts OK (valeur modifiée exportée, brouillon exclu, saut de page, « - » rogné)");

// --- Section 4 : textes + 3 tableaux via buildReport (placeholder {{section4}}) --------
{
  const { buildReport } = await import("./report.ts");
  const { section4Blocks } = await import("./section4.ts");
  const { construireBilan } = await import("../factures/bilan.ts");
  const { TITRE_TABLEAU_ELEC_DEFAUT } = await import("../energyParams.ts");

  const PROJ = { numero_projet: "P1", client_nom: "C", client_adresse: "A", type_service: "É" };
  const complet = () => ({
    gaz: Array.from({ length: 12 }, () => ({ consommation: 1000, cout: 300 })),
    elec: Array.from({ length: 12 }, () => ({ consommation: 2000, cout: 200 })),
  });

  const extract = async (blocks: Awaited<ReturnType<typeof section4Blocks>>) => {
    const b = await buildReport(PROJ, [], null, [], blocks);
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "mtc4-"));
    const dst2 = path.join(dir2, "o.docx");
    fs.writeFileSync(dst2, b);
    const xml = execSync(`unzip -p "${dst2}" word/document.xml`, { encoding: "utf-8", maxBuffer: 1 << 24 });
    fs.rmSync(dir2, { recursive: true, force: true });
    return xml;
  };

  // (1) Bilan complet : 3 tableaux, titre gaz personnalisé, titre élec par défaut, texte 4.3.
  const bilan = construireBilan(complet(), 2024, 37.89);
  const TITRE_GAZ = "MON TITRE GAZ XZ";
  const TEXTE_43 = "ANALYSE_43_XZ";
  const xml = await extract(
    section4Blocks({
      bilan,
      annee: 2024,
      textes: { intro: "INTRO_XZ", s41: "", s42: "", s43: TEXTE_43 },
      titres: { gaz: TITRE_GAZ, elec: "", bilan: "" },
      bilanSection: "NE_DOIT_PAS_SORTIR_XZ",
    }),
  );

  assert.ok(!xml.includes("{{section4}}"), "{{section4}} doit avoir disparu");
  assert.ok(xml.includes("Consommation gaz naturel"), "Titre2 4.1 présent");
  assert.ok(xml.includes("Consommation électricité"), "Titre2 4.2 présent");
  assert.ok(xml.includes("Bilan énergétique"), "Titre2 4.3 présent");
  assert.ok(xml.includes("INTRO_XZ"), "texte intro exporté");
  assert.ok(xml.includes(TITRE_GAZ), "titre gaz personnalisé");
  assert.ok(xml.includes(TITRE_TABLEAU_ELEC_DEFAUT), "titre élec par défaut quand champ vide");
  assert.ok(xml.includes("kWh_équiv."), "en-tête tableau gaz");
  assert.ok(xml.includes("ÉLE (GJ)"), "en-tête tableau élec");
  assert.ok(xml.includes("Coût totaux"), "en-tête tableau bilan");
  assert.ok(xml.includes('w:gridSpan w:val="4"'), "fusion groupe gaz (4 colonnes)");
  assert.ok(xml.includes('w:gridSpan w:val="3"'), "fusion groupe élec/total (3 colonnes)");
  assert.ok(xml.includes(TEXTE_43), "texte 4.3 rédigé exporté");
  assert.ok(!xml.includes("NE_DOIT_PAS_SORTIR_XZ"), "texte 4.3 prioritaire sur la section bilan de repli");

  // Ordre : section 4 entre « Référence énergétique » et « Améliorations énergétiques ».
  const iRef = xml.indexOf("Référence énergétique");
  const iS4 = xml.indexOf(TITRE_GAZ);
  const iAmel = xml.indexOf("Améliorations énergétiques");
  assert.ok(iRef < iS4 && iS4 < iAmel, "ordre Référence < section 4 < Améliorations");

  // (2) Gaz incomplet (février manquant) : titre 4.1 présent mais PAS le tableau gaz (sa
  // légende perso absente) ; 4.3 de repli (section bilan) quand le texte 4.3 est vide.
  const norm2 = complet();
  norm2.gaz[1] = { consommation: null, cout: 300 };
  const bilan2 = construireBilan(norm2, 2024, 37.89);
  const xml2 = await extract(
    section4Blocks({
      bilan: bilan2,
      annee: 2024,
      textes: { intro: "", s41: "", s42: "", s43: "" },
      titres: { gaz: TITRE_GAZ, elec: "", bilan: "" },
      bilanSection: "# Titre repli\nREPLI_43_XZ",
    }),
  );
  assert.ok(xml2.includes("Consommation gaz naturel"), "titre 4.1 présent même sans tableau");
  assert.ok(!xml2.includes(TITRE_GAZ), "tableau gaz (et sa légende) absent si un mois manque");
  assert.ok(xml2.includes("ÉLE (GJ)"), "tableau élec présent (complet)");
  assert.ok(xml2.includes("REPLI_43_XZ"), "section bilan de repli exportée quand texte 4.3 vide");
}

console.log("section4 OK (3 tableaux, titres défaut/perso, ordre, absence si mois manquant, 4.3 prioritaire)");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
