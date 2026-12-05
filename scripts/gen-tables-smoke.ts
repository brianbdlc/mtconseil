// CHECKPOINT étape 6 : rend SEULEMENT les tableaux Coût moyen + Ratio (chiffres fictifs) en
// grand, pour vérification lisible. `npx tsx scripts/gen-tables-smoke.ts && node scripts/render-tables.mjs`
import fs from "node:fs";
import { Document, Packer } from "docx";
import { section4Blocks } from "@/lib/docx/section4";
import { construireBilan } from "@/lib/factures/bilan";
import type { Normalisation } from "@/lib/factures/normalize";
import { PCS_DEFAUT_MJ_M3 } from "@/lib/energyParams";

const GAZ_M3 = [62000, 57000, 56000, 48000, 43000, 37000, 39000, 39000, 40000, 47000, 55000, 61000];
const GAZ_COUT = [21700, 19900, 18300, 13400, 11600, 10000, 10800, 10700, 11000, 13100, 21600, 23300];
const ELEC_KWH = [207000, 189000, 192000, 188000, 200000, 210000, 230000, 235000, 209000, 194000, 198000, 214000];
const ELEC_COUT = [18700, 17200, 17700, 17700, 19500, 20400, 22300, 23000, 21000, 19500, 19200, 20200];
const norm: Normalisation = {
  gaz: GAZ_M3.map((m, i) => ({ consommation: m, cout: GAZ_COUT[i] })),
  elec: ELEC_KWH.map((k, i) => ({ consommation: k, cout: ELEC_COUT[i] })),
};
const bilan = construireBilan(norm, 2024, PCS_DEFAUT_MJ_M3, {
  facteurGesGaz: 1.887,
  facteurGesElec: 0.0012,
  superficiePi2: 74134,
});

const blocks = section4Blocks({
  bilan,
  annee: 2024,
  textes: { intro: "", s41: "", s42: "", s43: "" },
  titres: {},
});

const doc = new Document({
  styles: { paragraphStyles: [
    { id: "TITRETABLES", name: "TITRETABLES", basedOn: "Normal", run: { italics: true, size: 18 }, paragraph: { alignment: "center" } },
    { id: "Titre2", name: "Titre2", basedOn: "Normal", run: { bold: true, size: 26 } },
    { id: "Titre3", name: "Titre3", basedOn: "Normal", run: { bold: true, size: 22 } },
    { id: "Corpsdetexte", name: "Corpsdetexte", basedOn: "Normal", run: { size: 22 } },
    { id: "TITREFIGURES", name: "TITREFIGURES", basedOn: "Normal", run: { italics: true, size: 18 }, paragraph: { alignment: "center" } },
  ] },
  sections: [{ children: blocks }],
});
Packer.toBuffer(doc).then((buf) => {
  fs.mkdirSync("scripts/out", { recursive: true });
  fs.writeFileSync("scripts/out/tables.docx", buf);
  console.log("écrit scripts/out/tables.docx", buf.length);
});
