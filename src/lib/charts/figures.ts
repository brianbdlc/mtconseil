// Figures A–E de la section 4 (R6 : le code calcule, aucune donnée inventée). Fonctions PURES
// `figure*(data) → string` (SVG), PARTAGÉES écran (injection directe) et Word (rasterisées via
// render.ts → PNG). Couleurs MESURÉES sur les PNG du modèle MT Conseil (voir DESIGN.md / Q8).
// Titre interne, légende nettoyée et unités d'axes = relevés du modèle. Format FR (virgule,
// espace insécable, « $ » après). Police Fira Sans (bundlée ; accents/₂/² garantis).
//
// Une valeur null = « manquant » : la barre/part est omise (jamais estimée). Le GATING de
// complétude (ne sortir une figure que si ses entrées sont confirmées/complètes) est fait en
// amont (section4.ts / écran) ; ici on dessine ce qu'on reçoit.

import { nombreFr, montantFr } from "@/lib/format";

export type Serie = (number | null)[]; // 12 mois jan→déc

// --- Couleurs (Q8, hex mesurés) ---------------------------------------------
export const COUL = {
  barre: "#9AAFC3", // barres A/B (m³ / kWh)
  orange: "#E97132", // DJ chauffage A/B · gaz C/D/E
  vert: "#196B24", // DJ climatisation A/B
  bleuFonce: "#156082", // électricité C/D/E
  magenta: "#D86ECC", // DJ chauffage C
  bleuPale: "#0F9ED5", // DJ climatisation C
  axe: "#595959",
  grille: "#D9D9D9",
  texte: "#262626",
} as const;

const MOIS3 = ["Jan", "Fév", "Mar", "Avr", "Mai", "Juin", "Juil", "Août", "Sep", "Oct", "Nov", "Déc"];
const FONT = "Fira Sans, sans-serif";

// --- Échelles ----------------------------------------------------------------
/** Plafond « joli » ≥ max (1 / 2 / 2,5 / 5 × 10ⁿ). 0 → 1 pour éviter division par 0. */
function niceMax(max: number): number {
  if (max <= 0) return 1;
  const exp = Math.floor(Math.log10(max));
  const base = Math.pow(10, exp);
  const f = max / base;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * base;
}
function maxSerie(...series: Serie[]): number {
  let m = 0;
  for (const s of series) for (const v of s) if (v != null && v > m) m = v;
  return m;
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// --- Primitives SVG ----------------------------------------------------------
function txt(x: number, y: number, t: string, o: { size?: number; anchor?: string; bold?: boolean; color?: string; angle?: number } = {}) {
  const { size = 13, anchor = "middle", bold = false, color = COUL.texte, angle } = o;
  const transform = angle != null ? ` transform="rotate(${angle} ${x} ${y})"` : "";
  return `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${bold ? 700 : 400}" fill="${color}" text-anchor="${anchor}"${transform}>${esc(t)}</text>`;
}
function line(x1: number, y1: number, x2: number, y2: number, color: string, w = 1) {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${w}" />`;
}

const W = 760;
const H = 470;

// --- Légende bas (swatches + libellés, centrée, repli 2 lignes) --------------
type LegItem = { color: string; label: string; line?: boolean };
function legende(items: LegItem[], y: number): string {
  // Largeur estimée d'un item : carré 14 + 6 + ~7px/caractère.
  const wItem = (it: LegItem) => 20 + it.label.length * 6.5 + 18;
  const rows: LegItem[][] = [[]];
  let w = 0;
  for (const it of items) {
    const iw = wItem(it);
    if (w + iw > W - 40 && rows[rows.length - 1].length) {
      rows.push([]);
      w = 0;
    }
    rows[rows.length - 1].push(it);
    w += iw;
  }
  let out = "";
  rows.forEach((row, r) => {
    const total = row.reduce((a, it) => a + wItem(it), 0);
    let x = (W - total) / 2;
    const yy = y + r * 20;
    for (const it of row) {
      if (it.line) out += line(x, yy, x + 16, yy, it.color, 2.5);
      else out += `<rect x="${x}" y="${yy - 7}" width="14" height="14" fill="${it.color}" />`;
      out += txt(x + 20, yy + 4, it.label, { anchor: "start", size: 12 });
      x += wItem(it);
    }
  });
  return out;
}

// --- Combo barres + lignes, double axe (figures A, B, C) ---------------------
type BarSerie = { label: string; color: string; values: Serie };
type LineSerie = { label: string; color: string; values: Serie };
function combo(opts: {
  title: string;
  bars: BarSerie[]; // 1 = simple ; 2 = empilées (C)
  stacked: boolean;
  lines: LineSerie[]; // DJ chauffage/climatisation
  leftUnit: string; // m³ / kWh / GJ
  rightUnit: string; // Degrés-jours
  fmtLeft: (v: number) => string;
}): string {
  const { title, bars, stacked, lines, leftUnit, rightUnit, fmtLeft } = opts;
  const mTop = 54, mBottom = 108, mLeft = 78, mRight = 78;
  const px0 = mLeft, px1 = W - mRight, py0 = mTop, py1 = H - mBottom;
  const plotW = px1 - px0, plotH = py1 - py0;

  // Max gauche : empilé → somme par mois ; sinon max des barres.
  let leftMaxRaw = 0;
  if (stacked) {
    for (let i = 0; i < 12; i++) {
      let s = 0;
      for (const b of bars) { const v = b.values[i]; if (v != null) s += v; }
      if (s > leftMaxRaw) leftMaxRaw = s;
    }
  } else {
    leftMaxRaw = maxSerie(...bars.map((b) => b.values));
  }
  const leftMax = niceMax(leftMaxRaw);
  const rightMax = niceMax(maxSerie(...lines.map((l) => l.values)));

  const bandW = plotW / 12;
  const yL = (v: number) => py1 - (v / leftMax) * plotH;
  const yR = (v: number) => py1 - (v / rightMax) * plotH;
  const cx = (i: number) => px0 + bandW * (i + 0.5);

  let g = "";
  // Grille + graduations (5 pas) gauche & droite.
  const STEPS = 5;
  for (let k = 0; k <= STEPS; k++) {
    const y = py0 + (plotH * k) / STEPS;
    g += line(px0, y, px1, y, COUL.grille, 1);
    const vl = leftMax * (1 - k / STEPS);
    const vr = rightMax * (1 - k / STEPS);
    g += txt(px0 - 8, y + 4, fmtLeft(vl), { anchor: "end", size: 11, color: COUL.axe });
    g += txt(px1 + 8, y + 4, nombreFr(Math.round(vr)), { anchor: "start", size: 11, color: COUL.axe });
  }
  // Axes.
  g += line(px0, py0, px0, py1, COUL.axe, 1.5);
  g += line(px1, py0, px1, py1, COUL.axe, 1.5);
  g += line(px0, py1, px1, py1, COUL.axe, 1.5);

  // Barres.
  const barW = stacked ? bandW * 0.5 : bandW * 0.5;
  for (let i = 0; i < 12; i++) {
    const bx = cx(i) - barW / 2;
    let baseV = 0;
    for (const b of bars) {
      const v = b.values[i];
      if (v == null) continue;
      const top = yL(baseV + v), bot = yL(baseV);
      g += `<rect x="${bx}" y="${top}" width="${barW}" height="${Math.max(0, bot - top)}" fill="${b.color}" />`;
      baseV += v;
    }
  }
  // Mois (x).
  for (let i = 0; i < 12; i++) g += txt(cx(i), py1 + 16, MOIS3[i], { size: 11, color: COUL.axe });

  // Lignes DJ (polyline, points non nuls).
  for (const l of lines) {
    const pts: string[] = [];
    for (let i = 0; i < 12; i++) { const v = l.values[i]; if (v != null) pts.push(`${cx(i)},${yR(v)}`); }
    if (pts.length > 1) g += `<polyline points="${pts.join(" ")}" fill="none" stroke="${l.color}" stroke-width="2.5" />`;
    for (let i = 0; i < 12; i++) { const v = l.values[i]; if (v != null) g += `<circle cx="${cx(i)}" cy="${yR(v)}" r="2.5" fill="${l.color}" />`; }
  }

  // Titre interne + libellés d'axes + légende.
  let out = txt(W / 2, 28, title, { size: 16, bold: true });
  out += txt(16, (py0 + py1) / 2, leftUnit, { size: 12, color: COUL.axe, angle: -90 });
  out += txt(W - 16, (py0 + py1) / 2, rightUnit, { size: 12, color: COUL.axe, angle: 90 });
  out += g;
  const leg: LegItem[] = [
    ...bars.map((b) => ({ color: b.color, label: b.label })),
    ...lines.map((l) => ({ color: l.color, label: l.label, line: true })),
  ];
  out += legende(leg, H - 46);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#FFFFFF" />${out}</svg>`;
}

// --- Camembert / anneau (figures D, E), étiquettes externes anti-chevauchement
type Part = { label: string; color: string; valeur: number; texteValeur: string };
function pieChart(title: string, parts: Part[], doughnut: boolean): string {
  const cx = W / 2, cy = 232, R = 118, Rin = doughnut ? 58 : 0;
  const total = parts.reduce((a, p) => a + p.valeur, 0) || 1;
  let a0 = -Math.PI / 2; // départ en haut
  let slices = "";
  let labels = "";
  for (const p of parts) {
    const frac = p.valeur / total;
    const a1 = a0 + frac * Math.PI * 2;
    const am = (a0 + a1) / 2;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const x0 = cx + R * Math.cos(a0), y0 = cy + R * Math.sin(a0);
    const x1 = cx + R * Math.cos(a1), y1 = cy + R * Math.sin(a1);
    if (doughnut) {
      const ix0 = cx + Rin * Math.cos(a1), iy0 = cy + Rin * Math.sin(a1);
      const ix1 = cx + Rin * Math.cos(a0), iy1 = cy + Rin * Math.sin(a0);
      slices += `<path d="M ${x0} ${y0} A ${R} ${R} 0 ${large} 1 ${x1} ${y1} L ${ix0} ${iy0} A ${Rin} ${Rin} 0 ${large} 0 ${ix1} ${iy1} Z" fill="${p.color}" />`;
    } else {
      slices += `<path d="M ${cx} ${cy} L ${x0} ${y0} A ${R} ${R} 0 ${large} 1 ${x1} ${y1} Z" fill="${p.color}" />`;
    }
    // Étiquette EXTERNE avec trait de rappel (lisible même part minuscule 1 %).
    const right = Math.cos(am) >= 0;
    const lx0 = cx + (R + 2) * Math.cos(am), ly0 = cy + (R + 2) * Math.sin(am);
    const lx1 = cx + (R + 22) * Math.cos(am), ly1 = cy + (R + 22) * Math.sin(am);
    const lx2 = lx1 + (right ? 26 : -26);
    const pctNum = frac * 100;
    const pct = pctNum > 0 && pctNum < 0.5 ? nombreFr(Math.round(pctNum * 10) / 10, 1) : nombreFr(Math.round(pctNum));
    labels += line(lx0, ly0, lx1, ly1, p.color, 1.5) + line(lx1, ly1, lx2, ly1, p.color, 1.5);
    labels += txt(lx2 + (right ? 4 : -4), ly1 - 2, p.texteValeur, { anchor: right ? "start" : "end", size: 12, bold: true });
    labels += txt(lx2 + (right ? 4 : -4), ly1 + 13, `${pct} %`, { anchor: right ? "start" : "end", size: 12, color: COUL.axe });
    a0 = a1;
  }
  let out = txt(W / 2, 28, title, { size: 16, bold: true });
  out += slices + labels;
  out += legende(parts.map((p) => ({ color: p.color, label: p.label })), H - 40);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="#FFFFFF" />${out}</svg>`;
}

// --- Figures publiques -------------------------------------------------------
const LEG_DJ_CH = "Degrés-jours chauffage (base 18 °C)";
const LEG_DJ_CL = "Degrés-jours climatisation (base 18 °C)";

export function figureA(gazM3: Serie, djChauff: Serie, djClim: Serie): string {
  return combo({
    title: "Consommation de gaz naturel vs degrés-jours",
    bars: [{ label: "m³", color: COUL.barre, values: gazM3 }],
    stacked: false,
    lines: [
      { label: LEG_DJ_CH, color: COUL.orange, values: djChauff },
      { label: LEG_DJ_CL, color: COUL.vert, values: djClim },
    ],
    leftUnit: "m³",
    rightUnit: "Degrés-jours",
    fmtLeft: (v) => nombreFr(Math.round(v)),
  });
}

export function figureB(elecKwh: Serie, djChauff: Serie, djClim: Serie): string {
  return combo({
    title: "Consommation électrique vs degrés-jours",
    bars: [{ label: "kWh", color: COUL.barre, values: elecKwh }],
    stacked: false,
    lines: [
      { label: LEG_DJ_CH, color: COUL.orange, values: djChauff },
      { label: LEG_DJ_CL, color: COUL.vert, values: djClim },
    ],
    leftUnit: "kWh",
    rightUnit: "Degrés-jours",
    fmtLeft: (v) => nombreFr(Math.round(v)),
  });
}

export function figureC(gnGj: Serie, eleGj: Serie, djChauff: Serie, djClim: Serie): string {
  return combo({
    title: "Énergie totale consommée pour l’année de référence",
    bars: [
      { label: "Gaz naturel (GJ)", color: COUL.orange, values: gnGj },
      { label: "Électricité (GJ)", color: COUL.bleuFonce, values: eleGj },
    ],
    stacked: true,
    lines: [
      { label: LEG_DJ_CH, color: COUL.magenta, values: djChauff },
      { label: LEG_DJ_CL, color: COUL.bleuPale, values: djClim },
    ],
    leftUnit: "GJ",
    rightUnit: "Degrés-jours",
    fmtLeft: (v) => nombreFr(Math.round(v)),
  });
}

/** Figure D : anneau des coûts (av.tx). Électricité bleu foncé / Gaz orange. */
export function figureD(coutElec: number, coutGaz: number): string {
  return pieChart(
    "Répartition des coûts énergétiques",
    [
      { label: "Électricité", color: COUL.bleuFonce, valeur: coutElec, texteValeur: montantFr(coutElec) },
      { label: "Gaz naturel", color: COUL.orange, valeur: coutGaz, texteValeur: montantFr(coutGaz) },
    ],
    true,
  );
}

/** Figure E : camembert de l'énergie (GJ). Gaz orange / Électricité bleu foncé. */
export function figureE(gjGaz: number, gjElec: number): string {
  return pieChart(
    "Consommation d’énergie pour l’année de référence",
    [
      { label: "Gaz naturel", color: COUL.orange, valeur: gjGaz, texteValeur: `${nombreFr(Math.round(gjGaz))} GJ` },
      { label: "Électricité", color: COUL.bleuFonce, valeur: gjElec, texteValeur: `${nombreFr(Math.round(gjElec))} GJ` },
    ],
    false,
  );
}
