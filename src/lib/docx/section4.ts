// Section 4 « Référence énergétique » du Word — SERVEUR UNIQUEMENT. Textes rédigés à la
// main + 3 vrais tableaux Word (gaz, électricité, bilan) lisant `construireBilan` (R6 :
// aucun recalcul ici). Structure, en-têtes et colonnes relevés dans le modèle MT Conseil
// (tableaux collés en images EMF ; en-têtes lus dans les records texte des EMF). Le modèle
// contient des erreurs qu'on NE reproduit PAS : total de 367 jours, mois mal nommés et GJ à
// décimales variables au tableau 3 → ici jours civils exacts, mois dans l'ordre, GJ entiers.
//
// Apparence : les largeurs dxa exactes ne sont pas lisibles dans le modèle (images) → valeurs
// proportionnelles, à confirmer par comparaison visuelle (voir scripts/render-docx.mjs).
// ponytail: largeurs approximées ; ajuster si l'aperçu diffère des captures de Brian.

import {
  Paragraph,
  TextRun,
  Table,
  TableRow,
  TableCell,
  WidthType,
  AlignmentType,
  BorderStyle,
  ShadingType,
  VerticalAlign,
  TableLayoutType,
  type IBorderOptions,
} from "docx";
import { nombreFr, montantFr } from "@/lib/format";
import {
  TITRE_TABLEAU_GAZ_DEFAUT,
  TITRE_TABLEAU_ELEC_DEFAUT,
  titreTableauBilanDefaut,
} from "@/lib/energyParams";
import type { Bilan, BilanMois, Cell } from "@/lib/factures/bilan";

const FONT = "Fira Sans";
const GREY = "D9D9D9";
const CONTENT_DXA = 9518; // largeur utile (cf. report.ts)
const NBSP = " ";

const MOIS = [
  "Janvier","Février","Mars","Avril","Mai","Juin",
  "Juillet","Août","Septembre","Octobre","Novembre","Décembre",
];

// --- Bordures (§8.5) --------------------------------------------------------
const BLACK = (sz: number): IBorderOptions => ({ style: BorderStyle.SINGLE, size: sz, color: "000000" });
const GOLD: IBorderOptions = { style: BorderStyle.SINGLE, size: 8, color: "F5C342" };
const GRAY: IBorderOptions = { style: BorderStyle.SINGLE, size: 12, color: "E0E0E0" };

// Ligne horizontale SOUS la rangée r (= ligne AU-DESSUS de r+1). Même valeur des deux côtés.
// r0 super-en-tête, r1 en-têtes, r2..r13 mois (gold entre mois), r13 dernier mois, r14 total.
function ligneSous(r: number, nbLignes: number): IBorderOptions {
  if (r <= 1) return BLACK(8); // sous super-en-tête et sous en-têtes
  if (r === nbLignes - 1) return BLACK(12); // sous le Total (bordure extérieure basse)
  if (r === nbLignes - 2) return BLACK(8); // sous le dernier mois (avant Total)
  return GOLD; // entre deux mois
}

// --- Cellules ---------------------------------------------------------------
function cellParas(lines: string[], o: { bold?: boolean; size: number }): Paragraph[] {
  return lines.map(
    (t) =>
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 10, after: 10, line: 200, lineRule: "auto" },
        children: [new TextRun({ text: t, bold: o.bold, font: FONT, size: o.size })],
      }),
  );
}

type CellSpec = { text: string; span?: number; bold?: boolean; head?: boolean };

export type S4Texts = {
  intro: string;
  s41: string;
  s42: string;
  s43: string;
};
export type S4Titres = { gaz: string; elec: string; bilan: string };

// Construit un des trois tableaux. `cols` = largeurs dxa (somme = CONTENT_DXA).
// `blackAfter` = index de colonnes dont la verticale DROITE est noire (après « jours », entre
// blocs). Les autres verticales internes sont grises ; le cadre extérieur est noir sz 12.
function s4Table(cols: number[], blackAfter: Set<number>, rows: CellSpec[][], size: number): Table {
  const C = cols.length;
  const R = rows.length;
  const vertDroite = (c: number): IBorderOptions =>
    c === C - 1 ? BLACK(12) : blackAfter.has(c) ? BLACK(12) : GRAY;

  const trs = rows.map((cells, r) => {
    const top = r === 0 ? BLACK(12) : ligneSous(r - 1, R);
    const bottom = ligneSous(r, R);
    let col = 0; // index de colonne de départ de la cellule courante
    const tcs = cells.map((cell) => {
      const span = cell.span ?? 1;
      const left = col === 0 ? BLACK(12) : vertDroite(col - 1);
      const right = vertDroite(col + span - 1);
      col += span;
      return new TableCell({
        columnSpan: span > 1 ? span : undefined,
        verticalAlign: VerticalAlign.CENTER,
        shading: cell.head ? { type: ShadingType.CLEAR, color: "auto", fill: GREY } : undefined,
        borders: { top, bottom, left, right },
        children: cellParas(cell.text.split("\n"), { bold: cell.bold ?? cell.head, size }),
      });
    });
    return new TableRow({ cantSplit: true, children: tcs }); // non sécable (§8.5)
  });

  return new Table({
    columnWidths: cols,
    width: { size: CONTENT_DXA, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    alignment: AlignmentType.CENTER,
    rows: trs,
  });
}

// Formats de cellule (§8.4). Les tableaux ne sont générés que si complets → valeurs non nulles,
// mais on reste défensif (« manquant » ne devrait jamais s'afficher).
const ent = (v: Cell) => (v == null ? "manquant" : nombreFr(v, 0));
const cout = (v: Cell) => (v == null ? "manquant" : montantFr(v)); // 2 décimales + « $ »
const coutTot = (v: Cell) => (v == null ? "manquant" : `${nombreFr(v, 0)}${NBSP}$`); // entier + « $ »

const SIZE_T12 = 16; // 8 pt
const SIZE_T3 = 13; // 6,5 pt

// --- Tableau 1 (gaz) : Mois | jours | m³ | Coût (av.tx) | GN (GJ) | kWh_équiv. -----
function tableauGaz(b: Bilan): Table {
  const cols = [1400, 900, 1500, 2100, 1400, 2218];
  const head1: CellSpec[] = [
    { text: `Année ${b.annee}`, span: 2, head: true },
    { text: "Gaz naturel", span: 4, head: true },
  ];
  const head2: CellSpec[] = ["Mois", "jours", "m³", "Coût (av.tx)", "GN (GJ)", "kWh_équiv."].map(
    (t) => ({ text: t, head: true }),
  );
  const ligne = (label: string, m: BilanMois): CellSpec[] => [
    { text: label },
    { text: ent(m.jours) },
    { text: ent(m.gazM3) },
    { text: cout(m.gazCout) },
    { text: ent(m.gazGj) },
    { text: ent(m.gazKwh) },
  ];
  const rows: CellSpec[][] = [head1, head2];
  b.mois.forEach((m, i) => rows.push(ligne(MOIS[i], m)));
  rows.push(ligne("Total", b.total).map((c, i) => (i === 0 ? { ...c, bold: true } : c)));
  return s4Table(cols, new Set([1]), rows, SIZE_T12);
}

// --- Tableau 2 (élec) : Mois | jours | kWh | Coût (av.tx) | ÉLE (GJ) ----------------
function tableauElec(b: Bilan): Table {
  const cols = [1600, 1000, 2300, 2600, 2018];
  const head1: CellSpec[] = [
    { text: `Année ${b.annee}`, span: 2, head: true },
    { text: "Électricité", span: 3, head: true },
  ];
  const head2: CellSpec[] = ["Mois", "jours", "kWh", "Coût (av.tx)", "ÉLE (GJ)"].map((t) => ({
    text: t,
    head: true,
  }));
  const ligne = (label: string, m: BilanMois): CellSpec[] => [
    { text: label },
    { text: ent(m.jours) },
    { text: ent(m.elecKwh) },
    { text: cout(m.elecCout) },
    { text: ent(m.elecGj) },
  ];
  const rows: CellSpec[][] = [head1, head2];
  b.mois.forEach((m, i) => rows.push(ligne(MOIS[i], m)));
  rows.push(ligne("Total", b.total).map((c, i) => (i === 0 ? { ...c, bold: true } : c)));
  return s4Table(cols, new Set([1]), rows, SIZE_T12);
}

// --- Tableau 3 (bilan) : gaz + élec + total (12 colonnes) ---------------------------
function tableauBilan(b: Bilan): Table {
  const cols = [760, 520, 820, 980, 760, 900, 900, 980, 760, 900, 560, 678];
  const head1: CellSpec[] = [
    { text: `Année ${b.annee}`, span: 2, head: true },
    { text: "Gaz naturel", span: 4, head: true },
    { text: "Électricité", span: 3, head: true },
    { text: "Total", span: 3, head: true },
  ];
  const head2: CellSpec[] = [
    "Mois","jours","m³","Coût (av.tx)","GN (GJ)","kWh_équiv.",
    "kWh","Coût (av.tx)","ÉLE (GJ)","kWh","GJ","Coût totaux",
  ].map((t) => ({ text: t, head: true }));
  const ligne = (label: string, m: BilanMois): CellSpec[] => [
    { text: label },
    { text: ent(m.jours) },
    { text: ent(m.gazM3) },
    { text: cout(m.gazCout) },
    { text: ent(m.gazGj) },
    { text: ent(m.gazKwh) },
    { text: ent(m.elecKwh) },
    { text: cout(m.elecCout) },
    { text: ent(m.elecGj) },
    { text: ent(m.totKwh) },
    { text: ent(m.totGj) },
    { text: coutTot(m.totCout) },
  ];
  const rows: CellSpec[][] = [head1, head2];
  b.mois.forEach((m, i) => rows.push(ligne(MOIS[i], m)));
  rows.push(ligne("Total", b.total).map((c, i) => (i === 0 ? { ...c, bold: true } : c)));
  // Verticales noires après « jours » (1) et entre les blocs gaz|élec (5) et élec|total (8).
  return s4Table(cols, new Set([1, 5, 8]), rows, SIZE_T3);
}

// --- Textes (Corpsdetexte, une ligne = un paragraphe ; « - » → puce) ----------------
function puce(texte: string): Paragraph {
  return new Paragraph({
    style: "Corpsdetexte",
    indent: { left: 360, hanging: 180 },
    children: [new TextRun(`•  ${texte}`)],
  });
}
function texteParas(texte: string, boldHash = false): Paragraph[] {
  const out: Paragraph[] = [];
  for (const raw of texte.split("\n")) {
    const t = raw.trim();
    if (!t) continue;
    if (t.startsWith("- ")) out.push(puce(t.slice(2).trim()));
    else if (boldHash && /^#+\s/.test(t))
      // Fallback « Analyse du bilan » : « # » → paragraphe GRAS (pas Titre2, pour ne pas
      // décaler la numérotation 4.x).
      out.push(new Paragraph({ style: "Corpsdetexte", children: [new TextRun({ text: t.replace(/^#+\s*/, ""), bold: true })] }));
    else out.push(new Paragraph({ style: "Corpsdetexte", children: [new TextRun(t)] }));
  }
  return out;
}

function titre2(texte: string): Paragraph {
  return new Paragraph({ style: "Titre2", children: [new TextRun(texte)] });
}
function legende(texte: string): Paragraph {
  // TITRETABLES : « Tableau N : » auto (numérotation Word), au-dessus du tableau, non sécable.
  return new Paragraph({ style: "TITRETABLES", keepNext: true, children: [new TextRun(texte)] });
}

/**
 * Blocs de la section 4 dans l'ordre §8.2 : intro → 4.1 (titre + texte + légende + tableau gaz)
 * → 4.2 (élec) → 4.3 (bilan). Les titres 4.1–4.3 sont TOUJOURS présents (numérotation auto).
 * Un tableau n'est généré (avec sa légende) que si sa source est complète (§8.6) ; les titres
 * et textes restent dans tous les cas. Texte 4.3 : rempli → exporté ; sinon → section
 * confirmée « bilan » (`bilanSection`), jamais les deux.
 */
export function section4Blocks(opts: {
  bilan: Bilan | null;
  annee: number | null;
  textes: S4Texts;
  titres: Partial<S4Titres>;
  bilanSection?: string;
}): (Paragraph | Table)[] {
  const { bilan, annee, textes, titres } = opts;
  const out: (Paragraph | Table)[] = [];

  // Intro (sous le Titre1 « Référence énergétique », pas de Titre2).
  out.push(...texteParas(textes.intro));

  // 4.1 Gaz
  out.push(titre2("Consommation gaz naturel"));
  out.push(...texteParas(textes.s41));
  if (bilan?.gazComplet) {
    out.push(legende(titres.gaz?.trim() || TITRE_TABLEAU_GAZ_DEFAUT));
    out.push(tableauGaz(bilan));
  }

  // 4.2 Électricité
  out.push(titre2("Consommation électricité"));
  out.push(...texteParas(textes.s42));
  if (bilan?.elecComplet) {
    out.push(legende(titres.elec?.trim() || TITRE_TABLEAU_ELEC_DEFAUT));
    out.push(tableauElec(bilan));
  }

  // 4.3 Bilan énergétique
  out.push(titre2("Bilan énergétique"));
  if (textes.s43.trim()) out.push(...texteParas(textes.s43));
  else if (opts.bilanSection?.trim()) out.push(...texteParas(opts.bilanSection, true));
  if (bilan?.gazComplet && bilan.elecComplet) {
    out.push(legende(titres.bilan?.trim() || titreTableauBilanDefaut(annee)));
    out.push(tableauBilan(bilan));
  }

  return out;
}
