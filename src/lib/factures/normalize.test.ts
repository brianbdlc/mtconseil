// Self-check : `node --import tsx src/lib/factures/normalize.test.ts`.
// Fixtures aux résultats calculés à la main. Année 2023 (non bissextile).
import assert from "node:assert/strict";
import {
  normaliser,
  couverture,
  repartitionMois,
  type FactureNorm,
} from "./normalize.ts";
import { avertissements } from "./coherence.ts";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const gaz = (
  debut: string,
  fin: string,
  consommation: number,
  coutAvtx: number,
  compteur = "A",
): FactureNorm => ({ source: "gaz", compteur, debut: d(debut), fin: d(fin), consommation, coutAvtx });

// (a) Facture 15 fév → 14 mars (28 j) répartie fév/mars, complétée pour couvrir fév+mars.
//   F_head  : 1-14 fév (14 j)  conso 140  coût 1400 → tout en fév
//   F_strad : 15 fév → 14 mars (28 j) conso 280 coût 2800 → 140/140 conso, 1400/1400 coût
//   F_tail  : 15-31 mars (17 j) conso 170 coût 1700 → tout en mars
//   Fév = 140+140 = 280 conso / 2800 coût ; Mars = 140+170 = 310 / 3100. Autres mois null.
{
  const n = normaliser(
    [
      gaz("2023-02-01", "2023-02-14", 140, 1400),
      gaz("2023-02-15", "2023-03-14", 280, 2800),
      gaz("2023-03-15", "2023-03-31", 170, 1700),
    ],
    2023,
  );
  assert.equal(n.gaz[1].consommation, 280); // février
  assert.equal(n.gaz[1].cout, 2800);
  assert.equal(n.gaz[2].consommation, 310); // mars
  assert.equal(n.gaz[2].cout, 3100);
  assert.equal(n.gaz[0].consommation, null); // janvier non couvert → manquant
  assert.equal(n.gaz[3].consommation, null); // avril non couvert
  assert.deepEqual(
    n.elec.map((m) => m.consommation),
    Array(12).fill(null),
  ); // aucune facture élec
}

// (b) 12 factures mensuelles pile → mois = valeur facture, 0 manquant.
{
  const factures = Array.from({ length: 12 }, (_, m) =>
    gaz(
      new Date(Date.UTC(2023, m, 1)).toISOString().slice(0, 10),
      new Date(Date.UTC(2023, m + 1, 0)).toISOString().slice(0, 10),
      100 * (m + 1),
      10 * (m + 1),
    ),
  );
  const n = normaliser(factures, 2023);
  for (let m = 0; m < 12; m++) {
    assert.equal(n.gaz[m].consommation, 100 * (m + 1));
    assert.equal(n.gaz[m].cout, 10 * (m + 1));
  }
}

// (c) Trou d'un mois (février retiré) → février null, les autres gardent leur valeur.
{
  const factures = Array.from({ length: 12 }, (_, m) =>
    gaz(
      new Date(Date.UTC(2023, m, 1)).toISOString().slice(0, 10),
      new Date(Date.UTC(2023, m + 1, 0)).toISOString().slice(0, 10),
      100 * (m + 1),
      10 * (m + 1),
    ),
  ).filter((_, m) => m !== 1);
  const n = normaliser(factures, 2023);
  assert.equal(n.gaz[1].consommation, null); // février manquant
  assert.equal(n.gaz[0].consommation, 100); // janvier intact
  assert.equal(n.gaz[2].consommation, 300); // mars intact
}

// Garde-fou : fin < debut → facture ignorée (n'empêche pas, ne compte pas).
{
  const n = normaliser([gaz("2023-05-31", "2023-05-01", 999, 999)], 2023);
  assert.equal(n.gaz[4].consommation, null); // mai reste manquant
}

// (C3) Couverture par métrique : coût absent (null) → coût manquant, conso conservée.
{
  const n = normaliser(
    [
      { source: "gaz", compteur: "A", debut: d("2023-04-01"), fin: d("2023-04-30"), consommation: 300, coutAvtx: null },
    ],
    2023,
  );
  assert.equal(n.gaz[3].consommation, 300); // avril conso OK (mois couvert)
  assert.equal(n.gaz[3].cout, null); // avril coût manquant (aucune facture ne le fournit)
}

// (C2) Consommation absente (null) → conso manquante, coût conservé, indépendamment.
{
  const n = normaliser(
    [
      { source: "gaz", compteur: "A", debut: d("2023-04-01"), fin: d("2023-04-30"), consommation: null, coutAvtx: 1200 },
    ],
    2023,
  );
  assert.equal(n.gaz[3].consommation, null);
  assert.equal(n.gaz[3].cout, 1200);
}

// (COMPTEURS-a) Couverture PAR compteur : C1 couvre toute l'année, C2 seulement jan+fév.
//   Un mois n'est complet que si TOUS les compteurs le couvrent → mars→déc manquants
//   (C1 seul ne suffit plus — c'était le bug fusionnant les compteurs).
{
  const c1 = Array.from({ length: 12 }, (_, m) =>
    gaz(
      new Date(Date.UTC(2023, m, 1)).toISOString().slice(0, 10),
      new Date(Date.UTC(2023, m + 1, 0)).toISOString().slice(0, 10),
      100,
      10,
      "C1",
    ),
  );
  const c2 = [0, 1].map((m) =>
    gaz(
      new Date(Date.UTC(2023, m, 1)).toISOString().slice(0, 10),
      new Date(Date.UTC(2023, m + 1, 0)).toISOString().slice(0, 10),
      50,
      5,
      "C2",
    ),
  );
  const n = normaliser([...c1, ...c2], 2023);
  assert.equal(n.gaz[0].consommation, 150); // janvier : C1 100 + C2 50
  assert.equal(n.gaz[1].consommation, 150); // février : C1 100 + C2 50
  assert.equal(n.gaz[0].cout, 15);
  for (let m = 2; m < 12; m++) {
    assert.equal(n.gaz[m].consommation, null, `mois ${m} doit être manquant (C2 absent)`);
    assert.equal(n.gaz[m].cout, null);
  }
}

// (COMPTEURS-b) Chevauchement même compteur : facture annuelle + facture de mars (compteur A)
//   → mars compté en double (≥2) → manquant, jamais la somme double-comptée. Les autres mois
//   (comptés une fois par la facture annuelle) restent présents. Avertissement nommant A.
{
  const factures = [
    gaz("2023-01-01", "2023-12-31", 1200, 1200, "A"),
    gaz("2023-03-01", "2023-03-31", 300, 300, "A"),
  ];
  const n = normaliser(factures, 2023);
  assert.equal(n.gaz[2].consommation, null); // mars : chevauchement → manquant
  assert.equal(n.gaz[2].cout, null);
  assert.notEqual(n.gaz[0].consommation, null); // janvier : couvert une fois → présent
  assert.notEqual(n.gaz[11].consommation, null); // décembre : présent

  const av = avertissements(factures, 2023);
  assert.ok(
    av.some((m) => m.includes("Chevauchement") && m.includes("compteur « A »")),
    "avertissement de chevauchement nommant le compteur A",
  );
}

// (COMPTEURS-c) Compteur mélangé : une facture avec n° et une sans → avertissement dédié.
{
  const av = avertissements(
    [gaz("2023-01-01", "2023-06-30", 10, 1, "A"), gaz("2023-07-01", "2023-12-31", 10, 1, "")],
    2023,
  );
  assert.ok(av.some((m) => m.includes("Numéro de compteur présent")), "avertissement compteur mélangé");
}

// (COMPTEURS-d) `retenue: false` : facture exclue de la couverture et des montants, mais son
//   compteur reste dans la liste → rend la source incomplète tant qu'il n'est pas retenu.
{
  const n = normaliser(
    [
      gaz("2023-01-01", "2023-12-31", 1200, 1200, "A"),
      { source: "gaz", compteur: "B", debut: d("2023-01-01"), fin: d("2023-12-31"), consommation: 600, coutAvtx: 600, retenue: false },
    ],
    2023,
  );
  for (let m = 0; m < 12; m++) assert.equal(n.gaz[m].consommation, null, `mois ${m} manquant (compteur B non retenu)`);
}

// ===========================================================================
// couverture() + repartitionMois() : fonctions pures partagées avec l'UI.

const APPROX = (a: number, b: number, msg: string) =>
  assert.ok(Math.abs(a - b) < 1e-6, `${msg} : ${a} ≈ ${b}`);

// (BRIEF) Gaz 2024 (bissextile, fév = 29 j), 1 compteur. F1 2023-12-14→2024-01-15 (33 j)
//   33 000 m³ / 3 300 $ ; F2 2024-01-16→2024-02-13 (29 j) 29 000 m³ / 2 900 $.
//   Janvier = 15/33·33 000 (15 000) + 16/29·29 000 (16 000) = 31 000 m³ ; 1 500 + 1 600 = 3 100 $.
//   Février = trou (F2 ne couvre que 1→13) → manquant.
{
  const f1 = gaz("2023-12-14", "2024-01-15", 33_000, 3_300, "M1");
  const f2 = gaz("2024-01-16", "2024-02-13", 29_000, 2_900, "M1");
  const n = normaliser([f1, f2], 2024);
  assert.equal(n.gaz[0].consommation, 31_000); // janvier
  assert.equal(n.gaz[0].cout, 3_100);
  assert.equal(n.gaz[1].consommation, null); // février : trou → manquant
  assert.equal(n.gaz[1].cout, null);

  const cov = couverture([f1, f2], "gaz", 2024);
  assert.equal(cov[0].couvertConso, true);
  assert.equal(cov[0].chevauchement, false);
  assert.equal(cov[1].couvertConso, false);
  assert.equal(cov[1].trou, true);
  assert.equal(cov[1].jours, 29); // 2024 bissextile
  assert.equal(cov[1].joursCouverts, 13); // F2 couvre 1→13 février

  const rep = repartitionMois([f1, f2], "gaz", 2024);
  // La somme des parts = valeur brute du mois (janvier).
  APPROX(
    rep[0].contributions.reduce((s, c) => s + c.partConso, 0),
    rep[0].valeurConso,
    "janvier Σ partConso = valeurConso",
  );
  assert.equal(rep[0].valeurConso, 31_000);
  assert.equal(rep[0].contributions.length, 2);
  const [c1, c2] = rep[0].contributions;
  assert.equal(c1.joursDansLeMois, 15);
  assert.equal(c1.joursTotaux, 33);
  assert.equal(c2.joursDansLeMois, 16);
  assert.equal(c2.joursTotaux, 29);
  assert.ok(rep[1].raisonManquant?.includes("non couvert"), "février : raison = jours non couverts");
}

// (COUV-2compteurs) Un compteur complet, un troué → couvertConso faux dès qu'un compteur manque.
{
  const complet = Array.from({ length: 12 }, (_, m) =>
    gaz(
      new Date(Date.UTC(2023, m, 1)).toISOString().slice(0, 10),
      new Date(Date.UTC(2023, m + 1, 0)).toISOString().slice(0, 10),
      100,
      10,
      "A",
    ),
  );
  const troue = [0, 1, 2].map((m) =>
    gaz(
      new Date(Date.UTC(2023, m, 1)).toISOString().slice(0, 10),
      new Date(Date.UTC(2023, m + 1, 0)).toISOString().slice(0, 10),
      50,
      5,
      "B",
    ),
  );
  const cov = couverture([...complet, ...troue], "gaz", 2023);
  assert.equal(cov[0].couvertConso, true); // A + B couvrent janvier
  assert.equal(cov[2].couvertConso, true); // A + B couvrent mars
  assert.equal(cov[3].couvertConso, false); // B absent dès avril
  assert.equal(cov[3].trou, true);
}

// (COUV-chevauchement) Deux factures qui se recouvrent sur mars (même compteur) → rouge.
{
  const cov = couverture(
    [gaz("2023-01-01", "2023-12-31", 1200, 1200, "A"), gaz("2023-03-01", "2023-03-31", 300, 300, "A")],
    "gaz",
    2023,
  );
  assert.equal(cov[2].chevauchement, true); // mars couvert 2×
  assert.equal(cov[2].couvertConso, false);
  assert.equal(cov[0].chevauchement, false); // janvier couvert 1×
  assert.equal(cov[0].couvertConso, true);
  const rep = repartitionMois(
    [gaz("2023-01-01", "2023-12-31", 1200, 1200, "A"), gaz("2023-03-01", "2023-03-31", 300, 300, "A")],
    "gaz",
    2023,
  );
  assert.ok(rep[2].raisonManquant?.includes("Chevauchement"), "mars : raison = chevauchement");
}

console.log("factures/normalize OK");
