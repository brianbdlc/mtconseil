# Design System — MT Conseil

## Product Context
- **Quoi** : Outil web interne de production de rapports d'audit énergétique. L'ingénieur crée un dossier par bâtiment, y saisit des données denses (fiches d'équipement, factures, zones), confirme chaque bloc, laisse l'IA rédiger des premiers jets, puis exporte un `.docx` qu'il termine à la main.
- **Pour qui** : Ingénieurs de MT Conseil (saisie terrain + finalisation bureau) et l'administrateur (Luis, le directeur) qui approuve les rapports et gère les paramètres.
- **Espace** : Outil métier technique (audit / énergie / ingénierie), cabinet technique québécois. Pile Next.js + Supabase.
- **Type** : Outil interne data-dense (formulaires longs, tableaux fidèles à un gabarit Word, système d'états omniprésent).
- **Memorable thing** : « Sérieux, solide et carré. »

## Aesthetic Direction
- **Direction** : Industrial / Utilitarian raffiné — fonction d'abord, structure visible, zéro décor inutile. L'esthétique d'un instrument de mesure, pas d'un SaaS grand public.
- **Décoration** : Minimal — la typographie et la grille font tout le travail. Pas de grain, pas de texture : un ingénieur fixe cet écran des heures.
- **Mood** : Instrument de précision. Carré, structuré, confiant. On sait toujours ce qui est confirmé et ce qui ne l'est pas.
- **Références** : Aucune (travail à partir de la connaissance design, contraintes de marque fortes fournies par l'utilisateur).

## Typography
- **Display/Hero** : Cabinet Grotesk — géométrique, trapu, « carré ». Un cabinet technique, pas une startup. (Volontairement ni Inter ni Space Grotesk.)
- **Body** : Geist — workhorse honnête, lisible à 12 px, pensé pour les interfaces denses et le français.
- **Data/Tables** : Geist avec `font-variant-numeric: tabular-nums` — chiffres alignés (74 134 pi², 12,50 $, décimales).
- **Code/Valeurs techniques** : Geist Mono — IDs d'équipement (`17-18-19`), n° de projet (`P00412`), valeurs mesurées. Même famille que Geist = cohérence.
- **Loading** : Cabinet Grotesk via Fontshare (`api.fontshare.com`) ; Geist et Geist Mono via Google Fonts. En production Next.js, préférer `next/font` (self-host) pour Geist/Geist Mono et self-host Cabinet Grotesk.
- **Scale** : 12 / 14 / 16 / 20 / 24 / 32 / 40 px (pas de hero géant — c'est un outil, pas une landing).

## Color
- **Approche** : Restrained — la couleur signale, ne décore jamais. L'amber n'apparaît que là où il y a une action ou une attention requise.
- **Primary** : `#F8B436` (amber) — action primaire **et** « attention / à faire » (unifiés : bouton « Confirmer », badge « à régénérer », alerte « données modifiées »). Hover `#E09E1F`, tint de fond `#FEF3DC`.
- **Secondary** : `#142439` (navy quasi-noir) — texte, en-têtes, sidebar, structure, boutons secondaires. Variante claire `#223650`.
- **Neutrals** : `#FFFFFF` → `#F6F7F9` → `#ECEEF2` → `#D7DCE3` → `#AEB6C2` → `#6B7687` → `#3A4556` → `#142439` → `#000000` (gris froids teintés navy, lightest → darkest).
- **Semantic** : success/confirmé `#1C7A52` (tint `#E2F2EA`), warning/à-régénérer `#B57E00` sur tint `#FEF3DC` (famille amber), error/bloquant `#C0392B` (tint `#FBE9E7`), info `#2B5B8C` (tint `#E4EEF6`).
- **Règle de discipline** : amber = « à faire », vert = « fait », rouge = « bloque l'export ». Bouton primaire = amber plein + **texte navy** (blanc sur amber interdit, illisible).
- **Dark mode** : Light-first (outil de jour, terrain + bureau). Tokens prêts pour le dark (navy devient la surface de base, amber reste l'accent, neutres inversés) ; pas une exigence de première livraison.

## Spacing
- **Base** : 4 px.
- **Densité** : Dense mais respirante — tableaux compacts, formulaires confortables, cibles tactiles ≥ 44 px pour la saisie terrain.
- **Scale** : 2xs(2) xs(4) sm(8) md(16) lg(24) xl(32) 2xl(48) 3xl(64)

## Layout
- **Approche** : Grid-disciplined — colonnes strictes, alignement prévisible. App shell : sidebar (navigation du dossier : fiches, bâtiment, factures, annexe) + header (contexte du dossier, utilisateur).
- **Grid** : Desktop 12 colonnes ; formulaires sur 1–2 colonnes ; tableaux pleine largeur. Téléphone : 1 colonne (saisie terrain).
- **Max content width** : ~1200 px pour les formulaires ; tableaux pleine largeur du conteneur.
- **Border radius** : sm:2px, md:4px, lg:6px, full:9999px (carré — jamais de bulle).

## Motion
- **Approche** : Minimal-fonctionnel — uniquement ce qui aide à comprendre un changement d'état (brouillon → confirmé), l'enregistrement automatique, et la barre de progression pendant les appels IA / la génération Word (US-50). Zéro chorégraphie.
- **Easing** : enter(ease-out) exit(ease-in) move(ease-in-out)
- **Duration** : micro(50–100ms) court(150–250ms) moyen(250–400ms) long(400–700ms)

## Decisions Log
| Date | Décision | Rationale |
|------|----------|-----------|
| 2026-11-11 | Création initiale | /design — outil interne data-dense d'audit énergétique ; memorable « sérieux, solide et carré » ; marque amber #F8B436 / navy #142439 / accents B&N ; amber unifié action+attention, langage d'états navy/vert/rouge ; Cabinet Grotesk + Geist + Geist Mono ; mockup preview = fiche d'équipement. |
| 2026-12-03 | Tableaux section 4 (Word) | Les 3 tableaux (gaz/élec/bilan) reproduisent le modèle MT Conseil (tableaux collés en images EMF → en-têtes relevés, largeurs approximées) : Fira Sans 8 pt (T1/T2) / 6,5 pt (T3), filets dorés `#F5C342` entre les mois, verticales noires après « jours » et entre blocs, autres verticales gris `#E0E0E0`. Cellule « manquant » sur fond amber-tint (langage d'états). Largeurs dxa à confirmer visuellement avec Brian. |
| 2026-12-03 | Refonte UX Factures | Saisie **par source → par compteur** : onglets Gaz / Électricité / Bilan et textes (`?onglet=`), réglages énergie au-dessus. **Grille tabulaire** par compteur (colonnes alignées md+, carte compacte sur téléphone), navigation **Tab** (Début→Fin→conso→Total→Puissance→ligne suivante ; calendrier/av.tx/boutons hors parcours ; Tab en dernière case crée une ligne). **Bande de couverture 12 mois** par compteur (vert `#1C7A52` = complet / ambre `#F8B436` = trou-valeur manquante / rouge `#C0392B` = chevauchement) — **jamais la couleur seule** : icône ✓/!/✕ + libellé (a11y). **Panneau fichier** sticky à droite (ligne sélectionnée) ; **confirmation en groupe** et **panneau mois** = panneaux in-page (pas `window.confirm`), bordure navy/info selon rôle. Shell élargi à **1200px** (les autres onglets gardent leur cap). Logique de couverture/répartition = fonctions pures partagées (`couverture`, `repartitionMois`). Réf. `docs/reference/prompt-ux-factures.md`. |
| 2026-12-04 | Graphiques section 4 (A–E) | Figures = **SVG pur partagé écran + Word** (`src/lib/charts/figures.ts`) ; écran : SVG injecté direct (responsive, `width:100%`), Word : SVG → PNG ×2 via **@resvg/resvg-js** avec **Fira Sans bundlée** (`assets/fonts/`, OFL) — accents/₂/²/°C garantis. **Couleurs mesurées sur les PNG du modèle** : barres `#9AAFC3` ; orange `#E97132` (DJ chauffage A/B · gaz C/D/E) ; vert `#196B24` (DJ climatisation A/B) ; bleu foncé `#156082` (élec C/D/E) ; magenta `#D86ECC` (DJ chauffage C) ; bleu pâle `#0F9ED5` (DJ climatisation C). Titre interne + légende nettoyée (base 18 °C), axes dès 0, unités visibles, format FR. D/E : étiquettes externes avec trait de rappel (lisibles même part minuscule). Titres internes et formulations des phrases fixes **à valider avec Brian** (voir écarts PLAN.md). |
| 2026-12-04 | Tableaux Coût moyen + Ratio (Word) | Même grammaire visuelle que les 3 tableaux existants : cadre noir, en-têtes gris `#D9D9D9`, verticales internes grises `#E0E0E0`, filets dorés `#F5C342` entre rangées de données, Fira Sans 8 pt, cellule « manquant » défensive. **Coût moyen** : sources en colonnes (Électricité / Gaz naturel). **Ratio** : Consommation & GES = valeur + % empilés dans la même cellule **sans trait**, puis bloc Intensité (/pi² et /m²). Bordures/largeurs approximées (captures autoritatives non versionnées) — **à confirmer visuellement avec Brian**. |
| 2026-12-04 | Tableau bilan resserré + pages vides | Tableau 3 (bilan, 12 colonnes) : padding de cellule resserré à **30 dxa L/R** (défaut Word ~108 rognait les colonnes étroites) et largeurs rééquilibrées → **aucun mot ni nombre coupé**, tous les en-têtes sur une ligne, en portrait. Gabarit `report-template.docx` : **2 paragraphes vides** retirés (avant les sauts de section après `{{fiches}}` et après « Conclusion »). **Orientation inchangée** : seule la dernière page reste en **paysage** (page Optima, Phase 9). Vérifié par rendu docx-preview du jeu fictif. |
