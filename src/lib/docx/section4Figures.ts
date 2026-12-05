// Figures A–E de la section 4 : du Bilan (+ degrés-jours) aux PNG — SERVEUR UNIQUEMENT (importe
// la rasterisation resvg). Applique le GATING de complétude (une figure ne sort que si ses
// entrées sont disponibles) ; section4.ts insère les buffers présents. Séparé de section4.ts
// pour garder l'assemblage docx indépendant de resvg.

import { figureA, figureB, figureC, figureD, figureE } from "@/lib/charts/figures";
import { svgToPng } from "@/lib/charts/render";
import type { Bilan, Cell } from "@/lib/factures/bilan";

/** Degrés-jours base 18 °C d'un dossier (12 mois chacun). null = non fournis/non confirmés. */
export type DegresJours = { chauffage: Cell[]; climatisation: Cell[]; annee: number } | null;

export type FiguresPng = { A?: Buffer; B?: Buffer; C?: Buffer; D?: Buffer; E?: Buffer };

const col = (b: Bilan, k: keyof Bilan["mois"][number]): Cell[] => b.mois.map((m) => m[k] as Cell);

/** DJ exploitables pour les figures A/B/C : confirmés (fournis), année = année du bilan, et les
 *  24 valeurs présentes (une figure « incomplète » ne sort pas — gating Export). */
function djComplet(dj: DegresJours, annee: number): dj is NonNullable<DegresJours> {
  return (
    dj != null &&
    dj.annee === annee &&
    dj.chauffage.length === 12 &&
    dj.climatisation.length === 12 &&
    dj.chauffage.every((v) => v != null) &&
    dj.climatisation.every((v) => v != null)
  );
}

/**
 * Figures présentes selon les données. A/B/C exigent des DJ complets de la bonne année ;
 * D/E (coûts/énergie) exigent un bilan gaz+élec complet. Rasterise seulement celles retenues.
 */
export function figuresSection4(bilan: Bilan | null, dj: DegresJours): FiguresPng {
  if (!bilan) return {};
  const out: FiguresPng = {};
  const djOk = djComplet(dj, bilan.annee);
  const bilanComplet = bilan.gazComplet && bilan.elecComplet;

  if (bilan.gazComplet && djOk)
    out.A = svgToPng(figureA(col(bilan, "gazM3"), dj!.chauffage, dj!.climatisation));
  if (bilan.elecComplet && djOk)
    out.B = svgToPng(figureB(col(bilan, "elecKwh"), dj!.chauffage, dj!.climatisation));
  if (bilanComplet && djOk)
    out.C = svgToPng(figureC(col(bilan, "gazGj"), col(bilan, "elecGj"), dj!.chauffage, dj!.climatisation));
  if (bilanComplet && bilan.total.elecCout != null && bilan.total.gazCout != null)
    out.D = svgToPng(figureD(bilan.total.elecCout, bilan.total.gazCout));
  if (bilanComplet && bilan.total.gazGj != null && bilan.total.elecGj != null)
    out.E = svgToPng(figureE(bilan.total.gazGj, bilan.total.elecGj));
  return out;
}
