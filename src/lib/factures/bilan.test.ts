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

// --- Dérivé (coûts moyens, %, GES, intensités) : chiffres fictifs calculés à la main. --------
// Base : gaz 1000 m³/300 $ ·mois, élec 2000 kWh/200 $ ·mois, 2024. Totaux : gaz 12000 m³ /
// 3600 $ / 454,68 GJ ; élec 24000 kWh / 2400 $ / 86,4 GJ ; total 541,08 GJ / 6000 $.
{
  const b = construireBilan(uniforme(1000, 300, 2000, 200), 2024, PCS, {
    facteurGesGaz: 1.9, // kg CO₂/m³ (fictif)
    facteurGesElec: 0.02, // kg CO₂/kWh (fictif)
    superficiePi2: 10000,
  });
  const d = b.derive;
  approx(d.coutMoyenGaz, 0.3, 1e-6, "coût moyen gaz"); // 3600/12000
  approx(d.coutMoyenElec, 0.1, 1e-6, "coût moyen élec"); // 2400/24000
  approx(d.coutGjGaz, 7.9177, 0.001, "coût/GJ gaz"); // 3600/454,68
  approx(d.coutGjElec, 27.7778, 0.001, "coût/GJ élec"); // 2400/86,4
  approx(d.rapportCoutGjGazElec, 0.285037, 0.0001, "rapport coût/GJ gaz÷élec");
  approx(d.pctEnergieGaz, 84.033, 0.01, "% énergie gaz"); // 454,68/541,08
  approx(d.pctEnergieElec, 15.967, 0.01, "% énergie élec");
  approx(d.pctCoutGaz, 60, 1e-6, "% coût gaz"); // 3600/6000
  approx(d.pctCoutElec, 40, 1e-6, "% coût élec");
  approx(d.gesGazT, 22.8, 1e-6, "GES gaz t"); // 12000·1,9/1000
  approx(d.gesElecT, 0.48, 1e-6, "GES élec t"); // 24000·0,02/1000
  approx(d.gesTotalT, 23.28, 1e-6, "GES total t");
  approx(d.pctGesGaz, 97.938, 0.01, "% GES gaz"); // 22,8/23,28
  approx(d.pctGesElec, 2.062, 0.01, "% GES élec");
  approx(d.superficieM2, 929.03, 0.01, "superficie m²"); // 10000·0,092903
  approx(d.coutParPi2, 0.6, 1e-6, "$/pi²"); // 6000/10000
  approx(d.coutParM2, 6.4584, 0.001, "$/m²"); // 6000/929,03
  approx(d.energieKwhParPi2, 15.03, 0.01, "kWh/pi²"); // 150300/10000
  approx(d.energieGjParM2, 0.58241, 0.0001, "GJ/m²"); // 541,08/929,03
  approx(d.gesKgParPi2, 2.328, 0.001, "kg CO₂/pi²"); // 23280/10000
  approx(d.gesKgParM2, 25.059, 0.01, "kg CO₂/m²"); // 23280/929,03
}

// Entrées manquantes : pas de facteurs ni superficie → GES et intensités null ; coûts
// moyens / % (basés sur les seules factures) toujours calculés.
{
  const b = construireBilan(uniforme(1000, 300, 2000, 200), 2024, PCS);
  const d = b.derive;
  assert.equal(d.gesGazT, null);
  assert.equal(d.gesTotalT, null);
  assert.equal(d.pctGesGaz, null);
  assert.equal(d.coutParPi2, null);
  assert.equal(d.energieKwhParPi2, null);
  approx(d.coutMoyenGaz, 0.3, 1e-6, "coût moyen gaz sans entrées");
  approx(d.pctEnergieGaz, 84.033, 0.01, "% énergie gaz sans entrées");
}

// 0 vs null : facteur GES 0 = valeur réelle → GES 0 (pas null) ; superficie 0 → intensités
// null (division impossible).
{
  const b = construireBilan(uniforme(1000, 300, 2000, 200), 2024, PCS, {
    facteurGesGaz: 0,
    facteurGesElec: 0,
    superficiePi2: 0,
  });
  assert.equal(b.derive.gesGazT, 0, "GES gaz avec facteur 0");
  assert.equal(b.derive.gesTotalT, 0);
  assert.equal(b.derive.coutParPi2, null, "superficie 0 → pas d'intensité");
}

// Factures incomplètes (gaz manquant) → dérivés gaz null, mais élec calculable.
{
  const n = uniforme(1000, 300, 2000, 200);
  n.gaz[1] = { consommation: null, cout: 300 };
  const b = construireBilan(n, 2024, PCS, { facteurGesElec: 0.02 });
  assert.equal(b.derive.coutMoyenGaz, null, "gaz incomplet → coût moyen gaz null");
  assert.equal(b.derive.gesGazT, null);
  approx(b.derive.coutMoyenElec, 0.1, 1e-6, "élec intacte");
  approx(b.derive.gesElecT, 0.48, 1e-6, "GES élec calculable");
}

console.log("factures/bilan OK");
