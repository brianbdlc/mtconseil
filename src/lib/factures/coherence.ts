// Avertissements de cohérence sur les périodes facturées (R6). Non bloquants : ils
// signalent un problème de SAISIE sans rien estimer ni corriger. Calculés sur les DATES
// (indépendant des valeurs manquantes, gérées par la normalisation « manquant »).

import type { FactureNorm } from "./normalize";
import type { Bilan, BilanMois, Cell } from "./bilan";
import { gjToKwh } from "@/lib/units";

const DAY = 86_400_000;
const dayNum = (ms: number) => Math.floor(ms / DAY);
const SRC: Record<string, string> = { gaz: "gaz", elec: "électricité" };
const jour = (d: Date) => d.toISOString().slice(0, 10);

/** Messages d'avertissement en français, ordre stable. Vide = rien à signaler. */
export function avertissements(factures: FactureNorm[], annee: number): string[] {
  const out: string[] = [];

  // Fin avant début (par facture) → ignorée du calcul.
  for (const f of factures) {
    if (dayNum(f.fin.getTime()) < dayNum(f.debut.getTime()))
      out.push(`Fin de période avant le début (${SRC[f.source]}) : cette facture est ignorée.`);
  }

  const valides = factures.filter((f) => dayNum(f.fin.getTime()) >= dayNum(f.debut.getTime()));

  for (const source of ["gaz", "elec"] as const) {
    const fs = valides.filter((f) => f.source === source);
    if (!fs.length) continue; // aucune facture pour cette source → pas d'avertissement

    // Compteur renseigné pour certaines factures et vide pour d'autres → mélange ambigu.
    const avecCompteur = fs.some((f) => f.compteur.trim() !== "");
    const sansCompteur = fs.some((f) => f.compteur.trim() === "");
    if (avecCompteur && sansCompteur)
      out.push(`Numéro de compteur présent sur certaines factures (${SRC[source]}) et absent sur d'autres.`);

    // Chevauchement, par compteur (deux périodes qui se recouvrent) : nomme le compteur et les dates.
    const parCompteur = new Map<string, FactureNorm[]>();
    for (const f of fs) {
      const k = f.compteur || "";
      (parCompteur.get(k) ?? parCompteur.set(k, []).get(k)!).push(f);
    }
    for (const [k, liste] of parCompteur) {
      const tri = [...liste].sort((a, b) => a.debut.getTime() - b.debut.getTime());
      for (let i = 1; i < tri.length; i++) {
        if (dayNum(tri[i].debut.getTime()) <= dayNum(tri[i - 1].fin.getTime())) {
          const nom = k ? `compteur « ${k} »` : "sans compteur";
          out.push(
            `Chevauchement de périodes (${SRC[source]}, ${nom}) : ${jour(tri[i].debut)} → ${jour(tri[i].fin)} recouvre ${jour(tri[i - 1].debut)} → ${jour(tri[i - 1].fin)}.`,
          );
          break;
        }
      }
    }

    // Couverture de l'année de référence (1er jan → 31 déc).
    const d0 = dayNum(Date.UTC(annee, 0, 1));
    const nb = dayNum(Date.UTC(annee, 11, 31)) - d0 + 1;
    const cov = new Array<boolean>(nb).fill(false);
    for (const f of fs) {
      const cs = Math.max(dayNum(f.debut.getTime()), d0);
      const ce = Math.min(dayNum(f.fin.getTime()), d0 + nb - 1);
      for (let d = cs; d <= ce; d++) cov[d - d0] = true;
    }
    const first = cov.indexOf(true);
    const last = cov.lastIndexOf(true);
    if (first === -1) continue; // aucune période ne touche l'année
    if (first > 0)
      out.push(`L'année ${annee} n'est pas couverte depuis le 1er janvier (${SRC[source]}).`);
    if (last < nb - 1)
      out.push(`L'année ${annee} n'est pas couverte jusqu'au 31 décembre (${SRC[source]}).`);
    for (let d = first; d <= last; d++)
      if (!cov[d]) {
        out.push(`Trou de couverture au milieu de l'année (${SRC[source]}) : un ou plusieurs mois manquent.`);
        break;
      }
  }

  return out;
}

// --- Avertissements de calcul défensifs (Q9) --------------------------------
// Non bloquants, sur valeurs NON arrondies. « manquant » (null) ≠ 0 → ignoré (pas d'alerte).
// Aucune alerte pour un simple arrondi d'affichage (tolérances ci-dessous).
const EPS_SOMME = 1e-6; // écart absolu toléré total vs somme (pleine précision)
const EPS_PCT = 0.01; // écart toléré sur la somme des parts (points de %)
const EPS_KWH_REL = 0.001; // 0,1 % d'écart relatif kWh équiv. vs GJ×277,7778
const ANOMALIE = (ou: string) =>
  `Anomalie de calcul dans ${ou} : ne remettez pas ce rapport avant vérification.`;

function sommeCol(mois: BilanMois[], k: keyof BilanMois): Cell {
  let s = 0;
  for (const m of mois) {
    const v = m[k] as Cell;
    if (v == null) return null;
    s += v;
  }
  return s;
}

/** Vérifie la cohérence interne du bilan (total = somme, % = 100, kWh = GJ×277,7778). */
export function bilanCoherence(bilan: Bilan | null): string[] {
  if (!bilan) return [];
  const out: string[] = [];
  const t = bilan.total;
  const d = bilan.derive;

  // 1. Total ≠ somme des mois (par colonne, quand la colonne est complète).
  const cols: [keyof BilanMois, string][] = [
    ["gazM3", "le tableau gaz (colonne m³)"],
    ["gazCout", "le tableau gaz (colonne coût)"],
    ["elecKwh", "le tableau électricité (colonne kWh)"],
    ["elecCout", "le tableau électricité (colonne coût)"],
    ["totGj", "le tableau bilan (colonne GJ)"],
    ["totCout", "le tableau bilan (colonne coût)"],
  ];
  for (const [k, label] of cols) {
    const somme = sommeCol(bilan.mois, k);
    const tot = t[k] as Cell;
    if (somme != null && tot != null && Math.abs(somme - tot) > EPS_SOMME) out.push(ANOMALIE(label));
  }

  // 2. Parts ≠ 100 % (énergie, coûts, GES) quand les deux parts existent.
  const parts: [Cell, Cell, string][] = [
    [d.pctEnergieGaz, d.pctEnergieElec, "les pourcentages d'énergie"],
    [d.pctCoutGaz, d.pctCoutElec, "les pourcentages de coûts"],
    [d.pctGesGaz, d.pctGesElec, "les pourcentages de GES"],
  ];
  for (const [a, b, label] of parts)
    if (a != null && b != null && Math.abs(a + b - 100) > EPS_PCT) out.push(ANOMALIE(label));

  // 3. kWh équivalents ≠ GJ × 277,7778 (invariant GJ maître), écart relatif.
  if (t.totKwh != null && t.totGj != null && t.totGj !== 0) {
    const attendu = gjToKwh(t.totGj);
    if (Math.abs(t.totKwh - attendu) / attendu > EPS_KWH_REL)
      out.push(ANOMALIE("la colonne kWh équivalents (GJ × 277,7778)"));
  }

  return out;
}

// --- (Q10a) Nombre de compteurs ≠ description -------------------------------
/** Compare le nb de compteurs distincts des factures au nb saisi dans la description
 *  confirmée. `attendu` = null si non renseigné/non confirmé → aucun avertissement. */
export function coherenceCompteurs(
  factures: FactureNorm[],
  attendu: { elec: number | null; gaz: number | null },
): string[] {
  const out: string[] = [];
  for (const source of ["gaz", "elec"] as const) {
    const exp = source === "gaz" ? attendu.gaz : attendu.elec;
    const fs = factures.filter((f) => f.source === source);
    if (exp == null || !fs.length) continue; // non renseigné ou aucune facture → rien
    const distincts = new Set(fs.map((f) => f.compteur.trim())).size;
    if (distincts !== exp)
      out.push(
        `Nombre de compteurs (${SRC[source]}) : ${distincts} dans les factures vs ${nombreEntier(exp)} dans la description du bâtiment.`,
      );
  }
  return out;
}
const nombreEntier = (n: number) => String(Math.round(n));

// --- (Q10b) Coût unitaire aberrant ------------------------------------------
const SEUIL_BAS = 0.5; // < 50 % de la médiane
const SEUIL_HAUT = 2.0; // > 200 % de la médiane
const MIN_FACTURES = 3; // besoin d'au moins 3 factures valides dans le groupe

function mediane(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Signale un coût par unité hors de l'ordinaire vs la médiane des AUTRES factures du même
 *  compteur (min 3 valides). Ignore conso nulle/manquante et coût manquant. Non bloquant. */
export function coutUniteAberrant(factures: FactureNorm[]): string[] {
  const out: string[] = [];
  const groupes = new Map<string, FactureNorm[]>();
  for (const f of factures) {
    const k = `${f.source}|${f.compteur.trim()}`;
    (groupes.get(k) ?? groupes.set(k, []).get(k)!).push(f);
  }
  for (const [k, liste] of groupes) {
    const [source, compteur] = k.split("|");
    const valides = liste.filter(
      (f) => f.consommation != null && f.consommation > 0 && f.coutAvtx != null,
    );
    if (valides.length < MIN_FACTURES) continue;
    const ratios = valides.map((f) => f.coutAvtx! / f.consommation!);
    for (let i = 0; i < valides.length; i++) {
      const autres = ratios.filter((_, j) => j !== i);
      const med = mediane(autres);
      if (med <= 0) continue;
      const r = ratios[i];
      if (r < SEUIL_BAS * med || r > SEUIL_HAUT * med) {
        const unite = source === "gaz" ? "$/m³" : "$/kWh";
        const nom = compteur ? `compteur « ${compteur} »` : "sans compteur";
        out.push(
          `Coût unitaire inhabituel (${SRC[source]}, ${nom}) : ${r.toFixed(3)} ${unite} vs médiane ≈ ${med.toFixed(3)} ${unite} — à vérifier.`,
        );
      }
    }
  }
  return out;
}
