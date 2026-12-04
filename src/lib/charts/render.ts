// Rasterisation SVG → PNG des figures section 4 — SERVEUR UNIQUEMENT (@resvg/resvg-js, module
// natif, cf. next.config serverExternalPackages). Charge Fira Sans depuis assets/fonts (tracé
// dans le bundle via outputFileTracingIncludes) pour garantir accents/₂/² ; jamais les polices
// système. Rasterisé ×2 pour la netteté à l'impression Word.

import { Resvg } from "@resvg/resvg-js";
import { join } from "node:path";

const FONT_DIR = join(process.cwd(), "assets", "fonts");
const FONT_FILES = [join(FONT_DIR, "FiraSans-Regular.ttf"), join(FONT_DIR, "FiraSans-Bold.ttf")];

/** SVG (string) → PNG (Buffer), largeur = 2× la largeur intrinsèque du SVG. */
export function svgToPng(svg: string): Buffer {
  const resvg = new Resvg(svg, {
    // resvg-js 2.6.2 : fontFiles = CHEMINS (pas de buffer dans cette version).
    font: { fontFiles: FONT_FILES, loadSystemFonts: false, defaultFontFamily: "Fira Sans" },
    fitTo: { mode: "zoom", value: 2 },
  });
  return resvg.render().asPng();
}
