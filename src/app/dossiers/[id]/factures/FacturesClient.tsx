"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { parseNombreFr, nombreFr, montantFr } from "@/lib/format";
import {
  TAUX_TAXE,
  PCS_DEFAUT_MJ_M3,
  TITRE_TABLEAU_GAZ_DEFAUT,
  TITRE_TABLEAU_ELEC_DEFAUT,
  titreTableauBilanDefaut,
} from "@/lib/energyParams";
import { normaliser, type FactureNorm } from "@/lib/factures/normalize";
import { construireBilan, type Bilan, type BilanMois, type Cell } from "@/lib/factures/bilan";
import { avertissements } from "@/lib/factures/coherence";
import { useAutosave } from "@/lib/useAutosave";
import StatutBadge from "@/components/StatutBadge";
import DateInput from "./DateInput";
import {
  createFacture,
  updateFacture,
  confirmFacture,
  setStatut as setStatutAction,
  deleteFacture,
  saveEnergySettings,
  saveSection4Texts,
  type FactureRow,
  type FacturePayload,
  type Section4Texts,
} from "./actions";

const MOIS = ["Jan","Fév","Mar","Avr","Mai","Juin","Juil","Août","Sep","Oct","Nov","Déc"];
const DAY = 86_400_000;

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

export default function FacturesClient({
  projectId,
  initialRows,
  initialPcs,
  initialAnnee,
  initialTitre,
  initialS4,
}: {
  projectId: string;
  initialRows: FactureRow[];
  initialPcs: number;
  initialAnnee: number | null;
  initialTitre: string;
  initialS4: Section4Texts;
}) {
  const [rows, setRows] = useState<EditRow[]>(initialRows.map(fromDb));
  const [pcs, setPcs] = useState(String(initialPcs));
  const [annee, setAnnee] = useState(initialAnnee != null ? String(initialAnnee) : "");
  const [titre, setTitre] = useState(initialTitre);
  const [s4, setS4] = useState<Section4Texts>(initialS4);
  const [adding, setAdding] = useState(false);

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
  const rowSaved = useRef<Record<string, string>>({});
  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (const r of rows) {
      const ser = JSON.stringify(toPayload(r));
      if (rowSaved.current[r.id] === undefined) {
        rowSaved.current[r.id] = ser; // déjà en base (montage ou ligne ajoutée) → pas de save
        continue;
      }
      if (rowSaved.current[r.id] === ser) continue;
      const t = setTimeout(async () => {
        await updateFacture(r.id, projectId, toPayload(r));
        rowSaved.current[r.id] = ser;
        setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, statut: "brouillon" } : x)));
      }, 800);
      timers.push(t);
    }
    return () => timers.forEach(clearTimeout);
  }, [rows, projectId]);

  function patch(id: string, p: Partial<EditRow>) {
    setRows((rs) => rs.map((r) => (r.id === id ? appliquer(r, p) : r)));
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

  async function ajouter() {
    setAdding(true);
    try {
      const prev = rows[rows.length - 1];
      const prefill = prev
        ? {
            source: prev.source,
            numero_compteur: prev.compteur || null,
            date_debut: prev.fin ? lendemain(prev.fin) : null,
          }
        : undefined;
      const row = await createFacture(projectId, prefill);
      setRows((rs) => [...rs, fromDb(row)]);
    } finally {
      setAdding(false);
    }
  }

  async function confirmer(r: EditRow) {
    await confirmFacture(r.id, projectId, toPayload(r));
    rowSaved.current[r.id] = JSON.stringify(toPayload(r));
    setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, statut: "confirme" } : x)));
  }
  async function rouvrir(r: EditRow) {
    await setStatutAction(r.id, projectId, "brouillon");
    setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, statut: "brouillon" } : x)));
  }
  async function supprimer(r: EditRow) {
    if (!confirm("Supprimer cette facture ?")) return;
    setRows((rs) => rs.filter((x) => x.id !== r.id));
    delete rowSaved.current[r.id];
    await deleteFacture(r.id, projectId);
  }

  // Autosave des textes/titres de la section 4 (débouncé + blur). L'action renvoie le message
  // d'erreur Supabase → on l'affiche EN CLAIR (et on relance pour que le hook passe « erreur »).
  const [s4Error, setS4Error] = useState<string | null>(null);
  const saveS4 = async (v: Section4Texts) => {
    const { error } = await saveSection4Texts(projectId, v);
    setS4Error(error);
    if (error) throw new Error(error);
  };
  const s4Status = useAutosave(s4, saveS4);
  const flushS4 = () => void saveS4(s4).catch(() => {});

  // --- Aperçu normalisé + bilan (client, instantané) ------------------------
  // L'aperçu inclut les BROUILLONS (toutes les factures) pour montrer l'ensemble ; le Word
  // n'utilisera que les confirmées (note affichée). Une seule source du dérivé : construireBilan.
  const brouillons = rows.filter((r) => r.statut !== "confirme").length;
  const { bilan, averts } = useMemo(() => {
    if (anneeNum == null) return { bilan: null as Bilan | null, averts: [] as string[] };
    const input: FactureNorm[] = rows
      .filter((r) => r.debut && r.fin)
      .map((r) => ({
        source: r.source,
        compteur: r.compteur,
        debut: new Date(`${r.debut}T00:00:00Z`),
        fin: new Date(`${r.fin}T00:00:00Z`),
        consommation: parseNombreFr(r.conso),
        coutAvtx: parseNombreFr(r.avtx),
      }));
    return {
      bilan: construireBilan(normaliser(input, anneeNum), anneeNum, pcsNum),
      averts: avertissements(input, anneeNum),
    };
  }, [rows, anneeNum, pcsNum]);

  return (
    <div className="flex flex-col gap-6">
      {/* Réglages énergie */}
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

      {/* Liste des factures */}
      <div className="flex items-center justify-between">
        <h2 className="font-display text-lg font-bold text-navy">Factures ({rows.length})</h2>
        <button
          type="button"
          onClick={ajouter}
          disabled={adding}
          className="h-11 rounded-md bg-amber px-4 text-sm font-medium text-navy hover:bg-amber-hover disabled:opacity-50"
        >
          + Ajouter une facture
        </button>
      </div>

      {rows.length === 0 ? (
        <p className="text-sm text-n500">Aucune facture. Ajoutez-en une pour commencer la saisie.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => (
            <FactureBloc
              key={r.id}
              projectId={projectId}
              r={r}
              anneeReference={anneeNum}
              jours={joursPeriode(r)}
              onPatch={(p) => patch(r.id, p)}
              onConfirm={() => confirmer(r)}
              onRouvrir={() => rouvrir(r)}
              onDelete={() => supprimer(r)}
            />
          ))}
        </ul>
      )}

      {/* Avertissements de cohérence (non bloquants) */}
      {averts.length > 0 && (
        <div className="flex flex-col gap-1 rounded-md bg-amber-tint p-3 text-sm text-warning" role="alert">
          {averts.map((a, i) => (
            <span key={i}>⚠ {a}</span>
          ))}
        </div>
      )}

      {/* Section 4 — Référence énergétique (textes + titres + grand tableau) */}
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
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
function FactureBloc({
  projectId,
  r,
  anneeReference,
  jours,
  onPatch,
  onConfirm,
  onRouvrir,
  onDelete,
}: {
  projectId: string;
  r: EditRow;
  anneeReference: number | null;
  jours: number | null;
  onPatch: (p: Partial<EditRow>) => void;
  onConfirm: () => void;
  onRouvrir: () => void;
  onDelete: () => void;
}) {
  const locked = r.statut === "confirme";
  const inp =
    "h-10 rounded-md border border-n200 bg-n0 px-2 text-sm text-navy outline-none focus:border-navy disabled:bg-n50 disabled:text-n500";
  return (
    <li data-facture-row className="flex flex-col gap-3 rounded-md border border-n200 bg-n0 p-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-n500">Source</span>
          <select aria-label="Source" value={r.source} disabled={locked} onChange={(e) => onPatch({ source: e.target.value as "gaz" | "elec" })} className={`${inp} w-28`}>
            <option value="gaz">Gaz (m³)</option>
            <option value="elec">Élec (kWh)</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-n500">Compteur</span>
          <input aria-label="Compteur" value={r.compteur} disabled={locked} onChange={(e) => onPatch({ compteur: e.target.value })} className={`${inp} w-32`} />
        </label>
        <div className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-n500">Début</span>
          <DateInput value={r.debut} anneeReference={anneeReference} disabled={locked} onChange={(iso) => onPatch({ debut: iso })} ariaLabel="Début de période" />
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-n500">Fin</span>
          <DateInput value={r.fin} anneeReference={anneeReference} disabled={locked} onChange={(iso) => onPatch({ fin: iso })} ariaLabel="Fin de période" />
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-n500">Jours</span>
          <span data-jours className="flex h-10 w-14 items-center justify-center rounded-md bg-n50 text-sm font-mono text-navy">
            {jours ?? "—"}
          </span>
        </label>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-n500">{r.source === "gaz" ? "Conso (m³)" : "Conso (kWh)"}</span>
          <input aria-label="Consommation" value={r.conso} inputMode="decimal" disabled={locked} onChange={(e) => onPatch({ conso: e.target.value })} className={`${inp} w-28`} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-n500">Montant taxes incl. ($)</span>
          <input aria-label="Montant taxes incluses" value={r.ttc} inputMode="decimal" disabled={locked} onChange={(e) => onPatch({ ttc: e.target.value })} className={`${inp} w-32`} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-n500">
            Montant av. taxes ($){" "}
            {!r.avtxManuel && r.avtx && <span className="rounded-sm bg-info-tint px-1 text-[10px] text-info">calculé</span>}
          </span>
          <div className="flex items-center gap-1">
            <input aria-label="Montant avant taxes" value={r.avtx} inputMode="decimal" disabled={locked} onChange={(e) => onPatch({ avtx: e.target.value, avtxManuel: true })} className={`${inp} w-32`} />
            {r.avtxManuel && r.ttc.trim() && !locked && (
              <button type="button" aria-label="Recalculer le montant avant taxes" onClick={() => onPatch({ avtxManuel: false, avtx: parseNombreFr(r.ttc) != null ? nombreFr(parseNombreFr(r.ttc)! / TAUX_TAXE, 2) : "" })} className="text-xs text-info underline">↺</button>
            )}
          </div>
        </label>
        {r.source === "elec" && (
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium text-n500">Puissance (kW)</span>
            <input aria-label="Puissance appelée" value={r.puissance} inputMode="decimal" disabled={locked} onChange={(e) => onPatch({ puissance: e.target.value })} className={`${inp} w-28`} />
          </label>
        )}
      </div>

      <div className="flex items-center gap-3">
        <StatutBadge statut={r.statut} />
        {locked ? (
          <button type="button" onClick={onRouvrir} className="h-9 rounded-md border border-navy px-3 text-sm font-medium text-navy hover:bg-n50">Rouvrir</button>
        ) : (
          <button type="button" onClick={onConfirm} className="h-9 rounded-md bg-amber px-3 text-sm font-medium text-navy hover:bg-amber-hover">Confirmer</button>
        )}
        <Link href={`/dossiers/${projectId}/factures/${r.id}`} className="text-sm text-info underline underline-offset-2">
          📎 Fichier{r.fichierPath ? " ✓" : ""}
        </Link>
        <button type="button" onClick={onDelete} className="ml-auto text-sm text-error underline underline-offset-2">Supprimer</button>
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Section 4 : textes rédigés à la main + grand tableau (= tableau 3 du rapport). Le tableau
// lit construireBilan — l'écran et le Word partagent la même source (R6/R7).
const MOIS_LONG = [
  "Janvier","Février","Mars","Avril","Mai","Juin",
  "Juillet","Août","Septembre","Octobre","Novembre","Décembre",
];
const NBSP = " ";
const fmtEnt = (v: Cell) => (v == null ? null : nombreFr(v, 0));
const fmtCout = (v: Cell) => (v == null ? null : montantFr(v)); // 2 déc. + « $ »
const fmtCoutTot = (v: Cell) => (v == null ? null : `${nombreFr(v, 0)}${NBSP}$`); // entier + « $ »

// Colonnes du grand tableau : clé data-col, lecture d'un mois, format (§8.4).
const COLS: { col: string; get: (m: BilanMois) => Cell; fmt: (v: Cell) => string | null; label: string }[] = [
  { col: "jours", get: (m) => m.jours, fmt: fmtEnt, label: "jours" },
  { col: "gaz-m3", get: (m) => m.gazM3, fmt: fmtEnt, label: "m³" },
  { col: "gaz-cout", get: (m) => m.gazCout, fmt: fmtCout, label: "Coût (av.tx)" },
  { col: "gaz-gj", get: (m) => m.gazGj, fmt: fmtEnt, label: "GN (GJ)" },
  { col: "gaz-kwh", get: (m) => m.gazKwh, fmt: fmtEnt, label: "kWh_équiv." },
  { col: "elec-kwh", get: (m) => m.elecKwh, fmt: fmtEnt, label: "kWh" },
  { col: "elec-cout", get: (m) => m.elecCout, fmt: fmtCout, label: "Coût (av.tx)" },
  { col: "elec-gj", get: (m) => m.elecGj, fmt: fmtEnt, label: "ÉLE (GJ)" },
  { col: "tot-kwh", get: (m) => m.totKwh, fmt: fmtEnt, label: "kWh" },
  { col: "tot-gj", get: (m) => m.totGj, fmt: fmtEnt, label: "GJ" },
  { col: "tot-cout", get: (m) => m.totCout, fmt: fmtCoutTot, label: "Coût totaux" },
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
}) {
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
                      <S4Cell key={c.col} col={c.col} value={c.fmt(c.get(m))} />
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
        </div>
      )}
    </section>
  );
}

function S4Cell({ col, value }: { col: string; value: string | null }) {
  if (value == null)
    return <td data-col={col} className="border border-n200 bg-amber-tint px-2 py-1 text-warning">manquant</td>;
  return <td data-col={col} className="border border-n200 px-2 py-1">{value}</td>;
}
