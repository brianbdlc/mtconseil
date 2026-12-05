// Tests figures SVG (pures, chiffres FICTIFS). Vérifie structure, titres internes, légendes
// nettoyées, et l'anti-chevauchement des parts minuscules (99 %/1 %). Pas de rasterisation ici
// (voir scripts/render-docx.mjs pour le bout-en-bout Word + accents).

import assert from "node:assert";
import { figureA, figureC, figureD, figureE } from "./figures";
import { montantFr, nombreFr } from "@/lib/format";

const S12 = (v: number): (number | null)[] => Array.from({ length: 12 }, () => v);

// Figure A : titre interne, unité m³, les deux légendes DJ.
{
  const svg = figureA(S12(5000), S12(400), S12(100));
  assert.ok(svg.startsWith("<svg"), "A: SVG valide");
  assert.ok(svg.includes("Consommation de gaz naturel vs degrés-jours"), "A: titre interne");
  assert.ok(svg.includes("Degrés-jours chauffage (base 18 °C)"), "A: légende chauffage");
  assert.ok(svg.includes("Degrés-jours climatisation (base 18 °C)"), "A: légende climatisation");
  assert.ok(!svg.includes("NaN"), "A: pas de NaN");
}

// Figure C : barres empilées → légendes GJ par source.
{
  const svg = figureC(S12(1000), S12(500), S12(400), S12(80));
  assert.ok(svg.includes("Gaz naturel (GJ)") && svg.includes("Électricité (GJ)"), "C: légendes GJ");
  assert.ok(!svg.includes("NaN"), "C: pas de NaN");
}

// Figure D (anneau coûts) 99 %/1 % : les deux parts étiquetées, pas de NaN.
{
  const svg = figureD(99000, 1000); // élec 99 %, gaz 1 %
  assert.ok(svg.includes("99 %"), "D: part 99 % étiquetée");
  assert.ok(svg.includes("1 %"), "D: part 1 % étiquetée");
  assert.ok(svg.includes(montantFr(99000)) && svg.includes(montantFr(1000)), "D: montants étiquetés");
  assert.ok(!svg.includes("NaN"), "D: pas de NaN");
}

// Figure E (camembert énergie) : étiquettes GJ + %.
{
  const svg = figureE(2200, 800); // 73,3 % / 26,7 %
  assert.ok(svg.includes(`${nombreFr(2200)} GJ`) && svg.includes(`${nombreFr(800)} GJ`), "E: GJ étiquetés");
  assert.ok(svg.includes("%"), "E: pourcentages");
  assert.ok(!svg.includes("NaN"), "E: pas de NaN");
}

// Mois manquant (null) : ne casse pas, pas de NaN.
{
  const g = S12(5000);
  g[3] = null;
  const svg = figureA(g, S12(400), S12(100));
  assert.ok(!svg.includes("NaN"), "A manquant: pas de NaN");
}

console.log("figures.test.ts OK");
