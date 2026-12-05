// Self-check runnable : `npx tsx src/lib/ai/perime.test.ts`.
// Péremption d'une section confirmée (US-27/28) : stable au hash, calculée au rendu.
import assert from "node:assert/strict";
import { sourceHash, estPerime, bilanDeriveTexte, sourceData } from "./sourceData.ts";
import { construireBilan } from "@/lib/factures/bilan";
import type { Normalisation, MoisNorm } from "@/lib/factures/normalize";

// Le hash ignore les espaces de bord (identique au prompt qui trim).
assert.equal(sourceHash("abc"), sourceHash("  abc\n"));
assert.notEqual(sourceHash("abc"), sourceHash("abd"));

const h = sourceHash("données v1");

// Brouillon : jamais périmé, même si le hash a changé.
assert.equal(estPerime("brouillon", h, sourceHash("données v2")), false);
// Confirmé + source inchangée : non périmé.
assert.equal(estPerime("confirme", h, sourceHash("données v1")), false);
assert.equal(estPerime("confirme", h, h), false);
// Confirmé + source modifiée : périmé.
assert.equal(estPerime("confirme", h, sourceHash("données v2")), true);
// Legacy (hash NULL) : traité comme non périmé.
assert.equal(estPerime("confirme", null, h), false);
assert.equal(estPerime("confirme", undefined, h), false);

// --- Q6/Q7 : les valeurs dérivées (DJ + facteurs confirmés) entrent dans l'empreinte. --------
const uniforme = (): Normalisation => ({
  gaz: Array.from({ length: 12 }, (): MoisNorm => ({ consommation: 1000, cout: 300 })),
  elec: Array.from({ length: 12 }, (): MoisNorm => ({ consommation: 2000, cout: 200 })),
});
const DJ12 = Array.from({ length: 12 }, (_, i) => 100 + i * 10);

// Bloc DJ+facteurs en BROUILLON : ni facteurs ni DJ dans le dérivé (chargerBilan les filtre) →
// empreinte inchangée quelles que soient les valeurs saisies → aucune section périmée.
{
  const bilan = construireBilan(uniforme(), 2024, 37.89); // pas d'entrées (brouillon)
  const donnees = sourceData({ building: null, cards: [], bilanDeriveTexte: bilanDeriveTexte(bilan, null) });
  const h = sourceHash(donnees);
  // Modifier un brouillon de DJ ne change pas le dérivé (toujours construit sans entrées).
  const bilan2 = construireBilan(uniforme(), 2024, 37.89);
  assert.equal(sourceHash(sourceData({ building: null, cards: [], bilanDeriveTexte: bilanDeriveTexte(bilan2, null) })), h, "brouillon DJ → empreinte inchangée");
  assert.equal(estPerime("confirme", h, h), false);
}

// CONFIRMER le bloc DJ+facteurs : le dérivé gagne GES + intensités + DJ → empreinte CHANGE →
// une section confirmée avant devient périmée (données modifiées).
{
  const avant = construireBilan(uniforme(), 2024, 37.89);
  const hAvant = sourceHash(sourceData({ building: null, cards: [], bilanDeriveTexte: bilanDeriveTexte(avant, null) }));
  const apres = construireBilan(uniforme(), 2024, 37.89, { facteurGesGaz: 1.9, facteurGesElec: 0.02, superficiePi2: 10000 });
  const derApres = bilanDeriveTexte(apres, { chauffage: DJ12, climatisation: DJ12, annee: 2024 });
  const hApres = sourceHash(sourceData({ building: null, cards: [], bilanDeriveTexte: derApres }));
  assert.notEqual(hAvant, hApres, "confirmer DJ/facteurs change l'empreinte");
  assert.equal(estPerime("confirme", hAvant, hApres), true, "section confirmée avant → périmée");
  // Reconfirmation : l'empreinte confirmée devient l'empreinte courante → plus périmée. Le TEXTE
  // n'est pas touché (reconfirmer ne régénère rien — c'est l'action qui préserve le texte).
  assert.equal(estPerime("confirme", hApres, hApres), false, "après reconfirmation → non périmée");
}

console.log("perime OK");
