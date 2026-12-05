// Self-check : `node --import tsx src/lib/factures/coherence.test.ts`.
import assert from "node:assert/strict";
import { avertissements, bilanCoherence, coherenceCompteurs, coutUniteAberrant } from "./coherence.ts";
import { construireBilan } from "./bilan.ts";
import type { FactureNorm, Normalisation, MoisNorm } from "./normalize.ts";
import type { Bilan } from "./bilan.ts";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const g = (debut: string, fin: string, compteur = "A"): FactureNorm => ({
  source: "gaz", compteur, debut: d(debut), fin: d(fin), consommation: 100, coutAvtx: 100,
});

// Couverture complète de l'année → aucun avertissement.
{
  const fs = Array.from({ length: 12 }, (_, m) =>
    g(
      new Date(Date.UTC(2024, m, 1)).toISOString().slice(0, 10),
      new Date(Date.UTC(2024, m + 1, 0)).toISOString().slice(0, 10),
    ),
  );
  assert.deepEqual(avertissements(fs, 2024), []);
}

// Trou au milieu (mars retiré) → avertissement « trou ».
{
  const fs = Array.from({ length: 12 }, (_, m) =>
    g(
      new Date(Date.UTC(2024, m, 1)).toISOString().slice(0, 10),
      new Date(Date.UTC(2024, m + 1, 0)).toISOString().slice(0, 10),
    ),
  ).filter((_, m) => m !== 2);
  const a = avertissements(fs, 2024);
  assert.ok(a.some((m) => /[Tt]rou/.test(m)), "trou attendu");
}

// Fin de couverture avant le 31 déc (s'arrête en novembre) → avertissement.
{
  const fs = [g("2024-01-01", "2024-11-25")];
  const a = avertissements(fs, 2024);
  assert.ok(a.some((m) => /31 décembre/.test(m)), "non couvert jusqu'au 31 déc attendu");
}

// Début non couvert (commence en février) → avertissement.
{
  const fs = [g("2024-02-01", "2024-12-31")];
  const a = avertissements(fs, 2024);
  assert.ok(a.some((m) => /1er janvier/.test(m)), "non couvert depuis le 1er janvier attendu");
}

// Chevauchement même compteur → avertissement.
{
  const fs = [g("2024-01-01", "2024-01-20"), g("2024-01-15", "2024-02-10")];
  const a = avertissements(fs, 2024);
  assert.ok(a.some((m) => /[Cc]hevauchement/.test(m)), "chevauchement attendu");
}

// Fin avant début → avertissement « ignorée ».
{
  const fs = [g("2024-05-31", "2024-05-01")];
  const a = avertissements(fs, 2024);
  assert.ok(a.some((m) => /ignorée/.test(m)), "fin<début attendu");
}

// Aucune facture → aucun avertissement (écran propre).
assert.deepEqual(avertissements([], 2024), []);

// --- bilanCoherence : bilan sain → rien ; incohérence fabriquée → anomalie. -----------
const uniforme = (): Normalisation => ({
  gaz: Array.from({ length: 12 }, (): MoisNorm => ({ consommation: 1000, cout: 300 })),
  elec: Array.from({ length: 12 }, (): MoisNorm => ({ consommation: 2000, cout: 200 })),
});
{
  const b = construireBilan(uniforme(), 2024, 37.89, { facteurGesGaz: 1.9, facteurGesElec: 0.02 });
  assert.deepEqual(bilanCoherence(b), [], "bilan sain → aucune anomalie");
  assert.deepEqual(bilanCoherence(null), []);
}
// Total falsifié (≠ somme) → anomalie.
{
  const b = construireBilan(uniforme(), 2024, 37.89);
  const faux: Bilan = { ...b, total: { ...b.total, gazM3: (b.total.gazM3 ?? 0) + 500 } };
  assert.ok(bilanCoherence(faux).some((m) => /Anomalie/.test(m)), "total≠somme détecté");
}
// Parts % falsifiées → anomalie.
{
  const b = construireBilan(uniforme(), 2024, 37.89);
  const faux: Bilan = { ...b, derive: { ...b.derive, pctEnergieGaz: 60, pctEnergieElec: 60 } };
  assert.ok(bilanCoherence(faux).some((m) => /pourcentages d'énergie/.test(m)), "%≠100 détecté");
}
// kWh équiv. falsifié → anomalie.
{
  const b = construireBilan(uniforme(), 2024, 37.89);
  const faux: Bilan = { ...b, total: { ...b.total, totKwh: (b.total.totKwh ?? 0) * 1.5 } };
  assert.ok(bilanCoherence(faux).some((m) => /kWh équivalents/.test(m)), "kWh≠GJ×277,7778 détecté");
}

// --- coherenceCompteurs : nb factures vs description. ---------------------------------
{
  const f2 = [g("2024-01-01", "2024-01-31", "A"), g("2024-02-01", "2024-02-28", "B")];
  assert.deepEqual(coherenceCompteurs(f2, { elec: null, gaz: null }), [], "non renseigné → rien");
  assert.deepEqual(coherenceCompteurs(f2, { elec: null, gaz: 2 }), [], "2 compteurs = attendu 2");
  assert.ok(
    coherenceCompteurs(f2, { elec: null, gaz: 3 }).some((m) => /Nombre de compteurs/.test(m)),
    "2 ≠ attendu 3 détecté",
  );
}

// --- coutUniteAberrant : une facture à coût unitaire extrême. -------------------------
{
  const mk = (conso: number, cout: number, i: number): FactureNorm => ({
    source: "gaz", compteur: "A", debut: d(`2024-0${i}-01`), fin: d(`2024-0${i}-28`), consommation: conso, coutAvtx: cout,
  });
  // 3 factures ~0,3 $/m³ + 1 à 3 $/m³ (10×) → aberrante.
  const fs = [mk(1000, 300, 1), mk(1000, 300, 2), mk(1000, 300, 3), mk(1000, 3000, 4)];
  const a = coutUniteAberrant(fs);
  assert.ok(a.some((m) => /Coût unitaire inhabituel/.test(m)), "coût unitaire extrême détecté");
  // Toutes proches → rien.
  const ok = [mk(1000, 300, 1), mk(1000, 310, 2), mk(1000, 290, 3), mk(1000, 305, 4)];
  assert.deepEqual(coutUniteAberrant(ok), [], "coûts proches → rien");
  // < 3 factures → rien.
  assert.deepEqual(coutUniteAberrant([mk(1000, 300, 1), mk(1000, 9000, 2)]), [], "min 3 factures");
}

console.log("factures/coherence OK");
