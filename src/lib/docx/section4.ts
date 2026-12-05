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
  TabStopType,
  ImageRun,
  type IImageOptions,
  type IBorderOptions,
} from "docx";
import { nombreFr, montantFr } from "@/lib/format";
import {
  TITRE_TABLEAU_GAZ_DEFAUT,
  TITRE_TABLEAU_ELEC_DEFAUT,
  titreTableauBilanDefaut,
} from "@/lib/energyParams";
import type { Bilan, BilanMois, Cell } from "@/lib/factures/bilan";
import { imageSize } from "./imageSize";
import type { FiguresPng } from "./section4Figures";

const FONT = "Fira Sans";
const GREY = "D9D9D9";
const CONTENT_DXA = 9518; // largeur utile (cf. report.ts)
// Padding de cellule resserré pour les 3 grands tableaux (gaz/élec/bilan). Le défaut Word
// (~108 dxa L/R) ronge trop les colonnes étroites du bilan (12 colonnes) → mots/nombres
// coupés. ~30 dxa libère ~150 dxa par colonne sans que les valeurs touchent les filets.
const CELL_MARGINS = { top: 10, bottom: 10, left: 30, right: 30 };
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
function cellParas(
  lines: string[],
  o: { bold?: boolean; size: number; align?: (typeof AlignmentType)[keyof typeof AlignmentType] },
): Paragraph[] {
  return lines.map(
    (t) =>
      new Paragraph({
        alignment: o.align ?? AlignmentType.CENTER,
        spacing: { before: 10, after: 10, line: 200, lineRule: "auto" },
        children: [new TextRun({ text: t, bold: o.bold, font: FONT, size: o.size })],
      }),
  );
}

// Cellule « valeur … % » sur UNE ligne (valeur à gauche, % calé à droite via taquet de
// tabulation), sans trait interne — reproduit les colonnes Consommation/GES du tableau Ratio.
function pairParas(gauche: string, droite: string, o: { bold?: boolean; size: number; widthDxa: number }): Paragraph[] {
  return [
    new Paragraph({
      spacing: { before: 10, after: 10, line: 200, lineRule: "auto" },
      tabStops: [{ type: TabStopType.RIGHT, position: Math.max(400, o.widthDxa - 220) }],
      children: [
        new TextRun({ text: gauche, bold: o.bold, font: FONT, size: o.size }),
        new TextRun({ text: `\t${droite}`, bold: o.bold, font: FONT, size: o.size }),
      ],
    }),
  ];
}

type CellSpec = {
  text: string;
  span?: number;
  bold?: boolean;
  head?: boolean;
  align?: (typeof AlignmentType)[keyof typeof AlignmentType];
  pairRight?: string; // si défini : « text … pairRight » sur une ligne (valeur gauche, % droite)
};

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
        margins: CELL_MARGINS,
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
  // Largeurs rééquilibrées (somme = 9518) : plus de place aux colonnes au contenu long
  // (Mois « Septembre », Coût « 236 400,00 $ », kWh équiv.), moins à « jours »/« GJ ».
  const cols = [780, 440, 760, 1030, 700, 900, 880, 1030, 740, 880, 500, 878];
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

// --- Mini-tableaux 4.3.1 / 4.3.2 (petites grilles) ----------------------------------
// Grille simple : cadre noir, en-têtes gris, verticales internes grises, filets dorés
// horizontaux entre rangées de données. `head` sur une cellule = fond gris + gras.
// Comparé aux captures `docs/reference/tableau-cout-moyen.png` / `tableau-ratio.png` (non
// versionnées) : légendes, en-têtes, alignements et layout valeur+% alignés dessus.
// ponytail: largeurs dxa approximées ; ajuster si l'aperçu diffère des captures.
function miniTable(cols: number[], rows: CellSpec[][], size: number): Table {
  const C = cols.length;
  const R = rows.length;
  const trs = rows.map((cells, r) => {
    const isHeadRow = cells.every((c) => c.head);
    const top: IBorderOptions = r === 0 ? BLACK(12) : isHeadRow || rows[r - 1].every((c) => c.head) ? BLACK(8) : GOLD;
    const bottom: IBorderOptions = r === R - 1 ? BLACK(12) : GOLD;
    let col = 0;
    const tcs = cells.map((cell) => {
      const span = cell.span ?? 1;
      const left = col === 0 ? BLACK(12) : GRAY;
      const right = col + span >= C ? BLACK(12) : GRAY;
      const widthDxa = cols.slice(col, col + span).reduce((a, b) => a + b, 0);
      col += span;
      const bold = cell.bold ?? cell.head;
      const children =
        cell.pairRight !== undefined
          ? pairParas(cell.text, cell.pairRight, { bold, size, widthDxa })
          : cellParas(cell.text.split("\n"), { bold, size, align: cell.align });
      return new TableCell({
        columnSpan: span > 1 ? span : undefined,
        verticalAlign: VerticalAlign.CENTER,
        shading: cell.head ? { type: ShadingType.CLEAR, color: "auto", fill: GREY } : undefined,
        borders: { top, bottom, left, right },
        children,
      });
    });
    return new TableRow({ cantSplit: true, children: tcs });
  });
  return new Table({
    columnWidths: cols,
    width: { size: CONTENT_DXA, type: WidthType.DXA },
    layout: TableLayoutType.FIXED,
    alignment: AlignmentType.CENTER,
    rows: trs,
  });
}

// Formats dérivés (pleine précision en entrée, arrondi à l'affichage ; « manquant » défensif).
const unite = (v: Cell, u: string, dec = 0) => (v == null ? "manquant" : `${nombreFr(v, dec)} ${u}`);
const pctFr = (v: Cell, dec = 0) => (v == null ? "manquant" : `${nombreFr(v, dec)} %`);

// --- Tableau 4 « Coût moyen d'énergie » (sources en COLONNES) ------------------------
// Capture : 1re colonne (étiquettes) et ligne « Année » alignées à GAUCHE ; en-têtes de source
// et valeurs centrés.
function tableauCoutMoyen(b: Bilan): Table {
  const d = b.derive;
  const cols = [3518, 3000, 3000];
  const LEFT = AlignmentType.LEFT;
  const rows: CellSpec[][] = [
    [{ text: `Année ${b.annee}`, span: 3, head: true, align: LEFT }],
    [{ text: "Source", head: true, align: LEFT }, { text: "Électricité", head: true }, { text: "Gaz naturel", head: true }],
    [{ text: "Consommation annuelle", bold: true, align: LEFT }, { text: unite(b.total.elecKwh, "kWh") }, { text: unite(b.total.gazM3, "m³") }],
    [{ text: "Coût", bold: true, align: LEFT }, { text: cout(b.total.elecCout) }, { text: cout(b.total.gazCout) }],
    [{ text: "Coût moyen", bold: true, align: LEFT }, { text: unite(d.coutMoyenElec, "$/kWh", 3) }, { text: unite(d.coutMoyenGaz, "$/m³", 3) }],
  ];
  return miniTable(cols, rows, SIZE_T12);
}

// --- Tableau 5 « Ratio de consommation d'énergie » (+ bloc intensité) ----------------
// Capture : colonnes Consommation et GES = valeur (gauche) + % (droite) sur UNE ligne, sans
// trait interne (→ pairRight). En-tête GES « Gaz à effet de serre (GES) », unité « t CO₂ éq. »
// (normalisée de « T_CO2_équiv », Q11). Intensités sur superficie confirmée (m² = pi²×0,092903).
function tableauRatio(b: Bilan): Table {
  const d = b.derive;
  const cols = [2018, 2700, 2000, 2800];
  const gesCell = (t: Cell, p: Cell): CellSpec => ({ text: unite(t, "t CO₂ éq.", 1), pairRight: pctFr(p, 1) });
  const rows: CellSpec[][] = [
    [
      { text: "Source", head: true },
      { text: "Consommation", head: true },
      { text: "Coûts (av.tx)", head: true },
      { text: "Gaz à effet de serre (GES)", head: true },
    ],
    [
      { text: "Électricité", bold: true },
      { text: unite(b.total.elecKwh, "kWh"), pairRight: pctFr(d.pctEnergieElec) },
      { text: cout(b.total.elecCout) },
      gesCell(d.gesElecT, d.pctGesElec),
    ],
    [
      { text: "Gaz naturel", bold: true },
      { text: unite(b.total.gazM3, "m³"), pairRight: pctFr(d.pctEnergieGaz) },
      { text: cout(b.total.gazCout) },
      gesCell(d.gesGazT, d.pctGesGaz),
    ],
    [
      { text: "Énergie totale", bold: true },
      { text: unite(b.total.totGj, "GJ"), pairRight: "100 %" },
      { text: cout(b.total.totCout) },
      { text: unite(d.gesTotalT, "t CO₂ éq.", 1), pairRight: "100 %" },
    ],
    // Bloc intensité : pi² (ligne 1) puis m² (ligne 2) — unités mixtes comme le modèle.
    [
      { text: "Intensité", bold: true },
      { text: unite(d.energieKwhParPi2, "kWh/pi²", 1) },
      { text: unite(d.coutParPi2, "$/pi²", 1) },
      { text: unite(d.gesKgParPi2, "kg CO₂ éq./pi²", 1) },
    ],
    [
      { text: "Énergie totale", bold: true },
      { text: unite(d.energieGjParM2, "GJ/m²", 1) },
      { text: unite(d.coutParM2, "$/m²", 1) },
      { text: unite(d.gesKgParM2, "kg CO₂ éq./m²", 1) },
    ],
  ];
  return miniTable(cols, rows, SIZE_T12);
}

/** Tableau Ratio exportable : bilan complet + facteurs GES (⇒ gesTotalT) + superficie. */
function ratioDisponible(b: Bilan): boolean {
  return b.gazComplet && b.elecComplet && b.derive.gesTotalT != null && b.derive.superficiePi2 != null;
}

// --- Figures (légende TITREFIGURES « Figure N : » auto, au-dessus ; image ×2) --------
const FIG_W = 620; // px (≈ largeur utile)
function figureBlocks(legendeTexte: string, png: Buffer): Paragraph[] {
  const { w, h } = imageSize(png);
  const height = Math.round((FIG_W * h) / (w || FIG_W));
  return [
    new Paragraph({ style: "TITREFIGURES", keepNext: true, children: [new TextRun(legendeTexte)] }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      keepNext: true,
      children: [new ImageRun({ data: png, type: "png", transformation: { width: FIG_W, height } } as IImageOptions)],
    }),
  ];
}

// --- Phrases FIXES (Q5, codées en dur, non éditables ; chiffres de construireBilan) --
// Une annonce ne sort QUE si sa figure/son tableau sort. Formulations RELEVÉES du modèle
// (document.xml), avec corrections consignées (voir liste d'écarts PR) : annonces A/B « montre …
// durant la période de référence … » + ajout « et de climatisation » (les figures tracent les
// deux séries DJ) ; C et D n'ont AUCUNE annonce dans le modèle (figures sous leur seule légende).
const ANNONCE = {
  figA: "La figure suivante montre la consommation mensuelle de gaz naturel durant la période de référence ainsi que les degrés-jours de chauffage et de climatisation.",
  figB: "La figure suivante montre la consommation mensuelle d’électricité durant la période de référence ainsi que les degrés-jours de chauffage et de climatisation.",
  figE: "La figure suivante présente la répartition de la consommation d’énergie pour l’année de référence.",
  coutMoyen: "Ainsi, le tableau suivant montre le coût moyen (avant taxes) pour chaque source d’énergie durant l’année de référence :",
  ratio: "Voici les faits saillants de la consommation énergétique de l’ensemble du bâtiment au cours de la période de référence :",
  para431:
    "Pour l’électricité et le gaz naturel, le tarif a été calculé en prenant la moyenne de kWh ou m³ consommés, ainsi que le montant payé par le client avant taxes. Cette méthode permet d’obtenir un coût moyen reflétant les dépenses énergétiques réelles du client sur une période donnée.",
} as const;

// Élision « de/d' » selon l'initiale du nom (voyelle ou h → d'). Pour la phrase de provenance.
function deElide(nom: string): string {
  return /^[aeiouéèêàâîïôûùhAEIOUÉÈÊÀÂÎÏÔÛÙH]/.test(nom.trim()) ? `d’${nom.trim()}` : `de ${nom.trim()}`;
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
function titre3(texte: string): Paragraph {
  // 11 pt forcé comme les Titre3 générés (cf. report.ts).
  return new Paragraph({ style: "Titre3", children: [new TextRun({ text: texte, size: 22 })] });
}
/** Paragraphe de phrase fixe (style corps). */
function phrase(texte: string): Paragraph {
  return new Paragraph({ style: "Corpsdetexte", children: [new TextRun(texte)] });
}
function legende(texte: string): Paragraph {
  // TITRETABLES : « Tableau N : » auto (numérotation Word), au-dessus du tableau, non sécable.
  return new Paragraph({ style: "TITRETABLES", keepNext: true, children: [new TextRun(texte)] });
}

/**
 * Blocs de la section 4 dans l'ordre du modèle (Étape 0) :
 *   intro (+ provenance fournisseurs) →
 *   4.1 titre + texte → [tableau gaz] → [annonce + Fig A] →
 *   4.2 titre + texte → [tableau élec] → [annonce + Fig B] →
 *   4.3 titre + texte → [tableau bilan] → [annonce + Fig C] → [annonce + Fig D] →
 *   4.3.1 Titre3 « Tarifs d'énergie » : para fixe → [annonce + tableau Coût moyen] →
 *   4.3.2 Titre3 « Ratio… » : [para chiffré] → [annonce + tableau Ratio] → [annonce + Fig E].
 * Titres 4.x et 4.3.1/4.3.2 TOUJOURS présents (numérotation auto, R8). Un tableau/une figure
 * ne sort que si ses données sont complètes ; l'annonce qui l'introduit suit la même condition.
 * Texte 4.3 : rempli → exporté ; sinon → section confirmée « bilan » (`bilanSection`).
 */
export function section4Blocks(opts: {
  bilan: Bilan | null;
  annee: number | null;
  textes: S4Texts;
  titres: Partial<S4Titres>;
  bilanSection?: string;
  figures?: FiguresPng;
  fournisseurs?: { elec: string | null; gaz: string | null };
}): (Paragraph | Table)[] {
  const { bilan, annee, textes, titres } = opts;
  const fig = opts.figures ?? {};
  const complet = !!bilan && bilan.gazComplet && bilan.elecComplet;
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
  if (fig.A) {
    out.push(phrase(ANNONCE.figA));
    out.push(...figureBlocks("Consommation de gaz naturel et degrés-jours", fig.A));
  }

  // 4.2 Électricité
  out.push(titre2("Consommation électricité"));
  out.push(...texteParas(textes.s42));
  if (bilan?.elecComplet) {
    out.push(legende(titres.elec?.trim() || TITRE_TABLEAU_ELEC_DEFAUT));
    out.push(tableauElec(bilan));
  }
  if (fig.B) {
    out.push(phrase(ANNONCE.figB));
    out.push(...figureBlocks("Consommation annuelle électrique et degrés-jours", fig.B));
  }

  // 4.3 Bilan énergétique
  out.push(titre2("Bilan énergétique"));
  if (textes.s43.trim()) out.push(...texteParas(textes.s43));
  else if (opts.bilanSection?.trim()) out.push(...texteParas(opts.bilanSection, true));
  if (complet) {
    out.push(legende(titres.bilan?.trim() || titreTableauBilanDefaut(annee)));
    out.push(tableauBilan(bilan!));
  }
  // Figures C et D : AUCUNE annonce dans le modèle (sous leur seule légende).
  if (fig.C) out.push(...figureBlocks("Énergie totale consommée durant l’année de référence", fig.C));
  if (fig.D) out.push(...figureBlocks("Répartition des coûts énergétiques", fig.D));

  // 4.3.1 Tarifs d'énergie (coût moyen)
  out.push(titre3("Tarifs d’énergie"));
  out.push(phrase(ANNONCE.para431));
  if (complet) {
    out.push(phrase(ANNONCE.coutMoyen));
    out.push(legende("Coût moyen d’énergie"));
    out.push(tableauCoutMoyen(bilan!));
  }

  // 4.3.2 Ratio de consommation totale d'énergie
  out.push(titre3("Ratio de consommation totale d’énergie"));
  const f = opts.fournisseurs;
  if (complet) {
    const d = bilan!.derive;
    // Para chiffré (structure du modèle ; corrige « de de » et le total 78 % → résultat réel).
    out.push(
      phrase(
        `La consommation annuelle pour la période de référence (année ${annee}) a été de ${unite(bilan!.total.elecKwh, "kWh")} ` +
          `d’électricité, soit ${pctFr(d.pctEnergieElec)} de la consommation totale d’énergie, et de ${unite(bilan!.total.gazM3, "m³")} ` +
          `de gaz naturel, soit ${pctFr(d.pctEnergieGaz)}.`,
      ),
    );
    // Provenance (Q5) : phrase du modèle, seulement si les DEUX fournisseurs sont renseignés.
    if (f?.elec && f?.gaz)
      out.push(
        phrase(
          `Ces consommations normalisées sont basées sur les factures énergétiques ${deElide(f.elec)} et ${deElide(f.gaz)} respectivement.`,
        ),
      );
  }
  if (bilan && ratioDisponible(bilan)) {
    out.push(phrase(ANNONCE.ratio));
    out.push(legende("Ratio de consommation d’énergie"));
    out.push(tableauRatio(bilan));
  }
  if (fig.E) {
    out.push(phrase(ANNONCE.figE));
    out.push(...figureBlocks("Répartition d’énergie pour l’année de référence", fig.E));
  }

  return out;
}
