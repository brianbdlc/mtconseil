// Paramètres énergie (R6 : le code calcule). Source unique pour taxes + PCS par défaut.

/** Taux de taxe Québec : TPS 5 % + TVQ 9,975 %. Avant taxes = total ÷ 1,14975. */
export const TAUX_TAXE = 1.14975;

/** Pouvoir calorifique Énergir par défaut (MJ/m³), provisoire, modifiable par dossier. */
export const PCS_DEFAUT_MJ_M3 = 37.89;

/** Base des degrés-jours (°C) : 18 pour tout le projet (chauffage ET climatisation). Constante
 *  unique — utilisée dans les calculs section 4, les libellés écran et les légendes de figures. */
export const BASE_DJ = 18;

// Titres par défaut des tableaux de la section 4 (copie exacte du modèle MT Conseil :
// apostrophe courbe ’, tiret cadratin –). Affichés en gris (placeholder) si le champ est
// vide ; c'est alors ce défaut qui est exporté. Source unique UI + Word.
export const TITRE_TABLEAU_GAZ_DEFAUT = "Consommation normalisée de gaz naturel pour l’année de référence";
export const TITRE_TABLEAU_ELEC_DEFAUT = "Consommation normalisée électrique pour l’année de référence";
export const titreTableauBilanDefaut = (annee: number | null) =>
  `Consommation annuelle normalisée d’énergie – année ${annee ?? ""}`.trimEnd();
