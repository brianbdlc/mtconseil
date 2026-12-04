// Self-check : `node --import tsx src/lib/factures/bilan.test.ts`. Résultats calculés à la
// main (données fictives). PCS 37,89 MJ/m³. GJ maître ; kWh équiv. = GJ × 277,7778.
import assert from "node:assert/strict";
import { construireBilan } from "./bilan.ts";
import type { Normalisation, MoisNorm } from "./normalize.ts";

const PCS = 37.89;
const approx = (a: number | null, b: number, tol = 0.1, msg?: string) => {
  assert.ok(a != null && Math.abs(a - b) <= tol, `${msg ?? ""} attendu ≈ ${b}, reçu ${a}`);
};

// Normalisation uniforme : chaque mois gaz = {conso, cout}, élec = {conso, cout}.
const uniforme = (gazConso: number, gazCout: number, elecConso: number, elecCout: number): Normalisation => ({
  gaz: Array.from({ length: 12 }, (): MoisNorm => ({ consommation: gazConso, cout: gazCout })),
  elec: Array.from({ length: 12 }, (): MoisNorm => ({ consommation: elecConso, cout: elecCout })),
});

// Cas de référence : gaz 1000 m³ / 300 $ par mois ; élec 2000 kWh / 200 $ par mois. 2024 (366 j).
{
  const b = construireBilan(uniforme(1000, 300, 2000, 200), 2024, PCS);
  assert.equal(b.gazComplet, true);
  assert.equal(b.elecComplet, true);
  assert.equal(b.gazMoisManquants.length, 0);

  // Un mois : GJ gaz = 1000·37,89/1000 = 37,89 ; kWh équiv. = 37,89·277,7778 ≈ 10 525,0.
  const jan = b.mois[0];
  approx(jan.gazGj, 37.89, 0.001, "gazGj janvier");
  approx(jan.gazKwh, 10525.0, 0.1, "gazKwh janvier");
  approx(jan.elecGj, 7.2, 0.001, "elecGj janvier"); // 2000·0,0036
  approx(jan.totGj, 45.09, 0.001, "totGj janvier"); // 37,89 + 7,2
  approx(jan.totKwh, 12525.0, 0.1, "totKwh janvier"); // 10 525 + 2 000
  assert.equal(jan.totCout, 500); // 300 + 200
  assert.equal(jan.jours, 31);

  // Totaux annuels (12 mois).
  assert.equal(b.total.jours, 366);
  assert.equal(b.total.gazM3, 12000);
  assert.equal(b.total.gazCout, 3600);
  approx(b.total.gazGj, 454.68, 0.001, "gazGj total");
  approx(b.total.gazKwh, 126300.0, 0.2, "gazKwh total");
  assert.equal(b.total.elecKwh, 24000);
  approx(b.total.elecGj, 86.4, 0.001, "elecGj total");
  approx(b.total.totGj, 541.08, 0.001, "totGj total");
  approx(b.total.totKwh, 150300.0, 0.2, "totKwh total");
  assert.equal(b.total.totCout, 6000);
}

// Année non bissextile : 365 jours au total.
{
  const b = construireBilan(uniforme(1000, 300, 2000, 200), 2023, PCS);
  assert.equal(b.total.jours, 365);
}

// Mois gaz manquant (conso février absente) → gaz incomplet, totaux gaz/total manquants,
// élec intacte.
{
  const n = uniforme(1000, 300, 2000, 200);
  n.gaz[1] = { consommation: null, cout: 300 };
  const b = construireBilan(n, 2024, PCS);
  assert.equal(b.gazComplet, false);
  assert.deepEqual(b.gazMoisManquants, [1]);
  assert.equal(b.mois[1].gazM3, null);
  assert.equal(b.mois[1].gazKwh, null);
  assert.equal(b.mois[1].totKwh, null); // gaz manquant → total du mois manquant
  assert.equal(b.total.gazM3, null); // un mois manquant → total annuel manquant
  assert.equal(b.total.totKwh, null);
  assert.equal(b.elecComplet, true);
  assert.equal(b.total.elecKwh, 24000); // élec non affectée
}

// Indépendance conso / coût : coût gaz d'avril absent → gaz incomplet (coût), mais la conso
// annuelle gaz reste calculée.
{
  const n = uniforme(1000, 300, 2000, 200);
  n.gaz[3] = { consommation: 1000, cout: null };
  const b = construireBilan(n, 2024, PCS);
  assert.deepEqual(b.gazMoisManquants, [3]);
  assert.equal(b.total.gazCout, null); // coût incomplet
  assert.equal(b.total.gazM3, 12000); // conso toujours complète
  assert.equal(b.total.totCout, null); // coût gaz manquant → coût total manquant
}

console.log("factures/bilan OK");
