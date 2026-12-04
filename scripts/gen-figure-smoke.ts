// CHECKPOINT 1 (plan phase 8) : prouve le pipeline figure SVG → PNG (resvg + Fira Sans bundlée)
// → ImageRun docx, avec rendu des accents/₂/²/°C. Chiffres FICTIFS. `npx tsx scripts/gen-figure-smoke.ts`.
import fs from "node:fs";
import { Document, Packer, Paragraph, TextRun, ImageRun } from "docx";
import { figureA } from "@/lib/charts/figures";
import { svgToPng } from "@/lib/charts/render";

const S = (a: number[]): (number | null)[] => a;

// Figure A, profil de chauffage plausible (gaz haut l'hiver), DJ chauffage/climatisation.
const svgFig = figureA(
  S([62000, 57000, 56000, 48000, 43000, 37000, 39000, 39000, 40000, 47000, 55000, 61000]),
  S([720, 640, 560, 360, 180, 60, 20, 30, 120, 320, 520, 680]),
  S([0, 0, 0, 10, 60, 160, 240, 230, 120, 20, 0, 0]),
);

// Torture glyphes : accents, indice ₂, exposant ², °C, insécables, apostrophe courbe, tiret.
const torture = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 90" width="760" height="90">
<rect width="760" height="90" fill="#fff"/>
<text x="20" y="38" font-family="Fira Sans" font-size="22" fill="#142439">é è à ç ê ï ô û — l’année · base 18 °C</text>
<text x="20" y="72" font-family="Fira Sans" font-size="22" fill="#142439">t CO₂ éq. · 15,1 kg/pi² · 74 134 pi² · 421 829,21 $ · @</text></svg>`;

const figPng = svgToPng(svgFig);
const tortPng = svgToPng(torture);
fs.mkdirSync("scripts/out", { recursive: true });
fs.writeFileSync("scripts/out/figureA.png", figPng);
fs.writeFileSync("scripts/out/torture.png", tortPng);

const img = (buf: Buffer, w: number, h: number) =>
  new Paragraph({ children: [new ImageRun({ data: buf, type: "png", transformation: { width: w, height: h } })] });

const doc = new Document({
  sections: [
    {
      children: [
        new Paragraph({ children: [new TextRun({ text: "CHECKPOINT 1 — figure A + glyphes", bold: true })] }),
        img(figPng, 600, 371),
        new Paragraph({ children: [new TextRun("Torture glyphes (doivent tous s’afficher) :")] }),
        img(tortPng, 600, 71),
      ],
    },
  ],
});

Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync("scripts/out/figure-smoke.docx", buf);
  console.log("écrit scripts/out/figure-smoke.docx", buf.length, "octets ; PNGs figureA.png + torture.png");
});
