import { test, expect, type Page, type Locator } from "@playwright/test";
import {
  admin,
  cleanupProject,
  seedProject,
  seedFacture,
  setEnergySettings,
} from "./helpers";
import type { SupabaseClient } from "@supabase/supabase-js";

// Phase 7 — Factures : onglets par source, grille par compteur, bande de couverture,
// panneau fichier, confirmation en groupe, cellules cliquables. CHIFFRES FICTIFS (loi 25).

const a: SupabaseClient = admin();
let projectId: string;

test.afterEach(async () => {
  if (projectId) await cleanupProject(a, projectId);
  projectId = "";
});

// --- Helpers UI -------------------------------------------------------------
// Normalise toutes les espaces (fine/insécable des formats FR) en espace simple.
const norm = (s: string | null) => (s ?? "").replace(/[   \s]/g, " ").trim();

async function gotoGaz(page: Page, annee: number | null, pcs = 37.89) {
  projectId = await seedProject(a, `fact-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  if (annee != null) await setEnergySettings(a, projectId, { annee, pcs });
  await page.goto(`/dossiers/${projectId}/factures?onglet=gaz`);
}
const toBilan = (page: Page) => page.getByRole("tab", { name: "Bilan et textes" }).click();
const toElec = (page: Page) => page.getByRole("tab", { name: "Électricité" }).click();

// Ajoute un compteur (le numéro vient d'un prompt) et renvoie sa dernière ligne.
async function addCompteur(page: Page, num: string): Promise<Locator> {
  page.once("dialog", (d) => d.accept(num));
  await page.getByRole("button", { name: "+ Ajouter un compteur" }).click();
  const block = page.locator(`[data-compteur="${num}"]`);
  await expect(block.locator("[data-facture-row]")).toHaveCount(1);
  return block.locator("[data-facture-row]").first();
}
// « + Ajouter une facture » en bas d'un bloc compteur → nouvelle dernière ligne.
async function addRowInBlock(page: Page, num: string): Promise<Locator> {
  const block = page.locator(`[data-compteur="${num}"]`);
  const before = await block.locator("[data-facture-row]").count();
  await block.getByRole("button", { name: "+ Ajouter une facture" }).click();
  await expect(block.locator("[data-facture-row]")).toHaveCount(before + 1);
  return block.locator("[data-facture-row]").nth(before);
}

async function setDate(row: Locator, label: string, text: string) {
  const input = row.getByLabel(label, { exact: true });
  await input.fill(text);
  await input.press("Enter");
}
async function fillRow(row: Locator, f: { debut: string; fin: string; conso?: string; ttc?: string }) {
  await setDate(row, "Début de période", f.debut);
  await setDate(row, "Fin de période", f.fin);
  if (f.conso != null) await row.getByLabel("Consommation").fill(f.conso);
  if (f.ttc != null) await row.getByLabel("Montant taxes incluses").fill(f.ttc);
}

// Grand tableau (onglet « Bilan et textes ») : cellules par data-col.
const C = {
  gazM3: "gaz-m3", gazCout: "gaz-cout", gazGJ: "gaz-gj", gazKwh: "gaz-kwh",
  elecKwh: "elec-kwh", elecCout: "elec-cout", elecGJ: "elec-gj",
  totKwh: "tot-kwh", totGj: "tot-gj", totCout: "tot-cout",
};
const moisCell = (page: Page, mois: string, col: string): Locator =>
  page.locator(`[data-apercu] [data-mois="${mois}"] [data-col="${col}"]`);
const totalCell = (page: Page, col: string): Locator => page.locator(`[data-total] [data-col="${col}"]`);
const cellText = async (loc: Locator) => norm(await loc.textContent());

function moisIso(m: number, annee = 2024) {
  return {
    debut: new Date(Date.UTC(annee, m, 1)).toISOString().slice(0, 10),
    fin: new Date(Date.UTC(annee, m + 1, 0)).toISOString().slice(0, 10),
  };
}
async function seedMensuel(pid: string, compteur: string, mois: number[], posStart = 0) {
  let pos = posStart;
  for (const m of mois) {
    const { debut, fin } = moisIso(m);
    await seedFacture(a, pid, pos++, { source: "gaz", compteur, debut, fin, conso: 1000 * (m + 1), ttc: 1000 });
  }
  return pos;
}

// ===========================================================================
test("A1 — gaz pleine année : av.tx « calc. », 366 jours, mois normalisés (bilan)", async ({ page }) => {
  await gotoGaz(page, 2024);
  const row = await addCompteur(page, "C1");
  await fillRow(row, { debut: "2024-01-01", fin: "2024-12-31", conso: "366000", ttc: "1149.75" });

  expect(norm(await row.getByLabel("Montant avant taxes").inputValue())).toBe("1 000,00");
  await expect(row.getByText("calc.")).toBeVisible();
  expect(await cellText(row.locator("[data-jours]"))).toBe("366");

  await toBilan(page);
  expect(await cellText(moisCell(page, "Jan", C.gazM3))).toBe("31 000");
  expect(await cellText(moisCell(page, "Fév", C.gazM3))).toBe("29 000");
  expect(await cellText(totalCell(page, C.gazM3))).toBe("366 000");
  await expect(page.locator('[data-apercu] [data-mois] [data-col="gaz-m3"]').getByText("manquant")).toHaveCount(0);
});

test("A2 — électricité, deux périodes : janvier 45 000 kWh, total 380 000 kWh = 1 368 GJ", async ({ page }) => {
  await gotoGaz(page, 2024);
  await toElec(page);
  const r1 = await addCompteur(page, "E1");
  await fillRow(r1, { debut: "2023-12-15", fin: "2024-01-14", conso: "62000" });
  const r2 = await addRowInBlock(page, "E1");
  await fillRow(r2, { debut: "2024-01-15", fin: "2024-12-31", conso: "352000" });

  await toBilan(page);
  expect(await cellText(moisCell(page, "Jan", C.elecKwh))).toBe("45 000");
  expect(await cellText(totalCell(page, C.elecKwh))).toBe("380 000");
  expect(await cellText(totalCell(page, C.elecGJ))).toBe("1 368");
  await expect(page.locator("[data-apercu] [data-mois]")).toHaveCount(12);
});

test("A3 — grille : Tab sur la dernière case crée une ligne et y place le focus", async ({ page }) => {
  await gotoGaz(page, 2024);
  const row = await addCompteur(page, "C1");
  await fillRow(row, { debut: "2024-01-01", fin: "2024-01-31", conso: "1000", ttc: "100" });

  // Tab sur « Total taxes incl. » (dernière case du parcours, gaz) → nouvelle ligne.
  await row.getByLabel("Montant taxes incluses").press("Tab");
  const block = page.locator('[data-compteur="C1"]');
  await expect(block.locator("[data-facture-row]")).toHaveCount(2);
  const nouvelle = block.locator("[data-facture-row]").nth(1);
  await expect(nouvelle.getByLabel("Début de période", { exact: true })).toBeFocused();
  // La nouvelle ligne pré-remplit le début au lendemain de la fin précédente.
  await expect(nouvelle.getByLabel("Début de période", { exact: true })).toHaveValue("01/02/2024");
});

test("A4 — ajout en bas + suppression", async ({ page }) => {
  await gotoGaz(page, 2024);
  await addCompteur(page, "C1");
  await addRowInBlock(page, "C1");
  const block = page.locator('[data-compteur="C1"]');
  await expect(block.locator("[data-facture-row]")).toHaveCount(2);

  page.once("dialog", (d) => d.accept());
  await block.locator("[data-facture-row]").nth(1).getByRole("button", { name: "Supprimer la facture" }).click();
  await expect(block.locator("[data-facture-row]")).toHaveCount(1);
});

test("A5 — saisie rapide des dates (texte + calendrier), sans soumettre", async ({ page }) => {
  await gotoGaz(page, 2024);
  const row = await addCompteur(page, "C1");
  const debut = row.getByLabel("Début de période", { exact: true });

  await debut.fill("1er janvie 2024");
  await debut.press("Enter");
  await expect(debut).toHaveValue("01/01/2024");
  await expect(row.getByText("= 1er janvier 2024")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/dossiers/${projectId}/factures`));

  await debut.fill("15 FE 2024");
  await debut.press("Enter");
  await expect(debut).toHaveValue("15/02/2024");

  await row.getByLabel("Début de période (calendrier)").fill("2024-03-10");
  await expect(debut).toHaveValue("10/03/2024");

  await debut.fill("31/02/2024");
  await debut.press("Enter");
  await expect(row.getByText(/n'existe pas/)).toBeVisible();
});

test("A6 — pouvoir calorifique 37,89 → 40 : GJ change, m³ inchangés", async ({ page }) => {
  await gotoGaz(page, 2024, 37.89);
  const row = await addCompteur(page, "C1");
  await fillRow(row, { debut: "2024-01-01", fin: "2024-12-31", conso: "366000" });

  await toBilan(page);
  const m3Avant = await cellText(moisCell(page, "Jan", C.gazM3));
  const gjAvant = await cellText(moisCell(page, "Jan", C.gazGJ));
  await page.getByLabel("Pouvoir calorifique").fill("40");
  await expect(moisCell(page, "Jan", C.gazGJ)).not.toHaveText(gjAvant);
  expect(await cellText(moisCell(page, "Jan", C.gazM3))).toBe(m3Avant);
});

// --- Bande de couverture ----------------------------------------------------
test("B1 — deux compteurs : un complet (vert), un troué (ambre)", async ({ page }) => {
  projectId = await seedProject(a, `b1-${Date.now()}`);
  await setEnergySettings(a, projectId, { annee: 2024 });
  await seedMensuel(projectId, "C1", [...Array(12).keys()]); // complet
  await seedMensuel(projectId, "C2", [0, 1], 12); // seulement jan+fév
  await page.goto(`/dossiers/${projectId}/factures?onglet=gaz`);

  await expect(page.locator('[data-compteur="C1"] [data-etat="vert"]')).toHaveCount(12);
  await expect(page.locator('[data-compteur="C2"] [data-etat="vert"]')).toHaveCount(2);
  await expect(page.locator('[data-compteur="C2"] [data-etat="ambre"]')).toHaveCount(10);
  await expect(page.locator('[data-compteur="C2"]').getByText(/jour\(s\) non couvert/).first()).toBeVisible();
});

test("B2 — chevauchement : bande rouge + avertissement dans l'onglet gaz", async ({ page }) => {
  projectId = await seedProject(a, `b2-${Date.now()}`);
  await setEnergySettings(a, projectId, { annee: 2024 });
  await seedFacture(a, projectId, 0, { source: "gaz", compteur: "C1", debut: "2024-01-01", fin: "2024-01-20", conso: 1000, ttc: 1000 });
  await seedFacture(a, projectId, 1, { source: "gaz", compteur: "C1", debut: "2024-01-15", fin: "2024-02-10", conso: 1000, ttc: 1000 });
  await page.goto(`/dossiers/${projectId}/factures?onglet=gaz`);

  await expect(page.locator('[data-compteur="C1"] [data-etat="rouge"]')).toHaveCount(1);
  await expect(page.getByText(/Chevauchement/)).toBeVisible();
});

// --- Données manquantes (normalisation) ------------------------------------
test("C1 — facture manquante au milieu : trou signalé + mois manquant", async ({ page }) => {
  projectId = await seedProject(a, `c1-${Date.now()}`);
  await setEnergySettings(a, projectId, { annee: 2024 });
  await seedMensuel(projectId, "C1", [...Array(12).keys()].filter((m) => m !== 2)); // mars retiré
  await page.goto(`/dossiers/${projectId}/factures?onglet=gaz`);
  await expect(page.getByText(/Trou de couverture/)).toBeVisible();

  await toBilan(page);
  await expect(moisCell(page, "Mar", C.gazM3)).toHaveText("manquant");
  expect(await cellText(moisCell(page, "Fév", C.gazM3))).toBe("2 000");
});

test("C2 — montant taxes vide : coût du mois manquant, conso gardée", async ({ page }) => {
  await gotoGaz(page, 2024);
  const row = await addCompteur(page, "C1");
  await fillRow(row, { debut: "2024-01-01", fin: "2024-12-31", conso: "366000" });
  expect(norm(await row.getByLabel("Montant avant taxes").inputValue())).toBe("");

  await toBilan(page);
  expect(await cellText(moisCell(page, "Jan", C.gazM3))).toBe("31 000");
  await expect(moisCell(page, "Jan", C.gazCout)).toHaveText("manquant");
  await expect(totalCell(page, C.gazCout).getByText("(incomplet)")).toBeVisible();
});

test("C3 — fin avant début : erreur, la période ne compte pas (jours —)", async ({ page }) => {
  await gotoGaz(page, 2024);
  const row = await addCompteur(page, "C1");
  await fillRow(row, { debut: "2024-05-31", fin: "2024-05-01", conso: "1000" });
  expect(await cellText(row.locator("[data-jours]"))).toBe("—");
  await expect(page.getByText(/ignorée/)).toBeVisible();
});

test("C4 — aucune facture : état vide, tous les mois manquant (bilan)", async ({ page }) => {
  await gotoGaz(page, 2024);
  await expect(page.getByText("Aucune facture", { exact: false })).toBeVisible();
  await toBilan(page);
  await expect(moisCell(page, "Jan", C.gazM3)).toHaveText("manquant");
  await expect(page.locator('[data-apercu] [data-mois] [data-col]', { hasText: "manquant" })).toHaveCount(12 * 10);
});

// --- Confirmation en groupe -------------------------------------------------
test("D1 — confirmation en groupe : une prête confirmée, une exclue reste brouillon", async ({ page }) => {
  projectId = await seedProject(a, `d1-${Date.now()}`);
  await setEnergySettings(a, projectId, { annee: 2024 });
  await seedFacture(a, projectId, 0, { source: "gaz", compteur: "C1", debut: "2024-01-01", fin: "2024-12-31", conso: 366000, ttc: 1149.75 });
  await seedFacture(a, projectId, 1, { source: "gaz", compteur: "C2", debut: "2024-01-01", fin: "2024-06-30", ttc: 1000 }); // pas de conso
  await page.goto(`/dossiers/${projectId}/factures?onglet=gaz`);

  await page.getByRole("button", { name: /Vérifier et confirmer/ }).click();
  const resume = page.locator("[data-resume-groupe]");
  await expect(resume.getByText(/1 facture prête/)).toBeVisible();
  await expect(resume.getByText(/consommation manquante/)).toBeVisible();

  await resume.getByRole("button", { name: /Confirmer 1 facture/ }).click();
  await expect(page.locator('[data-compteur="C1"]').getByText("Confirmé")).toBeVisible();
  await expect(page.locator('[data-compteur="C2"]').getByText("Brouillon")).toBeVisible();
});

// --- Cellules cliquables → source ------------------------------------------
test("E1 — clic sur une cellule → panneau des factures du mois + « Corriger »", async ({ page }) => {
  projectId = await seedProject(a, `e1-${Date.now()}`);
  await setEnergySettings(a, projectId, { annee: 2024 });
  await seedFacture(a, projectId, 0, { source: "gaz", compteur: "C1", debut: "2024-01-01", fin: "2024-12-31", conso: 366000, ttc: 1149.75, statut: "confirme" });
  await page.goto(`/dossiers/${projectId}/factures?onglet=bilan`);

  await moisCell(page, "Jan", C.gazM3).getByRole("button").click();
  const panneau = page.locator("[data-mois-panneau]");
  await expect(panneau.getByText(/compteur C1/)).toBeVisible();
  await expect(panneau.getByText(/31 jour\(s\) sur 366/)).toBeVisible();

  // Facture confirmée → « Rouvrir et corriger » : ouvre l'onglet gaz, curseur dans conso.
  await panneau.getByRole("button", { name: "Rouvrir et corriger" }).click();
  const row = page.locator('[data-compteur="C1"] [data-facture-row]').first();
  await expect(row.getByLabel("Consommation")).toBeFocused();
  await expect(row.getByText("Brouillon")).toBeVisible();
});
