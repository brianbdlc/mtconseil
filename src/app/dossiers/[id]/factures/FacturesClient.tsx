"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { parseNombreFr, nombreFr, montantFr } from "@/lib/format";
import {
  TAUX_TAXE,
  PCS_DEFAUT_MJ_M3,
  TITRE_TABLEAU_GAZ_DEFAUT,
  TITRE_TABLEAU_ELEC_DEFAUT,
  titreTableauBilanDefaut,
} from "@/lib/energyParams";
import {
  normaliser,
  couverture,
  repartitionMois,
  type FactureNorm,
  type MoisCouverture,
  type RepartitionMois,
} from "@/lib/factures/normalize";
import { construireBilan, type Bilan, type BilanMois, type Cell } from "@/lib/factures/bilan";
import { avertissements, bilanCoherence, coherenceCompteurs, coutUniteAberrant } from "@/lib/factures/coherence";
import { figureA, figureB, figureC, figureD, figureE, type Serie } from "@/lib/charts/figures";
import { BASE_DJ } from "@/lib/energyParams";
import { useAutosave } from "@/lib/useAutosave";
import StatutBadge from "@/components/StatutBadge";
import DateInput from "./DateInput";
import FactureFichier from "./FactureFichier";
import type { FactureProposition } from "@/lib/ai/generate";
import {
  createFacture,
  updateFacture,
  confirmFacture,
  setStatut as setStatutAction,
  deleteFacture,
  saveEnergySettings,
  saveSection4Texts,
  saveS4Donnees,
  setS4DonneesStatut,
  type FactureRow,
  type FacturePayload,
  type Section4Texts,
} from "./actions";

const MOIS = ["Jan","Fév","Mar","Avr","Mai","Juin","Juil","Août","Sep","Oct","Nov","Déc"];
const DAY = 86_400_000;

type Onglet = "gaz" | "elec" | "bilan";

// --- Degrés-jours / facteurs : conversions saisie ↔ nombre --------------------
// Case vide = null (manquant) ; « 0 » = valeur réelle. Virgule décimale acceptée.
const numToStr = (n: number | null | undefined) => (n == null ? "" : String(n).replace(".", ","));
function djToStrings(arr: (number | null)[] | undefined): string[] {
  return Array.from({ length: 12 }, (_, i) => numToStr(arr?.[i] ?? null));
}
function strToNum(s: string): number | null {
  return parseNombreFr(s); // null si vide/illisible ; 0 reste 0
}
const strsToNums = (arr: string[]): (number | null)[] => arr.map(strToNum);

type EditRow = {
  id: string;
  source: "gaz" | "elec";
  compteur: string;
  debut: string; // ISO ou ""
  fin: string;
  conso: string;
  ttc: string;
  avtx: string;
  avtxManuel: boolean;
  puissance: string;
  fichierPath: string | null;
  fichierType: string | null;
  statut: string;
};

function fromDb(r: FactureRow): EditRow {
  return {
    id: r.id,
    source: (r.source as "gaz" | "elec") ?? "gaz",
    compteur: r.numero_compteur ?? "",
    debut: r.date_debut ?? "",
    fin: r.date_fin ?? "",
    conso: r.consommation != null ? String(r.consommation) : "",
    ttc: r.montant_ttc != null ? String(r.montant_ttc) : "",
    avtx: r.montant_avtx != null ? String(r.montant_avtx) : "",
    avtxManuel: r.montant_avtx_manuel ?? false,
    puissance: r.puissance_appelee != null ? String(r.puissance_appelee) : "",
    fichierPath: r.fichier_path ?? null,
    fichierType: r.fichier_type ?? null,
    statut: r.statut,
  };
}

function toPayload(r: EditRow): FacturePayload {
  return {
    source: r.source,
    numero_compteur: r.compteur.trim() || null,
    date_debut: r.debut || null,
    date_fin: r.fin || null,
    consommation: parseNombreFr(r.conso),
    montant_ttc: parseNombreFr(r.ttc),
    montant_avtx: parseNombreFr(r.avtx),
    montant_avtx_manuel: r.avtxManuel,
    puissance_appelee: r.source === "elec" ? parseNombreFr(r.puissance) : null,
  };
}

const dayNum = (iso: string) => Math.floor(new Date(`${iso}T00:00:00Z`).getTime() / DAY);
function joursPeriode(r: EditRow): number | null {
  if (!r.debut || !r.fin) return null;
  const n = dayNum(r.fin) - dayNum(r.debut) + 1;
  return n >= 1 ? n : null;
}
function lendemain(iso: string): string {
  return new Date(new Date(`${iso}T00:00:00Z`).getTime() + DAY).toISOString().slice(0, 10);
}
const rowHasData = (r: EditRow) => !!(r.debut || r.fin || r.conso || r.ttc || r.puissance);

type DjInit = { annee: number | null; chauffage: (number | null)[]; climatisation: (number | null)[] } | null;
type FacteursInit = { gaz: number | null; gazSource: string; elec: number | null; elecSource: string };

export default function FacturesClient({
  projectId,
  initialRows,
  initialPcs,
  initialAnnee,
  initialTitre,
  initialS4,
  initialDj,
  initialFacteurs,
  initialS4Statut,
  superficiePi2,
  compteurs,
}: {
  projectId: string;
  initialRows: FactureRow[];
  initialPcs: number;
  initialAnnee: number | null;
  initialTitre: string;
  initialS4: Section4Texts;
  initialDj: DjInit;
  initialFacteurs: FacteursInit;
  initialS4Statut: string;
  superficiePi2: number | null;
  compteurs: { elec: number | null; gaz: number | null };
}) {
  const [rows, setRows] = useState<EditRow[]>(initialRows.map(fromDb));
  const [pcs, setPcs] = useState(String(initialPcs));
  const [annee, setAnnee] = useState(initialAnnee != null ? String(initialAnnee) : "");
  const [titre, setTitre] = useState(initialTitre);
  const [s4, setS4] = useState<Section4Texts>(initialS4);
  // --- Bloc « Degrés-jours et facteurs GES » (Phase 8) ---------------------
  const [djCh, setDjCh] = useState<string[]>(() => djToStrings(initialDj?.chauffage));
  const [djCl, setDjCl] = useState<string[]>(() => djToStrings(initialDj?.climatisation));
  const [facteurs, setFacteurs] = useState({
    gaz: numToStr(initialFacteurs.gaz),
    gazSource: initialFacteurs.gazSource,
    elec: numToStr(initialFacteurs.elec),
    elecSource: initialFacteurs.elecSource,
  });
  const [s4Statut, setS4Statut] = useState(initialS4Statut);
  const djAnneeSaved = initialDj?.annee ?? null; // année enregistrée AVEC les valeurs
  const [adding, setAdding] = useState(false);
  // Ligne sélectionnée (panneau fichier). Champs pré-remplis en basse confiance par l'IA :
  // anneau ambre `${rowId}:${champ}` jusqu'à vérification humaine. Avertissement de lecture.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [lowConf, setLowConf] = useState<Set<string>>(new Set());
  const [lectureWarning, setLectureWarning] = useState<string | null>(null);
  const [resumeOuvert, setResumeOuvert] = useState(false);

  // Onglet actif dans l'URL (?onglet=gaz|elec|bilan) : survit au rechargement, pas de route.
  // On met à jour l'URL via history.replaceState → l'état du composant est conservé (pas de
  // navigation serveur), donc aucune saisie perdue en changeant d'onglet.
  const searchParams = useSearchParams();
  const [onglet, setOnglet] = useState<Onglet>(() => {
    const o = searchParams.get("onglet");
    return o === "elec" || o === "bilan" ? o : "gaz";
  });
  function changeOnglet(o: Onglet) {
    setOnglet(o);
    setResumeOuvert(false);
    const u = new URL(window.location.href);
    u.searchParams.set("onglet", o);
    window.history.replaceState(null, "", u);
  }

  const anneeNum = /^\d{4}$/.test(annee) ? +annee : null;
  const pcsNum = parseFloat(pcs.replace(",", ".")) || PCS_DEFAUT_MJ_M3;

  // --- Autosave réglages (energy_settings) ---------------------------------
  const settingsSaved = useRef(JSON.stringify({ pcs: initialPcs, annee: initialAnnee, titre: initialTitre }));
  useEffect(() => {
    const payload = {
      pouvoir_calorifique_mj_m3: parseFloat(pcs.replace(",", ".")) || PCS_DEFAUT_MJ_M3,
      annee_reference: /^\d{4}$/.test(annee) ? +annee : null,
      titre_apercu: titre.trim() || null,
    };
    const ser = JSON.stringify({ pcs: payload.pouvoir_calorifique_mj_m3, annee: payload.annee_reference, titre: payload.titre_apercu });
    if (ser === settingsSaved.current) return;
    const t = setTimeout(async () => {
      await saveEnergySettings(projectId, payload);
      settingsSaved.current = ser;
    }, 800);
    return () => clearTimeout(t);
  }, [pcs, annee, titre, projectId]);

  // --- Autosave par ligne ---------------------------------------------------
  // Timers PAR LIGNE (ref Map) : chaque ligne a son propre timer débouncé, qu'on peut annuler
  // précisément lors d'une confirmation (sinon une sauvegarde en attente, qui force
  // « brouillon », pourrait atterrir APRÈS le confirm et rouvrir la facture — course brief §6).
  const rowSaved = useRef<Record<string, string>>({});
  const rowTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  function annulerTimer(id: string) {
    clearTimeout(rowTimers.current.get(id));
    rowTimers.current.delete(id);
  }
  useEffect(() => {
    for (const r of rows) {
      const ser = JSON.stringify(toPayload(r));
      if (rowSaved.current[r.id] === undefined) {
        rowSaved.current[r.id] = ser; // déjà en base (montage ou ligne ajoutée) → pas de save
        continue;
      }
      if (rowSaved.current[r.id] === ser) continue;
      annulerTimer(r.id); // reprogramme le timer de CETTE ligne (sans toucher aux autres)
      const t = setTimeout(async () => {
        rowTimers.current.delete(r.id);
        await updateFacture(r.id, projectId, toPayload(r));
        rowSaved.current[r.id] = ser;
        setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, statut: "brouillon" } : x)));
      }, 800);
      rowTimers.current.set(r.id, t);
    }
  }, [rows, projectId]);
  useEffect(() => {
    const timers = rowTimers.current;
    return () => timers.forEach(clearTimeout);
  }, []);

  function patch(id: string, p: Partial<EditRow>) {
    setRows((rs) => rs.map((r) => (r.id === id ? appliquer(r, p) : r)));
    // Édition humaine d'un champ pré-rempli → il est vérifié : on retire l'anneau ambre.
    setLowConf((s) => {
      if (![...Object.keys(p)].some((k) => s.has(`${id}:${k}`))) return s;
      const n = new Set(s);
      for (const k of Object.keys(p)) n.delete(`${id}:${k}`);
      return n;
    });
  }

  // Pré-remplit la ligne sélectionnée depuis la proposition IA (R5 : vérification ensuite).
  // Ne change PAS la source : si la source lue ≠ onglet, on avertit sans déplacer la facture.
  function appliquerLecture(rowId: string, p: FactureProposition) {
    const num = (v: string | null) => (v == null ? "" : v.replace(".", ","));
    const champs: Partial<EditRow> = {};
    if (p.numero_compteur.valeur != null) champs.compteur = p.numero_compteur.valeur;
    if (p.date_debut.valeur) champs.debut = p.date_debut.valeur;
    if (p.date_fin.valeur) champs.fin = p.date_fin.valeur;
    if (p.consommation.valeur != null) champs.conso = num(p.consommation.valeur);
    if (p.montant_ttc.valeur != null) champs.ttc = num(p.montant_ttc.valeur);
    if (p.puissance_appelee.valeur != null) champs.puissance = num(p.puissance_appelee.valeur);
    setRows((rs) => rs.map((r) => (r.id === rowId ? appliquer(r, champs) : r)));

    const map: Record<string, keyof EditRow> = {
      numero_compteur: "compteur",
      date_debut: "debut",
      date_fin: "fin",
      consommation: "conso",
      montant_ttc: "ttc",
      puissance_appelee: "puissance",
    };
    const low = new Set<string>();
    for (const [champ, k] of Object.entries(map)) {
      const c = p[champ as keyof FactureProposition];
      if (c.valeur != null && c.confiance === "basse") low.add(`${rowId}:${k}`);
    }
    setLowConf(low);

    const lue = p.source.valeur;
    const row = rows.find((r) => r.id === rowId);
    setLectureWarning(
      (lue === "gaz" || lue === "elec") && row && lue !== row.source
        ? `La facture lue semble être « ${lue === "gaz" ? "gaz" : "électricité"} », mais elle est dans l'onglet « ${row.source === "gaz" ? "gaz" : "électricité"} ». Déplacez-la au besoin ; la source n'a pas été changée.`
        : null,
    );
  }
  // Applique un patch + propose montant av.tx = ttc ÷ taux tant que non corrigé.
  function appliquer(r: EditRow, p: Partial<EditRow>): EditRow {
    const n = { ...r, ...p };
    if ("ttc" in p && !n.avtxManuel) {
      const ttcN = parseNombreFr(n.ttc);
      n.avtx = ttcN != null ? nombreFr(ttcN / TAUX_TAXE, 2) : "";
    }
    return n;
  }

  // Focus d'une case (clé `${id}:${champ}`) après création d'une ligne (Tab) ou depuis le
  // grand tableau (« Corriger »). Cible dans un ref (pas d'état) ; l'effet se déclenche au
  // changement de `rows`/`onglet`, focalise une fois la case rendue, puis vide le ref.
  const cellRefs = useRef<Map<string, HTMLInputElement | null>>(new Map());
  const pendingFocus = useRef<string | null>(null);
  function registerCell(id: string, field: string, el: HTMLInputElement | null) {
    cellRefs.current.set(`${id}:${field}`, el);
  }

  // Crée une ligne (même source/compteur, début = lendemain de la dernière fin) et renvoie son id.
  async function ajouterLigne(source: "gaz" | "elec", compteur: string, dateDebut: string | null) {
    setAdding(true);
    try {
      const row = await createFacture(projectId, {
        source,
        numero_compteur: compteur || null,
        date_debut: dateDebut,
      });
      setRows((rs) => [...rs, fromDb(row)]);
      return row.id;
    } finally {
      setAdding(false);
    }
  }
  async function ajouterCompteur(source: "gaz" | "elec") {
    const num = window.prompt("Numéro du nouveau compteur :");
    if (num == null) return;
    await ajouterLigne(source, num.trim(), null);
  }

  // Renomme le compteur d'un groupe (toutes ses factures). Confirmées → avertir : elles
  // repasseront en brouillon (l'autosave par ligne force « brouillon » au prochain update).
  function renommerCompteur(source: "gaz" | "elec", ancien: string, nouveau: string) {
    if (nouveau === ancien) return;
    const grp = rows.filter((r) => r.source === source && r.compteur === ancien);
    if (grp.length === 0) return;
    if (
      grp.some((r) => r.statut === "confirme") &&
      !window.confirm("Changer le numéro de compteur rouvrira ses factures confirmées. Continuer ?")
    )
      return;
    setRows((rs) =>
      rs.map((r) => (r.source === source && r.compteur === ancien ? appliquer(r, { compteur: nouveau }) : r)),
    );
  }

  async function confirmer(r: EditRow) {
    // Annule la sauvegarde en attente AVANT de confirmer, et verrouille rowSaved pour que
    // l'effet ne reprogramme pas de save « brouillon » après le confirm (course brief §6).
    annulerTimer(r.id);
    rowSaved.current[r.id] = JSON.stringify(toPayload(r));
    await confirmFacture(r.id, projectId, toPayload(r));
    setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, statut: "confirme" } : x)));
  }
  async function rouvrir(r: EditRow) {
    annulerTimer(r.id);
    await setStatutAction(r.id, projectId, "brouillon");
    setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, statut: "brouillon" } : x)));
  }
  // Confirmation en groupe : confirme les lignes « prêtes » (même garde anti-course par ligne).
  async function confirmerGroupe(pretes: EditRow[]) {
    for (const r of pretes) {
      annulerTimer(r.id);
      rowSaved.current[r.id] = JSON.stringify(toPayload(r));
    }
    await Promise.all(pretes.map((r) => confirmFacture(r.id, projectId, toPayload(r))));
    const ids = new Set(pretes.map((r) => r.id));
    setRows((rs) => rs.map((x) => (ids.has(x.id) ? { ...x, statut: "confirme" } : x)));
  }
  async function supprimer(r: EditRow) {
    if (!confirm("Supprimer cette facture ?")) return;
    setRows((rs) => rs.filter((x) => x.id !== r.id));
    delete rowSaved.current[r.id];
    await deleteFacture(r.id, projectId);
  }

  // Autosave des textes/titres de la section 4 (débouncé + blur).
  const [s4Error, setS4Error] = useState<string | null>(null);
  const saveS4 = async (v: Section4Texts) => {
    const { error } = await saveSection4Texts(projectId, v);
    setS4Error(error);
    if (error) throw new Error(error);
  };
  const s4Status = useAutosave(s4, saveS4);
  const flushS4 = () => void saveS4(s4).catch(() => {});

  // --- Aperçu normalisé + bilan (client, instantané) ------------------------
  const brouillons = rows.filter((r) => r.statut !== "confirme").length;
  const facturesNorm: FactureNorm[] = useMemo(
    () =>
      rows
        .filter((r) => r.debut && r.fin)
        .map((r) => ({
          source: r.source,
          compteur: r.compteur,
          debut: new Date(`${r.debut}T00:00:00Z`),
          fin: new Date(`${r.fin}T00:00:00Z`),
          consommation: parseNombreFr(r.conso),
          coutAvtx: parseNombreFr(r.avtx),
        })),
    [rows],
  );
  const { bilan, avertsGaz, avertsElec, repGaz, repElec } = useMemo(() => {
    if (anneeNum == null)
      return {
        bilan: null as Bilan | null,
        avertsGaz: [] as string[],
        avertsElec: [] as string[],
        repGaz: null as RepartitionMois[] | null,
        repElec: null as RepartitionMois[] | null,
      };
    const all = avertissements(facturesNorm, anneeNum);
    return {
      // Aperçu live : dérivés calculés sur les facteurs/superficie COURANTS (brouillon inclus) ;
      // la confirmation (s4_donnees_statut) ne gate que l'export, pas l'aperçu.
      bilan: construireBilan(normaliser(facturesNorm, anneeNum), anneeNum, pcsNum, {
        facteurGesGaz: strToNum(facteurs.gaz),
        facteurGesElec: strToNum(facteurs.elec),
        superficiePi2,
      }),
      // Chaque message est étiqueté « (gaz) » ou « (électricité) » → on l'affiche dans son onglet.
      avertsGaz: all.filter((a) => a.includes("(gaz")),
      avertsElec: all.filter((a) => a.includes("(électricité")),
      // Répartition mois→factures (cellules cliquables du grand tableau). Inclut les brouillons.
      repGaz: repartitionMois(facturesNorm, "gaz", anneeNum),
      repElec: repartitionMois(facturesNorm, "elec", anneeNum),
    };
  }, [facturesNorm, anneeNum, pcsNum, facteurs.gaz, facteurs.elec, superficiePi2]);

  // Degrés-jours courants (pour l'aperçu des figures A/B/C) : null si l'année de référence
  // ne correspond pas à l'année enregistrée avec les DJ (évite d'associer des DJ à la mauvaise année).
  const djApercu = useMemo(() => {
    const anneeOk = djAnneeSaved == null || anneeNum == null || djAnneeSaved === anneeNum;
    return { chauffage: strsToNums(djCh) as Serie, climatisation: strsToNums(djCl) as Serie, anneeOk };
  }, [djCh, djCl, djAnneeSaved, anneeNum]);
  const anneeMismatch = djAnneeSaved != null && anneeNum != null && djAnneeSaved !== anneeNum;

  // Avertissements de cohérence (Q9 + US-38) — non bloquants, affichés sur l'onglet Bilan.
  const coherence = useMemo(
    () => [
      ...bilanCoherence(bilan),
      ...coherenceCompteurs(facturesNorm, compteurs),
      ...coutUniteAberrant(facturesNorm),
    ],
    [bilan, facturesNorm, compteurs],
  );

  // --- Autosave bloc DJ+facteurs → repasse « brouillon » (R1) --------------------
  const s4DonneesSaved = useRef(
    JSON.stringify({ djCh: djToStrings(initialDj?.chauffage), djCl: djToStrings(initialDj?.climatisation), facteurs: {
      gaz: numToStr(initialFacteurs.gaz), gazSource: initialFacteurs.gazSource, elec: numToStr(initialFacteurs.elec), elecSource: initialFacteurs.elecSource,
    } }),
  );
  const [s4DonneesError, setS4DonneesError] = useState<string | null>(null);
  useEffect(() => {
    const ser = JSON.stringify({ djCh, djCl, facteurs });
    if (ser === s4DonneesSaved.current) return;
    setS4Statut("brouillon"); // toute modif → brouillon immédiatement (le Word ignore alors DJ/facteurs)
    const t = setTimeout(async () => {
      const chAll = strsToNums(djCh);
      const clAll = strsToNums(djCl);
      const vide = chAll.every((v) => v == null) && clAll.every((v) => v == null);
      const { error } = await saveS4Donnees(projectId, {
        degres_jours: vide ? null : { annee: anneeNum, chauffage: chAll, climatisation: clAll },
        facteur_ges_gaz: strToNum(facteurs.gaz),
        facteur_ges_gaz_source: facteurs.gazSource.trim() || null,
        facteur_ges_elec: strToNum(facteurs.elec),
        facteur_ges_elec_source: facteurs.elecSource.trim() || null,
      });
      setS4DonneesError(error);
      if (!error) s4DonneesSaved.current = ser;
    }, 800);
    return () => clearTimeout(t);
  }, [djCh, djCl, facteurs, anneeNum, projectId]);

  async function confirmerS4Donnees() {
    await setS4DonneesStatut(projectId, "confirme");
    setS4Statut("confirme");
  }
  async function rouvrirS4Donnees() {
    await setS4DonneesStatut(projectId, "brouillon");
    setS4Statut("brouillon");
  }
  function viderDj() {
    setDjCh(djToStrings(undefined));
    setDjCl(djToStrings(undefined));
  }

  const source: "gaz" | "elec" = onglet === "elec" ? "elec" : "gaz";
  const groupes = useMemo(() => grouperParCompteur(rows.filter((r) => r.source === source)), [rows, source]);

  // Focus différé d'une case (après Tab-création ou « Corriger » depuis le grand tableau).
  useEffect(() => {
    if (!pendingFocus.current) return;
    const el = cellRefs.current.get(pendingFocus.current);
    if (el) {
      el.focus();
      el.select?.();
      pendingFocus.current = null;
    }
  }, [rows, onglet]);

  // Retrouve la facture d'une contribution du grand tableau (par source + compteur + période).
  function resoudreLigne(src: "gaz" | "elec", compteur: string, debutIso: string, finIso: string) {
    return rows.find(
      (r) => r.source === src && r.compteur === compteur && r.debut === debutIso && r.fin === finIso,
    );
  }
  // « Corriger » : ouvre le bon onglet, sélectionne la ligne, place le curseur (conso ou montant).
  // Facture confirmée → on la rouvre d'abord.
  async function corriger(r: EditRow, champ: "conso" | "ttc") {
    if (r.statut === "confirme") await rouvrir(r);
    changeOnglet(r.source);
    setSelectedId(r.id);
    pendingFocus.current = `${r.id}:${champ}`;
  }

  // Résumé de confirmation en groupe d'une source. « Prête » = brouillon + dates valides +
  // conso + montant av.tx présents + aucun chevauchement sur son compteur.
  const resume = useMemo(() => {
    const srcRows = rows.filter((r) => r.source === source);
    const chevauche = new Set<string>();
    if (anneeNum != null)
      for (const cpt of new Set(srcRows.map((r) => r.compteur))) {
        const fn = facturesNorm.filter((f) => f.source === source && f.compteur === cpt);
        if (couverture(fn, source, anneeNum).some((m) => m.chevauchement)) chevauche.add(cpt);
      }
    const raison = (r: EditRow): string | null => {
      if (!r.debut || !r.fin) return "dates manquantes";
      if (dayNum(r.fin) < dayNum(r.debut)) return "fin de période avant le début";
      if (parseNombreFr(r.conso) == null) return "consommation manquante";
      if (parseNombreFr(r.avtx) == null) return "montant avant taxes manquant";
      if (chevauche.has(r.compteur)) return "chevauchement de périodes sur le compteur";
      return null;
    };
    const pretes: EditRow[] = [];
    const exclues: { r: EditRow; raison: string }[] = [];
    for (const r of srcRows) {
      if (r.statut === "confirme") continue;
      const x = raison(r);
      if (x) exclues.push({ r, raison: x });
      else pretes.push(r);
    }
    let totalConso = 0;
    let totalAvtx = 0;
    for (const r of pretes) {
      totalConso += parseNombreFr(r.conso) ?? 0;
      totalAvtx += parseNombreFr(r.avtx) ?? 0;
    }
    // Mois encore incomplets une fois les prêtes confirmées (confirmées + prêtes retenues).
    let incomplets: number[] = [];
    if (anneeNum != null) {
      const pretesIds = new Set(pretes.map((r) => r.id));
      const fn: FactureNorm[] = srcRows
        .filter((r) => r.debut && r.fin)
        .map((r) => ({
          source: r.source,
          compteur: r.compteur,
          debut: new Date(`${r.debut}T00:00:00Z`),
          fin: new Date(`${r.fin}T00:00:00Z`),
          consommation: parseNombreFr(r.conso),
          coutAvtx: parseNombreFr(r.avtx),
          retenue: r.statut === "confirme" || pretesIds.has(r.id),
        }));
      incomplets = couverture(fn, source, anneeNum)
        .map((m, i) => ({ m, i }))
        .filter((x) => etatBande(x.m) !== "vert")
        .map((x) => x.i);
    }
    return { pretes, exclues, totalConso, totalAvtx, incomplets };
  }, [rows, source, facturesNorm, anneeNum]);

  return (
    <div className="flex flex-col gap-6">
      {/* Réglages énergie — au-dessus des onglets */}
      <fieldset className="flex flex-col gap-3 rounded-md border border-n200 p-4">
        <legend className="px-1 text-sm font-semibold text-navy">Réglages énergie</legend>
        <div className="flex flex-wrap gap-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-navy">Année de référence</span>
            <input
              type="number"
              aria-label="Année de référence"
              value={annee}
              placeholder="ex. 2024"
              onChange={(e) => setAnnee(e.target.value)}
              className="h-11 w-40 rounded-md border border-n200 bg-n0 px-3 text-navy outline-none focus:border-navy"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-navy">Pouvoir calorifique (MJ/m³)</span>
            <input
              type="number"
              step="0.01"
              aria-label="Pouvoir calorifique"
              value={pcs}
              onChange={(e) => setPcs(e.target.value)}
              className="h-11 w-40 rounded-md border border-n200 bg-n0 px-3 text-navy outline-none focus:border-navy"
            />
          </label>
        </div>
      </fieldset>

      {/* Onglets Gaz | Électricité | Bilan et textes */}
      <nav className="flex gap-1 border-b border-n200" role="tablist">
        {([
          ["gaz", "Gaz"],
          ["elec", "Électricité"],
          ["bilan", "Bilan et textes"],
        ] as [Onglet, string][]).map(([o, label]) => (
          <button
            key={o}
            type="button"
            role="tab"
            aria-selected={onglet === o}
            onClick={() => changeOnglet(o)}
            className={`-mb-px border-b-2 px-4 py-2.5 text-sm font-medium ${
              onglet === o ? "border-amber text-navy" : "border-transparent text-n500 hover:text-navy"
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      {onglet === "bilan" ? (
        <div className="flex flex-col gap-6">
          <Section4Bloc
            annee={anneeNum}
            bilan={bilan}
            brouillons={brouillons}
            titre={titre}
            onTitre={setTitre}
            s4={s4}
            onS4={(p) => setS4((x) => ({ ...x, ...p }))}
            onBlur={flushS4}
            status={s4Status}
            error={s4Error}
            repGaz={repGaz}
            repElec={repElec}
            resoudreLigne={resoudreLigne}
            onCorriger={corriger}
          />
          <DonneesS4Bloc
            djCh={djCh}
            djCl={djCl}
            onDj={(kind, i, v) => (kind === "ch" ? setDjCh : setDjCl)((a) => a.map((x, j) => (j === i ? v : x)))}
            onCollerDj={(ch, cl) => { setDjCh(ch); setDjCl(cl); }}
            facteurs={facteurs}
            onFacteurs={(p) => setFacteurs((f) => ({ ...f, ...p }))}
            annee={anneeNum}
            djAnnee={djAnneeSaved}
            anneeMismatch={anneeMismatch}
            onViderDj={viderDj}
            statut={s4Statut}
            onConfirmer={confirmerS4Donnees}
            onRouvrir={rouvrirS4Donnees}
            error={s4DonneesError}
          />
          <FiguresApercu bilan={bilan} dj={djApercu} />
          <TableauxApercu bilan={bilan} superficiePi2={superficiePi2} facteursPresents={strToNum(facteurs.gaz) != null && strToNum(facteurs.elec) != null} />
          <CoherenceApercu messages={coherence} />
        </div>
      ) : (
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start" data-onglet={source}>
          <div className="flex min-w-0 flex-1 flex-col gap-5">
            {/* Confirmation en groupe de la source */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-lg font-bold text-navy">
                Factures de {source === "gaz" ? "gaz naturel" : "l’électricité"}
              </h2>
              <button
                type="button"
                onClick={() => setResumeOuvert((v) => !v)}
                className="h-10 rounded-md bg-amber px-4 text-sm font-medium text-navy hover:bg-amber-hover"
              >
                Vérifier et confirmer les factures de {source === "gaz" ? "gaz" : "l’électricité"}
              </button>
            </div>
            {resumeOuvert && (
              <ResumeGroupe
                source={source}
                resume={resume}
                onConfirmer={async () => {
                  await confirmerGroupe(resume.pretes);
                  setResumeOuvert(false);
                }}
                onAnnuler={() => setResumeOuvert(false)}
              />
            )}

            {/* Avertissements de cohérence de CETTE source (non bloquants) */}
            {(source === "gaz" ? avertsGaz : avertsElec).length > 0 && (
              <div className="flex flex-col gap-1 rounded-md bg-amber-tint p-3 text-sm text-warning" role="alert">
                {(source === "gaz" ? avertsGaz : avertsElec).map((a, i) => (
                  <span key={i}>⚠ {a}</span>
                ))}
              </div>
            )}

            {groupes.length === 0 ? (
              <p className="text-sm text-n500">
                Aucune facture de {source === "gaz" ? "gaz" : "l’électricité"}. Ajoutez un compteur pour commencer.
              </p>
            ) : (
              groupes.map((g) => (
                <CompteurBloc
                  key={g.compteur || "__sans__"}
                  source={source}
                  compteur={g.compteur}
                  rows={g.rows}
                  annee={anneeNum}
                  anneeReference={anneeNum}
                  adding={adding}
                  selectedId={selectedId}
                  lowConf={lowConf}
                  onSelect={setSelectedId}
                  onRename={(nouveau) => renommerCompteur(source, g.compteur, nouveau)}
                  onPatch={patch}
                  onConfirm={confirmer}
                  onRouvrir={rouvrir}
                  onDelete={supprimer}
                  onAjouter={() => {
                    const last = g.rows[g.rows.length - 1];
                    return ajouterLigne(source, g.compteur, last?.fin ? lendemain(last.fin) : null);
                  }}
                  onTabCreate={async () => {
                    const last = g.rows[g.rows.length - 1];
                    const id = await ajouterLigne(source, g.compteur, last?.fin ? lendemain(last.fin) : null);
                    if (id) pendingFocus.current = `${id}:debut`;
                  }}
                  registerCell={registerCell}
                />
              ))
            )}

            <button
              type="button"
              onClick={() => ajouterCompteur(source)}
              disabled={adding}
              className="h-11 self-start rounded-md border border-navy px-4 text-sm font-medium text-navy hover:bg-n50 disabled:opacity-50"
            >
              + Ajouter un compteur
            </button>
          </div>

          {/* Panneau fichier de la ligne sélectionnée (US-32 + lecture IA 7b) */}
          <aside className="w-full lg:sticky lg:top-4 lg:w-[380px] lg:shrink-0">
            <FacturePanneau
              projectId={projectId}
              row={rows.find((r) => r.id === selectedId) ?? null}
              warning={lectureWarning}
              onFichier={(path, type) => {
                setRows((rs) => rs.map((r) => (r.id === selectedId ? { ...r, fichierPath: path, fichierType: type } : r)));
              }}
              onLecture={(p) => selectedId && appliquerLecture(selectedId, p)}
            />
          </aside>
        </div>
      )}
    </div>
  );
}

function grouperParCompteur(srcRows: EditRow[]): { compteur: string; rows: EditRow[] }[] {
  const groupes: { compteur: string; rows: EditRow[] }[] = [];
  for (const r of srcRows) {
    let g = groupes.find((g) => g.compteur === r.compteur);
    if (!g) {
      g = { compteur: r.compteur, rows: [] };
      groupes.push(g);
    }
    g.rows.push(r);
  }
  return groupes;
}

// ---------------------------------------------------------------------------
// Bloc d'un compteur : en-tête (numéro éditable) + grille de factures + ajout en bas.
const GRID_GAZ = "md:grid-cols-[10rem_10rem_3.5rem_7rem_8rem_8rem_minmax(11rem,1fr)]";
const GRID_ELEC = "md:grid-cols-[10rem_10rem_3.5rem_7rem_8rem_8rem_6rem_minmax(11rem,1fr)]";

function CompteurBloc({
  source,
  compteur,
  rows,
  annee,
  anneeReference,
  adding,
  selectedId,
  lowConf,
  onSelect,
  onRename,
  onPatch,
  onConfirm,
  onRouvrir,
  onDelete,
  onAjouter,
  onTabCreate,
  registerCell,
}: {
  source: "gaz" | "elec";
  compteur: string;
  rows: EditRow[];
  annee: number | null;
  anneeReference: number | null;
  adding: boolean;
  selectedId: string | null;
  lowConf: Set<string>;
  onSelect: (id: string) => void;
  onRename: (nouveau: string) => void;
  onPatch: (id: string, p: Partial<EditRow>) => void;
  onConfirm: (r: EditRow) => void;
  onRouvrir: (r: EditRow) => void;
  onDelete: (r: EditRow) => void;
  onAjouter: () => void;
  onTabCreate: () => void;
  registerCell: (id: string, field: string, el: HTMLInputElement | null) => void;
}) {
  // `compteur` fait partie de la `key` du bloc → un renommage remonte le composant et
  // réinitialise `num` ; pas de synchronisation d'effet nécessaire.
  const [num, setNum] = useState(compteur);
  const grid = source === "elec" ? GRID_ELEC : GRID_GAZ;

  // Bande de couverture 12 mois (inclut les brouillons) via la fonction pure partagée.
  const cov = useMemo(() => {
    if (annee == null) return null;
    const fn: FactureNorm[] = rows
      .filter((r) => r.debut && r.fin)
      .map((r) => ({
        source,
        compteur,
        debut: new Date(`${r.debut}T00:00:00Z`),
        fin: new Date(`${r.fin}T00:00:00Z`),
        consommation: parseNombreFr(r.conso),
        coutAvtx: parseNombreFr(r.avtx),
      }));
    return couverture(fn, source, annee);
  }, [rows, source, compteur, annee]);

  return (
    <section className="flex flex-col gap-3 rounded-md border border-n200 bg-n0 p-3" data-compteur={compteur || "sans-numero"}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-medium text-n500">Compteur</span>
        <input
          aria-label="Numéro de compteur"
          value={num}
          placeholder="Sans numéro"
          onChange={(e) => setNum(e.target.value)}
          onBlur={() => onRename(num.trim())}
          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
          className="h-9 w-40 rounded-md border border-n200 bg-n0 px-2 text-sm font-mono text-navy outline-none focus:border-navy"
        />
        <span className="text-xs text-n500">{rows.length} facture{rows.length > 1 ? "s" : ""}</span>
      </div>

      {cov && <Bande cov={cov} />}

      {/* En-tête de colonnes (desktop) */}
      <div className={`hidden gap-2 px-0 text-[11px] font-medium text-n500 md:grid ${grid}`}>
        <span>Début</span>
        <span>Fin</span>
        <span>Jours</span>
        <span>{source === "gaz" ? "Conso (m³)" : "Conso (kWh)"}</span>
        <span>Total taxes incl.</span>
        <span>Av. taxes</span>
        {source === "elec" && <span>Puissance</span>}
        <span>État</span>
      </div>

      <ul className="flex flex-col gap-2 md:gap-1">
        {rows.map((r, i) => (
          <FactureLigne
            key={r.id}
            r={r}
            grid={grid}
            source={source}
            anneeReference={anneeReference}
            jours={joursPeriode(r)}
            isLast={i === rows.length - 1}
            selected={selectedId === r.id}
            lowConf={lowConf}
            onSelect={() => onSelect(r.id)}
            onPatch={(p) => onPatch(r.id, p)}
            onConfirm={() => onConfirm(r)}
            onRouvrir={() => onRouvrir(r)}
            onDelete={() => onDelete(r)}
            onTabCreate={onTabCreate}
            registerCell={registerCell}
          />
        ))}
      </ul>

      <button
        type="button"
        onClick={onAjouter}
        disabled={adding}
        className="h-10 self-start rounded-md bg-amber px-3 text-sm font-medium text-navy hover:bg-amber-hover disabled:opacity-50"
      >
        + Ajouter une facture
      </button>
    </section>
  );
}

// Une ligne de la grille. Parcours Tab : Début → Fin → conso → Total → (Puissance) → ligne
// suivante. Calendrier, Av.tx et boutons sont hors parcours (tabIndex={-1}).
function FactureLigne({
  r,
  grid,
  source,
  anneeReference,
  jours,
  isLast,
  selected,
  lowConf,
  onSelect,
  onPatch,
  onConfirm,
  onRouvrir,
  onDelete,
  onTabCreate,
  registerCell,
}: {
  r: EditRow;
  grid: string;
  source: "gaz" | "elec";
  anneeReference: number | null;
  jours: number | null;
  isLast: boolean;
  selected: boolean;
  lowConf: Set<string>;
  onSelect: () => void;
  onPatch: (p: Partial<EditRow>) => void;
  onConfirm: () => void;
  onRouvrir: () => void;
  onDelete: () => void;
  onTabCreate: () => void;
  registerCell: (id: string, field: string, el: HTMLInputElement | null) => void;
}) {
  const locked = r.statut === "confirme";
  const low = (f: keyof EditRow) => lowConf.has(`${r.id}:${f}`);
  const inp = (f: keyof EditRow) =>
    `h-10 w-full rounded-md border border-n200 bg-n0 px-2 text-sm text-navy outline-none focus:border-navy disabled:bg-n50 disabled:text-n500 tabular-nums ${low(f) ? "ring-1 ring-warning" : ""}`;
  // Tab sur la dernière case de la dernière ligne (non vide) → crée une ligne.
  const onLastKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Tab" && !e.shiftKey && isLast && !locked && rowHasData(r)) {
      e.preventDefault();
      onTabCreate();
    }
  };

  return (
    <li
      data-facture-row
      data-selected={selected || undefined}
      onFocusCapture={onSelect}
      onClick={onSelect}
      className={`grid grid-cols-1 items-start gap-x-3 gap-y-2 rounded-md border p-2 md:gap-2 md:p-1 ${selected ? "border-info bg-info-tint/40" : "border-n100 md:border-transparent"} ${grid}`}
    >
      <Cell label="Début">
        <DateInput
          value={r.debut}
          anneeReference={anneeReference}
          disabled={locked}
          onChange={(iso) => onPatch({ debut: iso })}
          ariaLabel="Début de période"
          inputRef={(el) => registerCell(r.id, "debut", el)}
          lowConf={low("debut")}
        />
      </Cell>
      <Cell label="Fin">
        <DateInput
          value={r.fin}
          anneeReference={anneeReference}
          disabled={locked}
          onChange={(iso) => onPatch({ fin: iso })}
          ariaLabel="Fin de période"
          lowConf={low("fin")}
        />
      </Cell>
      <Cell label="Jours">
        <span data-jours className="flex h-10 items-center justify-center rounded-md bg-n50 text-sm font-mono text-navy">
          {jours ?? "—"}
        </span>
      </Cell>
      <Cell label={source === "gaz" ? "Conso (m³)" : "Conso (kWh)"}>
        <input ref={(el) => registerCell(r.id, "conso", el)} aria-label="Consommation" value={r.conso} inputMode="decimal" disabled={locked} onChange={(e) => onPatch({ conso: e.target.value })} className={inp("conso")} />
      </Cell>
      <Cell label="Total taxes incl. ($)">
        <input
          ref={(el) => registerCell(r.id, "ttc", el)}
          aria-label="Montant taxes incluses"
          value={r.ttc}
          inputMode="decimal"
          disabled={locked}
          onChange={(e) => onPatch({ ttc: e.target.value })}
          onKeyDown={source === "gaz" ? onLastKeyDown : undefined}
          className={inp("ttc")}
        />
      </Cell>
      <Cell label="Av. taxes ($)">
        <div className="flex items-center gap-1">
          <input
            aria-label="Montant avant taxes"
            value={r.avtx}
            inputMode="decimal"
            tabIndex={-1}
            disabled={locked}
            onChange={(e) => onPatch({ avtx: e.target.value, avtxManuel: true })}
            className={inp("avtx")}
          />
          {r.avtxManuel && r.ttc.trim() && !locked && (
            <button type="button" tabIndex={-1} aria-label="Recalculer le montant avant taxes" onClick={() => onPatch({ avtxManuel: false, avtx: parseNombreFr(r.ttc) != null ? nombreFr(parseNombreFr(r.ttc)! / TAUX_TAXE, 2) : "" })} className="text-xs text-info underline">↺</button>
          )}
          {!r.avtxManuel && r.avtx && <span className="rounded-sm bg-info-tint px-1 text-[10px] text-info">calc.</span>}
        </div>
      </Cell>
      {source === "elec" && (
        <Cell label="Puissance (kW)">
          <input
            aria-label="Puissance appelée"
            value={r.puissance}
            inputMode="decimal"
            disabled={locked}
            onChange={(e) => onPatch({ puissance: e.target.value })}
            onKeyDown={onLastKeyDown}
            className={inp("puissance")}
          />
        </Cell>
      )}
      <Cell label="État" className="md:flex-row md:flex-wrap md:items-center md:gap-2">
        <StatutBadge statut={r.statut} />
        {locked ? (
          <button type="button" tabIndex={-1} onClick={onRouvrir} className="h-9 rounded-md border border-navy px-3 text-xs font-medium text-navy hover:bg-n50">Rouvrir</button>
        ) : (
          <button type="button" tabIndex={-1} onClick={onConfirm} className="h-9 rounded-md bg-amber px-3 text-xs font-medium text-navy hover:bg-amber-hover">Confirmer</button>
        )}
        <button type="button" tabIndex={-1} onClick={onDelete} aria-label="Supprimer la facture" className="text-xs text-error underline underline-offset-2">Suppr.</button>
      </Cell>
    </li>
  );
}

function Cell({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`flex flex-col gap-1 ${className ?? ""}`}>
      <span className="text-[11px] font-medium text-n500 md:hidden">{label}</span>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Bande de couverture 12 mois d'un compteur. Jamais la couleur seule (a11y) : icône + texte.
type EtatBande = "vert" | "ambre" | "rouge";
function etatBande(c: MoisCouverture): EtatBande {
  if (c.chevauchement) return "rouge";
  if (c.trou || !c.couvertConso || !c.couvertCout) return "ambre";
  return "vert";
}
function raisonBande(c: MoisCouverture, e: EtatBande): string {
  if (e === "rouge") return "chevauchement de périodes";
  if (c.trou) return `${c.jours - c.joursCouverts} jour(s) non couvert(s)`;
  if (!c.couvertConso && !c.couvertCout) return "consommation et coût manquants";
  if (!c.couvertConso) return "consommation manquante";
  return "coût manquant";
}
function Bande({ cov }: { cov: MoisCouverture[] }) {
  const details = cov
    .map((c, i) => ({ i, c, e: etatBande(c) }))
    .filter((x) => x.e !== "vert");
  return (
    <div className="flex flex-col gap-1">
      <div className="grid grid-cols-12 gap-0.5" role="group" aria-label="Couverture des 12 mois">
        {cov.map((c, i) => {
          const e = etatBande(c);
          const cls =
            e === "vert"
              ? "bg-success-tint text-success"
              : e === "ambre"
                ? "bg-amber-tint text-warning"
                : "bg-error-tint text-error";
          const icon = e === "vert" ? "✓" : e === "ambre" ? "!" : "✕";
          const mot = e === "vert" ? "complet" : e === "ambre" ? "incomplet" : "chevauchement";
          return (
            <div
              key={i}
              data-mois-bande={MOIS[i]}
              data-etat={e}
              title={`${MOIS_LONG[i]} : ${mot}`}
              className={`flex flex-col items-center rounded-sm px-0.5 py-1 text-[10px] font-medium leading-tight ${cls}`}
            >
              <span>{MOIS[i]}</span>
              <span aria-hidden>{icon}</span>
              <span className="sr-only">{mot}</span>
            </div>
          );
        })}
      </div>
      {details.length > 0 && (
        <ul className="flex flex-col gap-0.5 text-[11px] text-n500">
          {details.map(({ i, c, e }) => (
            <li key={i}>
              {MOIS_LONG[i]} : {raisonBande(c, e)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Résumé de confirmation en groupe (in-page, pas window.confirm). Rien n'est confirmé sans
// le clic final ; les exclues restent brouillon avec leur raison.
function ResumeGroupe({
  source,
  resume,
  onConfirmer,
  onAnnuler,
}: {
  source: "gaz" | "elec";
  resume: {
    pretes: EditRow[];
    exclues: { r: EditRow; raison: string }[];
    totalConso: number;
    totalAvtx: number;
    incomplets: number[];
  };
  onConfirmer: () => void;
  onAnnuler: () => void;
}) {
  const unite = source === "gaz" ? "m³" : "kWh";
  const { pretes, exclues, totalConso, totalAvtx, incomplets } = resume;
  return (
    <div className="flex flex-col gap-3 rounded-md border border-navy bg-n50 p-4" data-resume-groupe role="dialog" aria-label="Résumé de confirmation">
      <p className="text-sm font-semibold text-navy">
        {pretes.length} facture{pretes.length > 1 ? "s" : ""} prête{pretes.length > 1 ? "s" : ""} à confirmer.
      </p>
      {pretes.length > 0 && (
        <p className="text-sm text-navy tabular-nums">
          Total saisi : <strong>{nombreFr(totalConso, 0)} {unite}</strong> · <strong>{montantFr(totalAvtx)}</strong> (av.tx)
        </p>
      )}
      {incomplets.length > 0 && (
        <p className="text-xs text-warning">
          Mois encore incomplets après confirmation : {incomplets.map((i) => MOIS[i]).join(", ")}.
        </p>
      )}
      {exclues.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-n500">Exclues (restent brouillon) :</span>
          <ul className="flex flex-col gap-0.5 text-xs text-n500">
            {exclues.map(({ r, raison }) => (
              <li key={r.id}>
                {r.compteur || "Sans numéro"}
                {r.debut ? ` — ${r.debut}` : ""} : {raison}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onConfirmer}
          disabled={pretes.length === 0}
          className="h-10 rounded-md bg-amber px-4 text-sm font-medium text-navy hover:bg-amber-hover disabled:opacity-50"
        >
          Confirmer {pretes.length} facture{pretes.length > 1 ? "s" : ""}
        </button>
        <button type="button" onClick={onAnnuler} className="h-10 rounded-md border border-navy px-4 text-sm font-medium text-navy hover:bg-n0">
          Annuler
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Panneau fichier de la ligne sélectionnée : réutilise FactureFichier (téléversement,
// zoom/rotation, « Lire la facture (IA) ») ; la lecture pré-remplit la ligne sélectionnée.
function FacturePanneau({
  projectId,
  row,
  warning,
  onFichier,
  onLecture,
}: {
  projectId: string;
  row: EditRow | null;
  warning: string | null;
  onFichier: (path: string | null, type: string | null) => void;
  onLecture: (p: FactureProposition) => void;
}) {
  if (!row)
    return (
      <div className="rounded-md border border-dashed border-n200 p-4 text-sm text-n500">
        Sélectionnez une facture (clic ou tabulation) pour voir ou téléverser son fichier.
      </div>
    );
  const locked = row.statut === "confirme";
  return (
    <div className="flex flex-col gap-2" data-panneau-fichier>
      <div className="text-xs text-n500">
        Fichier de la facture sélectionnée{row.compteur ? ` (compteur ${row.compteur})` : ""}
      </div>
      {warning && (
        <p className="rounded-md bg-amber-tint px-3 py-2 text-xs text-warning" role="alert">
          ⚠ {warning}
        </p>
      )}
      <FactureFichier
        key={row.id}
        factureId={row.id}
        projectId={projectId}
        disabled={locked}
        path={row.fichierPath}
        type={row.fichierType}
        onChange={onFichier}
        onLecture={onLecture}
      />
      {locked && <p className="text-xs text-success">Facture confirmée — fichier consultable, non modifiable.</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Section 4 : textes rédigés à la main + grand tableau (= tableau 3 du rapport). Le tableau
// lit construireBilan — l'écran et le Word partagent la même source (R6/R7).
const MOIS_LONG = [
  "Janvier","Février","Mars","Avril","Mai","Juin",
  "Juillet","Août","Septembre","Octobre","Novembre","Décembre",
];
const NBSP = " ";
const fmtEnt = (v: Cell) => (v == null ? null : nombreFr(v, 0));
const fmtCout = (v: Cell) => (v == null ? null : montantFr(v)); // 2 déc. + « $ »
const fmtCoutTot = (v: Cell) => (v == null ? null : `${nombreFr(v, 0)}${NBSP}$`); // entier + « $ »

// Colonnes du grand tableau : clé data-col, lecture d'un mois, format (§8.4). `click` =
// quelle source/métrique ouvrir au clic sur la cellule mensuelle (jours non cliquable).
type ClicCol = { src: "gaz" | "elec" | "total"; kind: "conso" | "cout" };
const COLS: { col: string; get: (m: BilanMois) => Cell; fmt: (v: Cell) => string | null; label: string; click?: ClicCol }[] = [
  { col: "jours", get: (m) => m.jours, fmt: fmtEnt, label: "jours" },
  { col: "gaz-m3", get: (m) => m.gazM3, fmt: fmtEnt, label: "m³", click: { src: "gaz", kind: "conso" } },
  { col: "gaz-cout", get: (m) => m.gazCout, fmt: fmtCout, label: "Coût (av.tx)", click: { src: "gaz", kind: "cout" } },
  { col: "gaz-gj", get: (m) => m.gazGj, fmt: fmtEnt, label: "GN (GJ)", click: { src: "gaz", kind: "conso" } },
  { col: "gaz-kwh", get: (m) => m.gazKwh, fmt: fmtEnt, label: "kWh_équiv.", click: { src: "gaz", kind: "conso" } },
  { col: "elec-kwh", get: (m) => m.elecKwh, fmt: fmtEnt, label: "kWh", click: { src: "elec", kind: "conso" } },
  { col: "elec-cout", get: (m) => m.elecCout, fmt: fmtCout, label: "Coût (av.tx)", click: { src: "elec", kind: "cout" } },
  { col: "elec-gj", get: (m) => m.elecGj, fmt: fmtEnt, label: "ÉLE (GJ)", click: { src: "elec", kind: "conso" } },
  { col: "tot-kwh", get: (m) => m.totKwh, fmt: fmtEnt, label: "kWh", click: { src: "total", kind: "conso" } },
  { col: "tot-gj", get: (m) => m.totGj, fmt: fmtEnt, label: "GJ", click: { src: "total", kind: "conso" } },
  { col: "tot-cout", get: (m) => m.totCout, fmt: fmtCoutTot, label: "Coût totaux", click: { src: "total", kind: "cout" } },
];

// Total d'une colonne : somme des mois présents + indicateur « complet » (12 présents).
function colTotal(mois: BilanMois[], get: (m: BilanMois) => Cell): { somme: number; complet: boolean } {
  let somme = 0;
  let n = 0;
  for (const m of mois) {
    const v = get(m);
    if (v != null) {
      somme += v;
      n++;
    }
  }
  return { somme, complet: n === 12 };
}

function SaveIndicator({ status }: { status: ReturnType<typeof useAutosave> }) {
  if (status === "saving") return <span className="text-xs text-n500">Enregistrement…</span>;
  if (status === "saved") return <span className="text-xs text-success">Enregistré</span>;
  if (status === "error") return <span className="text-xs text-error">Erreur d&apos;enregistrement</span>;
  return null;
}

function TexteBloc({ label, value, onChange, onBlur }: { label: string; value: string; onChange: (v: string) => void; onBlur: () => void }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-sm font-medium text-navy">{label}</span>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        rows={3}
        className="rounded-md border border-n200 bg-n0 px-3 py-2 text-sm text-navy outline-none focus:border-navy"
      />
    </label>
  );
}

function TitreField({ label, value, placeholder, onChange, onBlur }: { label: string; value: string; placeholder: string; onChange: (v: string) => void; onBlur: () => void }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-[11px] font-medium text-n500">{label}</span>
      <div className="flex items-center gap-2">
        <input
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          className="h-10 w-full rounded-md border border-n200 bg-n0 px-3 text-sm text-navy outline-none focus:border-navy placeholder:text-n400"
        />
        {value.trim() && (
          <button type="button" onClick={() => { onChange(""); onBlur(); }} className="whitespace-nowrap text-xs text-info underline">
            Titre par défaut
          </button>
        )}
      </div>
    </label>
  );
}

function Section4Bloc({
  annee,
  bilan,
  brouillons,
  titre,
  onTitre,
  s4,
  onS4,
  onBlur,
  status,
  error,
  repGaz,
  repElec,
  resoudreLigne,
  onCorriger,
}: {
  annee: number | null;
  bilan: Bilan | null;
  brouillons: number;
  titre: string;
  onTitre: (v: string) => void;
  s4: Section4Texts;
  onS4: (p: Partial<Section4Texts>) => void;
  onBlur: () => void;
  status: ReturnType<typeof useAutosave>;
  error: string | null;
  repGaz: RepartitionMois[] | null;
  repElec: RepartitionMois[] | null;
  resoudreLigne: (src: "gaz" | "elec", compteur: string, debutIso: string, finIso: string) => EditRow | undefined;
  onCorriger: (r: EditRow, champ: "conso" | "ttc") => void;
}) {
  const [celluleOuverte, setCelluleOuverte] = useState<{ i: number; click: ClicCol } | null>(null);
  return (
    <section className="flex flex-col gap-4 rounded-md border border-n200 p-4" data-apercu>
      <div className="flex items-center justify-between">
        <h2 className="font-display text-lg font-bold text-navy">Section 4 — Référence énergétique (rapport Word)</h2>
        <SaveIndicator status={status} />
      </div>

      {error && (
        <p className="rounded-md bg-error-tint px-3 py-2 text-sm text-error" role="alert" data-s4-error>
          Échec de l&apos;enregistrement : {error}
        </p>
      )}

      <TexteBloc label="Introduction (4)" value={s4.intro} onChange={(v) => onS4({ intro: v })} onBlur={onBlur} />

      <div className="flex flex-col gap-2 border-l-2 border-n100 pl-3">
        <TexteBloc label="4.1 Consommation gaz naturel" value={s4.s41} onChange={(v) => onS4({ s41: v })} onBlur={onBlur} />
        <TitreField label="Titre du tableau gaz" value={s4.titreGaz} placeholder={TITRE_TABLEAU_GAZ_DEFAUT} onChange={(v) => onS4({ titreGaz: v })} onBlur={onBlur} />
      </div>

      <div className="flex flex-col gap-2 border-l-2 border-n100 pl-3">
        <TexteBloc label="4.2 Consommation électricité" value={s4.s42} onChange={(v) => onS4({ s42: v })} onBlur={onBlur} />
        <TitreField label="Titre du tableau électricité" value={s4.titreElec} placeholder={TITRE_TABLEAU_ELEC_DEFAUT} onChange={(v) => onS4({ titreElec: v })} onBlur={onBlur} />
      </div>

      <div className="flex flex-col gap-2 border-l-2 border-n100 pl-3">
        <TexteBloc label="4.3 Bilan énergétique" value={s4.s43} onChange={(v) => onS4({ s43: v })} onBlur={onBlur} />
      </div>

      {annee == null || bilan == null ? (
        <p className="text-sm text-n500">Choisissez une année de référence pour voir le tableau normalisé.</p>
      ) : (
        <div className="flex flex-col gap-2">
          <input
            aria-label="Titre du tableau bilan"
            value={titre}
            placeholder={titreTableauBilanDefaut(annee)}
            onChange={(e) => onTitre(e.target.value)}
            className="w-full border-b border-transparent bg-transparent font-display text-base font-bold text-navy outline-none placeholder:text-n400 hover:border-n200 focus:border-navy"
          />
          {brouillons > 0 && (
            <p className="text-xs text-warning">
              Aperçu avec les brouillons — le Word n&apos;utilise que les factures confirmées ({brouillons} brouillon{brouillons > 1 ? "s" : ""}).
            </p>
          )}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs whitespace-nowrap tabular-nums">
              <thead>
                <tr className="bg-n50 text-navy">
                  <th className="border border-n200 px-2 py-1 font-medium">Année {annee}</th>
                  <th className="border border-n200 px-2 py-1 font-medium" colSpan={1}>jours</th>
                  <th className="border border-n200 px-2 py-1 text-center font-medium" colSpan={4}>Gaz naturel</th>
                  <th className="border border-n200 px-2 py-1 text-center font-medium" colSpan={3}>Électricité</th>
                  <th className="border border-n200 px-2 py-1 text-center font-medium" colSpan={3}>Total</th>
                </tr>
                <tr className="bg-n50 text-navy">
                  <th className="border border-n200 px-2 py-1 font-medium">Mois</th>
                  {COLS.map((c) => (
                    <th key={c.col} className="border border-n200 px-2 py-1 font-medium">{c.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {bilan.mois.map((m, i) => (
                  <tr key={i} data-mois={MOIS[i]} className="text-navy">
                    <td className="border border-n200 px-2 py-1 font-medium">{MOIS_LONG[i]}</td>
                    {COLS.map((c) => (
                      <S4Cell
                        key={c.col}
                        col={c.col}
                        value={c.fmt(c.get(m))}
                        onClick={c.click ? () => setCelluleOuverte({ i, click: c.click! }) : undefined}
                      />
                    ))}
                  </tr>
                ))}
                <tr className="bg-n50 font-semibold text-navy" data-total>
                  <td className="border border-n200 px-2 py-1">Total</td>
                  {COLS.map((c) => {
                    const t = colTotal(bilan.mois, c.get);
                    return (
                      <td key={c.col} data-col={c.col} className="border border-n200 px-2 py-1">
                        {c.fmt(t.somme)}
                        {!t.complet && <span className="ml-1 text-[10px] text-warning">(incomplet)</span>}
                      </td>
                    );
                  })}
                </tr>
              </tbody>
            </table>
          </div>

          {celluleOuverte && (
            <MoisPanneau
              i={celluleOuverte.i}
              click={celluleOuverte.click}
              repGaz={repGaz}
              repElec={repElec}
              resoudreLigne={resoudreLigne}
              onCorriger={onCorriger}
              onFermer={() => setCelluleOuverte(null)}
            />
          )}
        </div>
      )}
    </section>
  );
}

function S4Cell({ col, value, onClick }: { col: string; value: string | null; onClick?: () => void }) {
  const base = "border border-n200 px-2 py-1";
  const inner =
    value == null ? <span className="text-warning">manquant</span> : value;
  if (onClick)
    return (
      <td data-col={col} className={`${base} ${value == null ? "bg-amber-tint" : ""}`}>
        <button
          type="button"
          onClick={onClick}
          className="w-full cursor-pointer text-left underline decoration-dotted underline-offset-2 hover:text-info"
        >
          {inner}
        </button>
      </td>
    );
  return <td data-col={col} className={`${base} ${value == null ? "bg-amber-tint text-warning" : ""}`}>{inner}</td>;
}

// ---------------------------------------------------------------------------
// Panneau des factures d'un mois (clic sur une cellule du grand tableau). Liste les
// contributions via repartitionMois() ; « Corriger » renvoie à la facture source.
function MoisPanneau({
  i,
  click,
  repGaz,
  repElec,
  resoudreLigne,
  onCorriger,
  onFermer,
}: {
  i: number;
  click: ClicCol;
  repGaz: RepartitionMois[] | null;
  repElec: RepartitionMois[] | null;
  resoudreLigne: (src: "gaz" | "elec", compteur: string, debutIso: string, finIso: string) => EditRow | undefined;
  onCorriger: (r: EditRow, champ: "conso" | "ttc") => void;
  onFermer: () => void;
}) {
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const champ: "conso" | "ttc" = click.kind === "cout" ? "ttc" : "conso";
  const sources: ("gaz" | "elec")[] = click.src === "total" ? ["gaz", "elec"] : [click.src];
  const lignes = sources.flatMap((src) => {
    const rep = (src === "gaz" ? repGaz : repElec)?.[i];
    return (rep?.contributions ?? []).map((c) => ({ src, c, raison: rep?.raisonManquant }));
  });
  const raison = sources
    .map((src) => (src === "gaz" ? repGaz : repElec)?.[i]?.raisonManquant)
    .find(Boolean);

  return (
    <div className="flex flex-col gap-2 rounded-md border border-info bg-info-tint/30 p-4" data-mois-panneau role="dialog" aria-label={`Factures de ${MOIS_LONG[i]}`}>
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-navy">
          {MOIS_LONG[i]} — {click.src === "total" ? "énergie totale" : click.src === "gaz" ? "gaz naturel" : "électricité"}
        </h3>
        <button type="button" onClick={onFermer} aria-label="Fermer" className="text-xs text-n500 underline">Fermer</button>
      </div>
      {lignes.length === 0 ? (
        <p className="text-sm text-n500">Aucune facture ne couvre ce mois{raison ? ` — ${raison}` : ""}.</p>
      ) : (
        <>
          {raison && <p className="text-xs text-warning">Mois manquant : {raison}</p>}
          <ul className="flex flex-col gap-2">
            {lignes.map(({ src, c }, k) => {
              const row = resoudreLigne(src, c.compteur, iso(c.debut), iso(c.fin));
              return (
                <li key={k} className="flex flex-col gap-1 rounded-md border border-n200 bg-n0 p-2 text-xs text-navy">
                  <span className="font-medium">
                    {src === "gaz" ? "Gaz" : "Élec"} · compteur {c.compteur || "sans numéro"}
                  </span>
                  <span className="text-n500">
                    {iso(c.debut)} → {iso(c.fin)} · {c.joursDansLeMois} jour(s) sur {c.joursTotaux}
                  </span>
                  <span className="tabular-nums">
                    part conso {nombreFr(c.partConso, 0)} · part coût {montantFr(c.partCout)}
                  </span>
                  {row ? (
                    <button
                      type="button"
                      onClick={() => onCorriger(row, champ)}
                      className="self-start rounded-md border border-navy px-2 py-1 text-xs font-medium text-navy hover:bg-n50"
                    >
                      {row.statut === "confirme" ? "Rouvrir et corriger" : "Corriger"}
                    </button>
                  ) : (
                    <span className="text-n400">facture introuvable</span>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

// --- Bloc « Degrés-jours et facteurs GES » (Phase 8, R1) ----------------------------
const MOIS_DJ = ["Jan","Fév","Mar","Avr","Mai","Juin","Juil","Août","Sep","Oct","Nov","Déc"];

function DonneesS4Bloc({
  djCh, djCl, onDj, onCollerDj, facteurs, onFacteurs, annee, djAnnee, anneeMismatch, onViderDj,
  statut, onConfirmer, onRouvrir, error,
}: {
  djCh: string[]; djCl: string[];
  onDj: (kind: "ch" | "cl", i: number, v: string) => void;
  onCollerDj: (ch: string[], cl: string[]) => void;
  facteurs: { gaz: string; gazSource: string; elec: string; elecSource: string };
  onFacteurs: (p: Partial<{ gaz: string; gazSource: string; elec: string; elecSource: string }>) => void;
  annee: number | null; djAnnee: number | null; anneeMismatch: boolean; onViderDj: () => void;
  statut: string; onConfirmer: () => void; onRouvrir: () => void; error: string | null;
}) {
  const [pasteOuvert, setPasteOuvert] = useState(false);
  const confirme = statut === "confirme";
  const num = "h-10 w-full rounded-md border border-n200 bg-n0 px-2 text-sm text-navy tabular-nums outline-none focus:border-navy";
  return (
    <section className="flex flex-col gap-4 rounded-md border border-n200 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg font-bold text-navy">Degrés-jours et facteurs GES</h2>
        <div className="flex items-center gap-2">
          <StatutBadge statut={confirme ? "confirme" : "brouillon"} />
          {confirme ? (
            <button type="button" onClick={onRouvrir} className="h-10 rounded-md border border-navy px-4 text-sm font-medium text-navy hover:bg-n50">Rouvrir</button>
          ) : (
            <button type="button" onClick={onConfirmer} className="h-10 rounded-md bg-amber px-4 text-sm font-medium text-navy hover:bg-amber-hover">Confirmer</button>
          )}
        </div>
      </div>
      <p className="text-xs text-n500">
        {djAnnee != null ? `Degrés-jours ${djAnnee} · base ${BASE_DJ} °C` : `Degrés-jours · base ${BASE_DJ} °C`}
        {" — "}le Word n’utilise ces valeurs que si le bloc est confirmé.
      </p>
      {error && <p className="rounded-md bg-error-tint px-3 py-2 text-sm text-error" role="alert">Échec de l’enregistrement : {error}</p>}
      {anneeMismatch && (
        <div className="flex flex-wrap items-center gap-3 rounded-md bg-amber-tint px-3 py-2 text-sm text-warning">
          <span>⚠ Les degrés-jours sont enregistrés pour {djAnnee}, mais l’année de référence est {annee}.</span>
          <button type="button" onClick={onViderDj} className="rounded-md border border-warning px-2 py-1 text-xs font-medium text-warning hover:bg-amber/10">Vider pour ressaisir</button>
        </div>
      )}

      {/* Grille 12×2 (téléphone : colonnes empilées via grid) */}
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-navy">Degrés-jours mensuels</h3>
        <button type="button" onClick={() => setPasteOuvert((v) => !v)} className="text-xs text-info underline">Coller depuis Excel</button>
      </div>
      {pasteOuvert && <CollerDj onColler={(ch, cl) => { onCollerDj(ch, cl); setPasteOuvert(false); }} onAnnuler={() => setPasteOuvert(false)} />}
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="text-left text-xs text-n500">
              <th className="px-2 py-1 font-medium">Mois</th>
              <th className="px-2 py-1 font-medium">Chauffage</th>
              <th className="px-2 py-1 font-medium">Climatisation</th>
            </tr>
          </thead>
          <tbody>
            {MOIS_DJ.map((m, i) => (
              <tr key={i}>
                <td className="px-2 py-1 font-medium text-navy">{m}</td>
                <td className="px-2 py-1">
                  <input inputMode="decimal" aria-label={`Degrés-jours chauffage ${m}`} value={djCh[i]} onChange={(e) => onDj("ch", i, e.target.value)} className={num} />
                </td>
                <td className="px-2 py-1">
                  <input inputMode="decimal" aria-label={`Degrés-jours climatisation ${m}`} value={djCl[i]} onChange={(e) => onDj("cl", i, e.target.value)} className={num} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Facteurs d'émission (aucun défaut) */}
      <h3 className="text-sm font-semibold text-navy">Facteurs d’émission (GES)</h3>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-n500">Gaz naturel (kg CO₂/m³)</span>
          <input inputMode="decimal" value={facteurs.gaz} onChange={(e) => onFacteurs({ gaz: e.target.value })} className={num} />
          <input placeholder="Source" value={facteurs.gazSource} onChange={(e) => onFacteurs({ gazSource: e.target.value })} className="h-9 rounded-md border border-n200 bg-n0 px-2 text-xs text-navy outline-none focus:border-navy" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-n500">Électricité (kg CO₂/kWh)</span>
          <input inputMode="decimal" value={facteurs.elec} onChange={(e) => onFacteurs({ elec: e.target.value })} className={num} />
          <input placeholder="Source" value={facteurs.elecSource} onChange={(e) => onFacteurs({ elecSource: e.target.value })} className="h-9 rounded-md border border-n200 bg-n0 px-2 text-xs text-navy outline-none focus:border-navy" />
        </label>
      </div>
    </section>
  );
}

// Coller 1 ou 2 colonnes Excel : aperçu avant remplacement, refuse si ≠ 12 lignes.
function CollerDj({ onColler, onAnnuler }: { onColler: (ch: string[], cl: string[]) => void; onAnnuler: () => void }) {
  const [texte, setTexte] = useState("");
  const [cible, setCible] = useState<"deux" | "ch" | "cl">("deux");
  const lignes = texte.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "");
  const cols = lignes.map((l) => l.split(/\t|;|\s{2,}/).map((c) => c.trim()));
  const nbCol = cols.length ? Math.max(...cols.map((c) => c.length)) : 0;
  const ok = lignes.length === 12;
  function appliquer() {
    const ch = Array.from({ length: 12 }, () => "");
    const cl = Array.from({ length: 12 }, () => "");
    cols.forEach((c, i) => {
      if (nbCol >= 2 && cible === "deux") { ch[i] = c[0] ?? ""; cl[i] = c[1] ?? ""; }
      else if (cible === "cl") cl[i] = c[0] ?? "";
      else ch[i] = c[0] ?? "";
    });
    onColler(ch, cl);
  }
  return (
    <div className="flex flex-col gap-2 rounded-md border border-info bg-info-tint/40 p-3">
      <p className="text-xs text-navy">Collez 12 lignes (1 ou 2 colonnes). Le remplacement attend exactement 12 lignes.</p>
      <select value={cible} onChange={(e) => setCible(e.target.value as "deux" | "ch" | "cl")} className="h-9 w-56 rounded-md border border-n200 bg-n0 px-2 text-sm text-navy">
        <option value="deux">2 colonnes (chauffage, climatisation)</option>
        <option value="ch">1 colonne → chauffage</option>
        <option value="cl">1 colonne → climatisation</option>
      </select>
      <textarea value={texte} onChange={(e) => setTexte(e.target.value)} rows={5} className="rounded-md border border-n200 bg-n0 px-2 py-1 text-sm text-navy tabular-nums outline-none focus:border-navy" placeholder={"720\t0\n640\t0\n…"} />
      <p className="text-xs text-n500">{lignes.length} ligne{lignes.length > 1 ? "s" : ""} détectée{lignes.length > 1 ? "s" : ""}{nbCol ? ` · ${nbCol} colonne${nbCol > 1 ? "s" : ""}` : ""}{ok ? "" : " — il en faut 12"}</p>
      <div className="flex gap-2">
        <button type="button" disabled={!ok} onClick={appliquer} className="h-9 rounded-md bg-amber px-3 text-sm font-medium text-navy hover:bg-amber-hover disabled:opacity-50">Remplacer</button>
        <button type="button" onClick={onAnnuler} className="h-9 rounded-md border border-navy px-3 text-sm font-medium text-navy hover:bg-n50">Annuler</button>
      </div>
    </div>
  );
}

// --- Aperçu des 5 figures (SVG partagé écran/Word) ----------------------------------
function svgResponsive(svg: string): string {
  return svg.replace(/width="\d+" height="\d+"/, 'style="width:100%;height:auto"');
}
function FiguresApercu({ bilan, dj }: { bilan: Bilan | null; dj: { chauffage: Serie; climatisation: Serie; anneeOk: boolean } }) {
  if (!bilan) return null;
  const djComplet = dj.anneeOk && dj.chauffage.every((v) => v != null) && dj.climatisation.every((v) => v != null);
  const raisonDj = !dj.anneeOk ? "année des degrés-jours ≠ année de référence" : "degrés-jours incomplets (12 valeurs requises par colonne)";
  const col = (k: keyof BilanMois): Serie => bilan.mois.map((m) => m[k] as Cell);
  const complet = bilan.gazComplet && bilan.elecComplet;
  const items: { titre: string; svg?: string; manque?: string }[] = [
    { titre: "Figure A — Gaz naturel vs degrés-jours", ...(bilan.gazComplet && djComplet ? { svg: figureA(col("gazM3"), dj.chauffage, dj.climatisation) } : { manque: bilan.gazComplet ? raisonDj : "consommation de gaz incomplète" }) },
    { titre: "Figure B — Électricité vs degrés-jours", ...(bilan.elecComplet && djComplet ? { svg: figureB(col("elecKwh"), dj.chauffage, dj.climatisation) } : { manque: bilan.elecComplet ? raisonDj : "consommation électrique incomplète" }) },
    { titre: "Figure C — Énergie totale + degrés-jours", ...(complet && djComplet ? { svg: figureC(col("gazGj"), col("elecGj"), dj.chauffage, dj.climatisation) } : { manque: complet ? raisonDj : "bilan incomplet (mois manquants)" }) },
    { titre: "Figure D — Répartition des coûts", ...(complet && bilan.total.elecCout != null && bilan.total.gazCout != null ? { svg: figureD(bilan.total.elecCout, bilan.total.gazCout) } : { manque: "bilan incomplet (coûts manquants)" }) },
    { titre: "Figure E — Répartition de l’énergie", ...(complet && bilan.total.gazGj != null && bilan.total.elecGj != null ? { svg: figureE(bilan.total.gazGj, bilan.total.elecGj) } : { manque: "bilan incomplet (énergie manquante)" }) },
  ];
  return (
    <section className="flex flex-col gap-4 rounded-md border border-n200 p-4">
      <h2 className="font-display text-lg font-bold text-navy">Figures (aperçu)</h2>
      <div className="grid gap-5 lg:grid-cols-2">
        {items.map((it) => (
          <figure key={it.titre} className="flex flex-col gap-1">
            <figcaption className="text-sm font-medium text-navy">{it.titre}</figcaption>
            {it.svg ? (
              <div className="rounded-md border border-n100" dangerouslySetInnerHTML={{ __html: svgResponsive(it.svg) }} />
            ) : (
              <p className="rounded-md bg-amber-tint px-3 py-6 text-center text-sm text-warning">manquant : {it.manque}</p>
            )}
          </figure>
        ))}
      </div>
    </section>
  );
}

// --- Aperçu tableaux Coût moyen + Ratio (= tableaux Word 4/5) ------------------------
const cm = (v: Cell, u: string, dec = 0) => (v == null ? "—" : `${nombreFr(v, dec)} ${u}`);
const cpct = (v: Cell, dec = 0) => (v == null ? "—" : `${nombreFr(v, dec)} %`);
const ccout = (v: Cell) => (v == null ? "—" : montantFr(v));

function TableauxApercu({ bilan, superficiePi2, facteursPresents }: { bilan: Bilan | null; superficiePi2: number | null; facteursPresents: boolean }) {
  if (!bilan) return null;
  const complet = bilan.gazComplet && bilan.elecComplet;
  const d = bilan.derive;
  const td = "border border-n200 px-2 py-1";
  const ratioDispo = complet && facteursPresents && superficiePi2 != null;
  return (
    <section className="flex flex-col gap-4 rounded-md border border-n200 p-4">
      <h2 className="font-display text-lg font-bold text-navy">Tableaux Coût moyen et Ratio (aperçu)</h2>
      {!complet ? (
        <p className="rounded-md bg-amber-tint px-3 py-2 text-sm text-warning">manquant : bilan incomplet — le tableau Coût moyen n’est pas disponible.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="border-collapse text-sm tabular-nums">
            <tbody>
              <tr className="bg-n50 font-medium text-navy"><td className={td}>Source</td><td className={td}>Électricité</td><td className={td}>Gaz naturel</td></tr>
              <tr><td className={`${td} font-medium`}>Consommation annuelle</td><td className={td}>{cm(bilan.total.elecKwh, "kWh")}</td><td className={td}>{cm(bilan.total.gazM3, "m³")}</td></tr>
              <tr><td className={`${td} font-medium`}>Coût</td><td className={td}>{ccout(bilan.total.elecCout)}</td><td className={td}>{ccout(bilan.total.gazCout)}</td></tr>
              <tr><td className={`${td} font-medium`}>Coût moyen</td><td className={td}>{cm(d.coutMoyenElec, "$/kWh", 3)}</td><td className={td}>{cm(d.coutMoyenGaz, "$/m³", 3)}</td></tr>
            </tbody>
          </table>
        </div>
      )}
      {!ratioDispo ? (
        <p className="rounded-md bg-amber-tint px-3 py-2 text-sm text-warning">
          manquant : le tableau Ratio exige un bilan complet, les deux facteurs GES et une superficie confirmée{superficiePi2 == null ? " (superficie absente de la description confirmée)" : ""}.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="border-collapse text-sm tabular-nums">
            <tbody>
              <tr className="bg-n50 font-medium text-navy"><td className={td}>Source</td><td className={td}>Consommation</td><td className={td}>Coûts (av.tx)</td><td className={td}>GES (t CO₂ éq.)</td></tr>
              <tr><td className={`${td} font-medium`}>Électricité</td><td className={td}>{cm(bilan.total.elecKwh, "kWh")} · {cpct(d.pctEnergieElec)}</td><td className={td}>{ccout(bilan.total.elecCout)}</td><td className={td}>{cm(d.gesElecT, "t", 1)} · {cpct(d.pctGesElec, 1)}</td></tr>
              <tr><td className={`${td} font-medium`}>Gaz naturel</td><td className={td}>{cm(bilan.total.gazM3, "m³")} · {cpct(d.pctEnergieGaz)}</td><td className={td}>{ccout(bilan.total.gazCout)}</td><td className={td}>{cm(d.gesGazT, "t", 1)} · {cpct(d.pctGesGaz, 1)}</td></tr>
              <tr><td className={`${td} font-medium`}>Énergie totale</td><td className={td}>{cm(bilan.total.totGj, "GJ")} · 100 %</td><td className={td}>{ccout(bilan.total.totCout)}</td><td className={td}>{cm(d.gesTotalT, "t", 1)} · 100 %</td></tr>
              <tr><td className={`${td} font-medium`}>Intensité</td><td className={td}>{cm(d.energieKwhParPi2, "kWh/pi²", 1)}</td><td className={td}>{cm(d.coutParPi2, "$/pi²", 1)}</td><td className={td}>{cm(d.gesKgParPi2, "kg/pi²", 1)}</td></tr>
              <tr><td className={`${td} font-medium`}>Énergie totale</td><td className={td}>{cm(d.energieGjParM2, "GJ/m²", 1)}</td><td className={td}>{cm(d.coutParM2, "$/m²", 1)}</td><td className={td}>{cm(d.gesKgParM2, "kg/m²", 1)}</td></tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// --- Avertissements de cohérence (non bloquants) ------------------------------------
function CoherenceApercu({ messages }: { messages: string[] }) {
  if (!messages.length) return null;
  return (
    <section className="flex flex-col gap-2 rounded-md border border-warning bg-amber-tint px-4 py-3">
      <h2 className="text-sm font-semibold text-warning">Avertissements de cohérence (non bloquants)</h2>
      <ul className="list-disc pl-5 text-sm text-navy">
        {messages.map((m, i) => <li key={i}>{m}</li>)}
      </ul>
    </section>
  );
}
