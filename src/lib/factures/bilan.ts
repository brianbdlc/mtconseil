// Bilan énergétique de la section 4 (R6 : le code calcule). Fonction PURE, source UNIQUE
// du dérivé (totaux, conversions) : l'écran Factures ET le Word la lisent, aucun ne
// recalcule. GJ = valeur maîtresse ; kWh équiv. gaz = GJ × 277,7778 (jamais 10,53 kWh/m³).
// Calcul en pleine précision, arrondi à l'affichage seulement ; une valeur nécessaire
// manquante → cellule « manquante » (null), jamais estimée.

import { m3ToGj, gjToKwh, kwhToGj, pi2ToM2 } from "@/lib/units";
import type { Normalisation } from "./normalize";

/** Cellule : une valeur, ou null = « manquant ». */
export type Cell = number | null;

/** Entrées du dérivé en plus des factures (toutes optionnelles ; absentes → dérivés null,
 *  jamais estimés). Facteurs GES : gaz en kg CO₂/m³, élec en kg CO₂/kWh. Superficie en pi². */
export type DeriveEntrees = {
  facteurGesGaz?: number | null;
  facteurGesElec?: number | null;
  superficiePi2?: number | null;
};

/** Valeurs dérivées annuelles (tableaux Coût moyen / Ratio, figures D/E, prompt IA). Toutes
 *  calculées en PLEINE précision ; null si une entrée nécessaire manque (« manquant » ≠ 0). */
export type Derive = {
  coutMoyenGaz: Cell; // $/m³ (av.tx)
  coutMoyenElec: Cell; // $/kWh (av.tx)
  coutGjGaz: Cell; // $/GJ
  coutGjElec: Cell; // $/GJ
  rapportCoutGjGazElec: Cell; // coutGjGaz / coutGjElec
  pctEnergieGaz: Cell; // part du total en GJ, 0..100
  pctEnergieElec: Cell;
  pctCoutGaz: Cell; // part du coût total, 0..100
  pctCoutElec: Cell;
  gesGazT: Cell; // t CO₂ éq.
  gesElecT: Cell;
  gesTotalT: Cell;
  pctGesGaz: Cell; // part du GES total, 0..100
  pctGesElec: Cell;
  superficiePi2: Cell;
  superficieM2: Cell;
  coutParPi2: Cell; // $/pi²
  coutParM2: Cell; // $/m²
  energieKwhParPi2: Cell; // kWh/pi² (énergie totale = GJ × 277,7778)
  energieGjParM2: Cell; // GJ/m²
  gesKgParPi2: Cell; // kg CO₂ éq./pi²
  gesKgParM2: Cell; // kg CO₂ éq./m²
};

export type BilanMois = {
  jours: number; // jours civils du mois dans l'année (28/29/30/31)
  gazM3: Cell;
  gazCout: Cell;
  gazGj: Cell;
  gazKwh: Cell; // kWh équivalents gaz
  elecKwh: Cell;
  elecCout: Cell;
  elecGj: Cell;
  totKwh: Cell; // kWh équiv. gaz + kWh élec
  totGj: Cell;
  totCout: Cell;
};

export type Bilan = {
  annee: number;
  mois: BilanMois[]; // 12 (jan→déc)
  total: BilanMois; // jours = somme ; chaque colonne = somme si les 12 présents, sinon null
  gazComplet: boolean; // 12 mois gaz avec conso ET coût → tableau gaz exportable
  elecComplet: boolean; // idem élec
  gazMoisManquants: number[]; // indices 0..11 où le gaz (conso ou coût) manque
  elecMoisManquants: number[];
  derive: Derive;
};

const DAY = 86_400_000;
const dayNum = (ms: number) => Math.floor(ms / DAY);

function moisCell(
  m: number,
  annee: number,
  gaz: { consommation: Cell; cout: Cell },
  elec: { consommation: Cell; cout: Cell },
  pcs: number,
): BilanMois {
  const ms = dayNum(Date.UTC(annee, m, 1));
  const me = dayNum(Date.UTC(annee, m + 1, 0));
  const jours = me - ms + 1;

  const gazM3 = gaz.consommation;
  const gazGj = gazM3 != null ? m3ToGj(gazM3, pcs) : null;
  const gazKwh = gazGj != null ? gjToKwh(gazGj) : null;
  const gazCout = gaz.cout;

  const elecKwh = elec.consommation;
  const elecGj = elecKwh != null ? kwhToGj(elecKwh) : null;
  const elecCout = elec.cout;

  const add = (a: Cell, b: Cell): Cell => (a != null && b != null ? a + b : null);
  return {
    jours,
    gazM3,
    gazCout,
    gazGj,
    gazKwh,
    elecKwh,
    elecCout,
    elecGj,
    totKwh: add(gazKwh, elecKwh),
    totGj: add(gazGj, elecGj),
    totCout: add(gazCout, elecCout),
  };
}

// Colonne annuelle : somme des 12 mois en pleine précision, ou null si l'un manque.
function sommeColonne(mois: BilanMois[], key: keyof BilanMois): Cell {
  let s = 0;
  for (const mm of mois) {
    const v = mm[key] as Cell;
    if (v == null) return null;
    s += v;
  }
  return s;
}

// Division sûre : null si numérateur/dénominateur manquant ou dénominateur nul (« manquant » ≠ 0).
const div = (a: Cell, b: Cell): Cell => (a != null && b != null && b !== 0 ? a / b : null);
const pct = (part: Cell, tot: Cell): Cell => (part != null && tot != null && tot !== 0 ? (part / tot) * 100 : null);

function construireDerive(total: BilanMois, e: DeriveEntrees): Derive {
  const fGaz = e.facteurGesGaz ?? null;
  const fElec = e.facteurGesElec ?? null;
  const pi2 = e.superficiePi2 ?? null;
  const m2 = pi2 != null ? pi2ToM2(pi2) : null;

  // GES (t CO₂ éq.) = conso × facteur ÷ 1000. Null si conso ou facteur manquant.
  const gesGazT = total.gazM3 != null && fGaz != null ? (total.gazM3 * fGaz) / 1000 : null;
  const gesElecT = total.elecKwh != null && fElec != null ? (total.elecKwh * fElec) / 1000 : null;
  const gesTotalT = gesGazT != null && gesElecT != null ? gesGazT + gesElecT : null;

  const energieKwh = total.totGj != null ? gjToKwh(total.totGj) : null; // énergie totale en kWh
  const gesTotalKg = gesTotalT != null ? gesTotalT * 1000 : null;

  return {
    coutMoyenGaz: div(total.gazCout, total.gazM3),
    coutMoyenElec: div(total.elecCout, total.elecKwh),
    coutGjGaz: div(total.gazCout, total.gazGj),
    coutGjElec: div(total.elecCout, total.elecGj),
    rapportCoutGjGazElec: div(div(total.gazCout, total.gazGj), div(total.elecCout, total.elecGj)),
    pctEnergieGaz: pct(total.gazGj, total.totGj),
    pctEnergieElec: pct(total.elecGj, total.totGj),
    pctCoutGaz: pct(total.gazCout, total.totCout),
    pctCoutElec: pct(total.elecCout, total.totCout),
    gesGazT,
    gesElecT,
    gesTotalT,
    pctGesGaz: pct(gesGazT, gesTotalT),
    pctGesElec: pct(gesElecT, gesTotalT),
    superficiePi2: pi2,
    superficieM2: m2,
    coutParPi2: div(total.totCout, pi2),
    coutParM2: div(total.totCout, m2),
    energieKwhParPi2: div(energieKwh, pi2),
    energieGjParM2: div(total.totGj, m2),
    gesKgParPi2: div(gesTotalKg, pi2),
    gesKgParM2: div(gesTotalKg, m2),
  };
}

export function construireBilan(
  normalisation: Normalisation,
  annee: number,
  pouvoirCalorifique: number,
  entrees: DeriveEntrees = {},
): Bilan {
  const mois = Array.from({ length: 12 }, (_, m) =>
    moisCell(m, annee, normalisation.gaz[m], normalisation.elec[m], pouvoirCalorifique),
  );

  const joursTotal = mois.reduce((s, mm) => s + mm.jours, 0);
  const total: BilanMois = {
    jours: joursTotal,
    gazM3: sommeColonne(mois, "gazM3"),
    gazCout: sommeColonne(mois, "gazCout"),
    gazGj: sommeColonne(mois, "gazGj"),
    gazKwh: sommeColonne(mois, "gazKwh"),
    elecKwh: sommeColonne(mois, "elecKwh"),
    elecCout: sommeColonne(mois, "elecCout"),
    elecGj: sommeColonne(mois, "elecGj"),
    totKwh: sommeColonne(mois, "totKwh"),
    totGj: sommeColonne(mois, "totGj"),
    totCout: sommeColonne(mois, "totCout"),
  };

  const gazMoisManquants = mois
    .map((mm, i) => (mm.gazM3 == null || mm.gazCout == null ? i : -1))
    .filter((i) => i >= 0);
  const elecMoisManquants = mois
    .map((mm, i) => (mm.elecKwh == null || mm.elecCout == null ? i : -1))
    .filter((i) => i >= 0);

  return {
    annee,
    mois,
    total,
    gazComplet: gazMoisManquants.length === 0,
    elecComplet: elecMoisManquants.length === 0,
    gazMoisManquants,
    elecMoisManquants,
    derive: construireDerive(total, entrees),
  };
}
