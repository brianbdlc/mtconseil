// Génère un .docx d'exemple avec des données calquées sur docs/reference/fiche-ref-1
// (RT CARRIER 7.5 tonnes), pour vérification visuelle. `npx tsx scripts/gen-sample.ts`.
import fs from "node:fs";
import path from "node:path";
import { buildReport, type ReportCard } from "@/lib/docx/report";
import { section4Blocks } from "@/lib/docx/section4";
import { figuresSection4 } from "@/lib/docx/section4Figures";
import { construireBilan } from "@/lib/factures/bilan";
import type { Normalisation } from "@/lib/factures/normalize";
import { PCS_DEFAUT_MJ_M3 } from "@/lib/energyParams";

const fx = (n: string) => fs.readFileSync(path.join("tests/e2e/fixtures", n));

const F = (valeur: string, etat: "valeur" | "nd" | "so" = "valeur") => ({ valeur, etat });

// Fiche préalable (pour que la fiche RT CARRIER porte l'ID « 2 » comme la référence).
const prealable = {
  titre: "RT CARRIER | 12.5 TONNES",
  description: "Monobloc au toit avec retour",
  marque_modele: "Carrier 48TJE014",
  debit_pcm: "5000",
  pct_air_frais: "15%",
  ventilateur_etat: "nd",
  refroidissement: "DX",
  chauffage: "GN",
  humidificateur_etat: "so",
  nb_unites: 1,
  t2_refroid_kw: "14",
  t2_refroid_eff_etat: "so",
  t2_chauff_kw: "73",
  t2_chauff_eff: "80",
  fields: { autres: [], constats: ["Le chauffage ne fonctionne pas", "Alimente les bureaux au 2 étage"] },
};

const carrier = {
  titre: "RT CARRIER | 7.5 TONNES",
  description: "Monobloc au toit avec retour",
  marque_modele: "Carrier 48TCED08A2A1A080AO",
  debit_pcm: "3000",
  pct_air_frais: "15%",
  ventilateur_etat: "nd",
  refroidissement: "DX",
  chauffage: "GN",
  humidificateur_etat: "so",
  nb_unites: 1,
  t2_refroid_kw: "14",
  t2_refroid_eff_etat: "so",
  t2_chauff_kw: "53",
  t2_chauff_eff: "82",
  fields: {
    autres: [],
    constats: ["Le chauffage et climatisation ne fonctionne pas", "Alimente les bureaux au 1er étage"],
  },
};

const cards: ReportCard[] = [
  { titre: prealable.titre, intro: null, row: prealable, photos: [] },
  {
    titre: carrier.titre,
    intro: null,
    row: carrier,
    photos: [
      { data: fx("photo1.png"), titre: "Unité 7.5 tonnes" },
      { data: fx("photo2.png"), titre: "Fiche signalétique" },
    ],
  },
];

const project = {
  numero_projet: "P00412",
  client_nom: "Client Fictif",
  client_adresse: "123 rue Test, Montréal",
  type_service: "ÉTUDE ÉNERGÉTIQUE",
};

// `F` évite une variable inutilisée si le modèle change ; ici les colonnes sont brutes.
void F;

// Section 4 : chiffres FICTIFS (dépôt public, aucune donnée client). Profil de chauffage
// plausible : gaz élevé l'hiver, plus bas l'été ; élec plus stable.
const GAZ_M3 = [62000, 57000, 56000, 48000, 43000, 37000, 39000, 39000, 40000, 47000, 55000, 61000];
const GAZ_COUT = [21700, 19900, 18300, 13400, 11600, 10000, 10800, 10700, 11000, 13100, 21600, 23300];
const ELEC_KWH = [207000, 189000, 192000, 188000, 200000, 210000, 230000, 235000, 209000, 194000, 198000, 214000];
const ELEC_COUT = [18700, 17200, 17700, 17700, 19500, 20400, 22300, 23000, 21000, 19500, 19200, 20200];
const normFictif: Normalisation = {
  gaz: GAZ_M3.map((m, i) => ({ consommation: m, cout: GAZ_COUT[i] })),
  elec: ELEC_KWH.map((k, i) => ({ consommation: k, cout: ELEC_COUT[i] })),
};
// Facteurs GES + superficie FICTIFS → tableau Ratio + intensités. Degrés-jours fictifs → Fig A/B/C.
const bilan = construireBilan(normFictif, 2024, PCS_DEFAUT_MJ_M3, {
  facteurGesGaz: 1.887, // kg CO₂/m³ (fictif)
  facteurGesElec: 0.0012, // kg CO₂/kWh (fictif)
  superficiePi2: 74134,
});
const DJ_CHAUFF = [720, 640, 560, 360, 180, 60, 20, 30, 120, 320, 520, 680];
const DJ_CLIM = [0, 0, 0, 10, 60, 160, 240, 230, 120, 20, 0, 0];
const figures = figuresSection4(bilan, { chauffage: DJ_CHAUFF, climatisation: DJ_CLIM, annee: 2024 });
const section4 = section4Blocks({
  bilan,
  annee: 2024,
  figures,
  fournisseurs: { elec: "Hydro-Québec", gaz: "Énergir" },
  textes: {
    intro: "Cette section présente la référence de consommation énergétique pour la période du 1er janvier au 31 décembre 2024.",
    s41: "Le gaz naturel est acheminé au bâtiment par un compteur principal. La consommation normalisée est présentée au tableau suivant.",
    s42: "La consommation d'électricité regroupe les deux compteurs. La consommation normalisée est présentée au tableau suivant.",
    s43: "Le bilan énergétique normalisé répartit la consommation totale entre gaz naturel et électricité.",
  },
  titres: { gaz: "", elec: "", bilan: "" }, // titres par défaut
});

async function main() {
  const buf = await buildReport(project, cards, null, [], section4);
  fs.mkdirSync("scripts/out", { recursive: true });
  fs.writeFileSync("scripts/out/sample.docx", buf);
  console.log("écrit scripts/out/sample.docx", buf.length, "octets");
}
main();
