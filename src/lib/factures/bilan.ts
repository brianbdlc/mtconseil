// Bilan énergétique de la section 4 (R6 : le code calcule). Fonction PURE, source UNIQUE
// du dérivé (totaux, conversions) : l'écran Factures ET le Word la lisent, aucun ne
// recalcule. GJ = valeur maîtresse ; kWh équiv. gaz = GJ × 277,7778 (jamais 10,53 kWh/m³).
// Calcul en pleine précision, arrondi à l'affichage seulement ; une valeur nécessaire
// manquante → cellule « manquante » (null), jamais estimée.

import { m3ToGj, gjToKwh, kwhToGj } from "@/lib/units";
import type { Normalisation } from "./normalize";

/** Cellule : une valeur, ou null = « manquant ». */
export type Cell = number | null;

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

export function construireBilan(
  normalisation: Normalisation,
  annee: number,
  pouvoirCalorifique: number,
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
  };
}
