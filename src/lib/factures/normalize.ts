// Normalisation des factures en 12 mois civils (R6 : le code calcule). Une facture couvre
// une PÉRIODE (ex. 15 fév → 14 mars), pas un mois ; on répartit sa consommation et son coût
// au prorata des JOURS sur les mois civils de l'année de référence. Par source (gaz/élec) ;
// le groupage par compteur ne change pas le total mensuel (somme associative).
//
// Couverture PAR COMPTEUR × MÉTRIQUE (C3) : un mois a une consommation seulement si CHAQUE
// compteur de la source couvre chacun de ses jours EXACTEMENT une fois (idem coût,
// indépendamment). Jour non couvert (compte 0), couvert par une facture sans la valeur, ou
// couvert en double par un chevauchement (compte ≥ 2) → mois « manquant » (null). Jamais
// estimé, jamais de somme double-comptée.

export type FactureNorm = {
  source: "gaz" | "elec";
  compteur: string;
  debut: Date;
  fin: Date;
  consommation: number | null;
  coutAvtx: number | null;
  // false = facture comptée pour la LISTE des compteurs mais exclue de la couverture et des
  // montants (ex. brouillon à l'export). Défaut true. La liste des compteurs vient de TOUTES
  // les factures : un compteur sans facture retenue rend sa source incomplète (aucun mois).
  retenue?: boolean;
};

/** Un mois normalisé : valeur, ou null = « manquant ». conso et coût indépendants. */
export type MoisNorm = { consommation: number | null; cout: number | null };

/** 12 mois (jan→déc) par source. */
export type Normalisation = { gaz: MoisNorm[]; elec: MoisNorm[] };

const DAY = 86_400_000;
/** Numéro de jour absolu d'un instant UTC-minuit (pour des `date` sans heure). */
const dayNum = (ms: number) => Math.floor(ms / DAY);

function normaliserSource(
  factures: FactureNorm[],
  source: "gaz" | "elec",
  annee: number,
): MoisNorm[] {
  // fin < debut → facture ignorée (garde-fou ; l'avertissement de cohérence est ailleurs).
  const fs = factures.filter(
    (f) => f.source === source && dayNum(f.fin.getTime()) >= dayNum(f.debut.getTime()),
  );
  // Liste des compteurs = TOUTES les factures (brouillons compris) ; couverture + montants
  // = seulement les factures retenues.
  const compteurs = [...new Set(fs.map((f) => f.compteur))];
  const retenues = fs.filter((f) => f.retenue !== false);

  const d0 = dayNum(Date.UTC(annee, 0, 1));
  const nbJoursAnnee = dayNum(Date.UTC(annee, 11, 31)) - d0 + 1;
  // Compte des couvertures par compteur × métrique (0 = non couvert, 1 = ok, ≥2 = chevauchement).
  const cnt = new Map<string, { conso: number[]; cout: number[] }>(
    compteurs.map((c) => [
      c,
      { conso: new Array<number>(nbJoursAnnee).fill(0), cout: new Array<number>(nbJoursAnnee).fill(0) },
    ]),
  );
  const conso = new Array<number>(12).fill(0);
  const cout = new Array<number>(12).fill(0);

  for (const f of retenues) {
    const db = dayNum(f.debut.getTime());
    const fn = dayNum(f.fin.getTime());
    const joursTotaux = fn - db + 1; // inclusif
    const cs = Math.max(db, d0);
    const ce = Math.min(fn, d0 + nbJoursAnnee - 1);
    const hasConso = f.consommation != null;
    const hasCout = f.coutAvtx != null;
    const cc = cnt.get(f.compteur)!;
    for (let d = cs; d <= ce; d++) {
      if (hasConso) cc.conso[d - d0]++;
      if (hasCout) cc.cout[d - d0]++;
    }
    for (let m = 0; m < 12; m++) {
      const ms = dayNum(Date.UTC(annee, m, 1));
      const me = dayNum(Date.UTC(annee, m + 1, 0));
      const ov = Math.min(fn, me) - Math.max(db, ms) + 1;
      if (ov <= 0) continue;
      const part = ov / joursTotaux;
      if (hasConso) conso[m] += part * f.consommation!;
      if (hasCout) cout[m] += part * f.coutAvtx!;
    }
  }

  // Mois complet pour une métrique ⟺ chaque compteur couvre chaque jour exactement une fois.
  const complet = (metric: "conso" | "cout", ms: number, me: number) => {
    for (const c of compteurs) {
      const arr = cnt.get(c)![metric];
      for (let d = ms; d <= me; d++) if (arr[d - d0] !== 1) return false;
    }
    return true;
  };

  return Array.from({ length: 12 }, (_, m) => {
    const ms = dayNum(Date.UTC(annee, m, 1));
    const me = dayNum(Date.UTC(annee, m + 1, 0));
    // Aucun compteur → aucune facture pour la source → tout manquant.
    return {
      consommation: compteurs.length && complet("conso", ms, me) ? conso[m] : null,
      cout: compteurs.length && complet("cout", ms, me) ? cout[m] : null,
    };
  });
}

export function normaliser(factures: FactureNorm[], annee: number): Normalisation {
  return {
    gaz: normaliserSource(factures, "gaz", annee),
    elec: normaliserSource(factures, "elec", annee),
  };
}
