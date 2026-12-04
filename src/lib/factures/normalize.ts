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
//
// La normalisation s'exprime via deux fonctions pures RÉUTILISÉES à l'écran :
//   - couverture()      : classification par mois (bande 12 mois par compteur) ;
//   - repartitionMois() : répartition prorata par mois (détail facture par facture).
// `normaliserSource` les CONSOMME : la couverture décide du masquage « manquant », la
// répartition fournit la valeur. Une seule logique de calcul (pas de 2ᵉ copie dans l'UI).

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

/** État de couverture d'un mois (pour la bande 12 mois). */
export type MoisCouverture = {
  couvertConso: boolean; // conso du mois disponible (chaque compteur couvre chaque jour 1×)
  couvertCout: boolean; // idem pour le coût (indépendamment)
  trou: boolean; // ≥ 1 jour non couvert par une facture retenue
  chevauchement: boolean; // ≥ 1 jour couvert ≥ 2 fois (même compteur)
  jours: number; // jours civils du mois
  joursCouverts: number; // jours couverts exactement une fois par chaque compteur
};

/** Contribution d'une facture à un mois (détail de la répartition prorata). */
export type Contribution = {
  compteur: string;
  debut: Date;
  fin: Date;
  joursDansLeMois: number; // jours de la période tombant dans ce mois (le « sur » du prorata)
  joursTotaux: number; // jours de la période complète (le dénominateur du prorata)
  partConso: number; // conso attribuée à ce mois par cette facture (0 si pas de conso)
  partCout: number; // coût attribué à ce mois par cette facture (0 si pas de coût)
};

/** Répartition d'un mois : valeur brute (somme des parts) + détail facture par facture. */
export type RepartitionMois = {
  valeurConso: number; // = Σ partConso (avant masquage « manquant »)
  valeurCout: number; // = Σ partCout
  contributions: Contribution[];
  raisonManquant?: string; // pourquoi le mois est « manquant » (si incomplet)
};

const DAY = 86_400_000;
/** Numéro de jour absolu d'un instant UTC-minuit (pour des `date` sans heure). */
const dayNum = (ms: number) => Math.floor(ms / DAY);

// Filtre partagé : factures de la source avec fin ≥ debut (garde-fou). La liste des compteurs
// vient de TOUTES ces factures (brouillons compris) ; couverture + montants des `retenues`.
function preparer(factures: FactureNorm[], source: "gaz" | "elec", annee: number) {
  const fs = factures.filter(
    (f) => f.source === source && dayNum(f.fin.getTime()) >= dayNum(f.debut.getTime()),
  );
  const compteurs = [...new Set(fs.map((f) => f.compteur))];
  const retenues = fs.filter((f) => f.retenue !== false);
  const d0 = dayNum(Date.UTC(annee, 0, 1));
  const nbJoursAnnee = dayNum(Date.UTC(annee, 11, 31)) - d0 + 1;
  return { compteurs, retenues, d0, nbJoursAnnee };
}

/** Classification par mois de la couverture d'une source (12, jan→déc). */
export function couverture(
  factures: FactureNorm[],
  source: "gaz" | "elec",
  annee: number,
): MoisCouverture[] {
  const { compteurs, retenues, d0, nbJoursAnnee } = preparer(factures, source, annee);
  // Compte par compteur × jour : conso/cout (0 = non couvert, 1 = ok, ≥2 = chevauchement) et
  // `jour` (couverture quelle que soit la métrique → trou vs valeur manquante).
  const cnt = new Map<string, { conso: number[]; cout: number[]; jour: number[] }>(
    compteurs.map((c) => [
      c,
      {
        conso: new Array<number>(nbJoursAnnee).fill(0),
        cout: new Array<number>(nbJoursAnnee).fill(0),
        jour: new Array<number>(nbJoursAnnee).fill(0),
      },
    ]),
  );
  for (const f of retenues) {
    const cs = Math.max(dayNum(f.debut.getTime()), d0);
    const ce = Math.min(dayNum(f.fin.getTime()), d0 + nbJoursAnnee - 1);
    const cc = cnt.get(f.compteur)!;
    for (let d = cs; d <= ce; d++) {
      cc.jour[d - d0]++;
      if (f.consommation != null) cc.conso[d - d0]++;
      if (f.coutAvtx != null) cc.cout[d - d0]++;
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
    let jours = 0;
    let joursCouverts = 0;
    let trou = false;
    let chevauchement = false;
    for (let d = ms; d <= me; d++) {
      jours++;
      let ok = compteurs.length > 0;
      for (const c of compteurs) {
        const n = cnt.get(c)!.jour[d - d0];
        if (n === 0) {
          trou = true;
          ok = false;
        } else if (n >= 2) {
          chevauchement = true;
          ok = false;
        }
      }
      if (ok) joursCouverts++;
    }
    return {
      // Aucun compteur → aucune facture pour la source → tout manquant.
      couvertConso: compteurs.length > 0 && complet("conso", ms, me),
      couvertCout: compteurs.length > 0 && complet("cout", ms, me),
      trou,
      chevauchement,
      jours,
      joursCouverts,
    };
  });
}

/** Répartition prorata par mois d'une source (12, jan→déc), avec détail par facture. */
export function repartitionMois(
  factures: FactureNorm[],
  source: "gaz" | "elec",
  annee: number,
): RepartitionMois[] {
  const { retenues } = preparer(factures, source, annee);
  const rep: RepartitionMois[] = Array.from({ length: 12 }, () => ({
    valeurConso: 0,
    valeurCout: 0,
    contributions: [],
  }));

  for (const f of retenues) {
    const db = dayNum(f.debut.getTime());
    const fn = dayNum(f.fin.getTime());
    const joursTotaux = fn - db + 1; // inclusif
    const hasConso = f.consommation != null;
    const hasCout = f.coutAvtx != null;
    for (let m = 0; m < 12; m++) {
      const ms = dayNum(Date.UTC(annee, m, 1));
      const me = dayNum(Date.UTC(annee, m + 1, 0));
      const ov = Math.min(fn, me) - Math.max(db, ms) + 1;
      if (ov <= 0) continue;
      const part = ov / joursTotaux;
      const partConso = hasConso ? part * f.consommation! : 0;
      const partCout = hasCout ? part * f.coutAvtx! : 0;
      if (hasConso) rep[m].valeurConso += partConso;
      if (hasCout) rep[m].valeurCout += partCout;
      rep[m].contributions.push({
        compteur: f.compteur,
        debut: f.debut,
        fin: f.fin,
        joursDansLeMois: ov,
        joursTotaux,
        partConso,
        partCout,
      });
    }
  }

  // Raison du « manquant » (lue depuis la couverture ; n'altère pas les valeurs brutes).
  const cov = couverture(factures, source, annee);
  for (let m = 0; m < 12; m++) {
    const c = cov[m];
    if (c.chevauchement) rep[m].raisonManquant = "Chevauchement de périodes sur ce mois.";
    else if (c.trou) rep[m].raisonManquant = `${c.jours - c.joursCouverts} jour(s) non couvert(s) ce mois.`;
    else if (!c.couvertConso || !c.couvertCout)
      rep[m].raisonManquant = "Valeur manquante sur une période de ce mois.";
  }
  return rep;
}

function normaliserSource(
  factures: FactureNorm[],
  source: "gaz" | "elec",
  annee: number,
): MoisNorm[] {
  // La couverture décide du masquage « manquant », la répartition fournit la valeur brute.
  const cov = couverture(factures, source, annee);
  const rep = repartitionMois(factures, source, annee);
  return Array.from({ length: 12 }, (_, m) => ({
    consommation: cov[m].couvertConso ? rep[m].valeurConso : null,
    cout: cov[m].couvertCout ? rep[m].valeurCout : null,
  }));
}

export function normaliser(factures: FactureNorm[], annee: number): Normalisation {
  return {
    gaz: normaliserSource(factures, "gaz", annee),
    elec: normaliserSource(factures, "elec", annee),
  };
}
