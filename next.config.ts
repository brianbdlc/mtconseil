import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // @resvg/resvg-js est un module natif (napi) : ne pas le bundler côté serveur.
  serverExternalPackages: ["@resvg/resvg-js"],
  // Les TTF Fira Sans (rasterisation des figures section 4) doivent être tracés dans le
  // bundle de la route d'export, sinon introuvables en prod (Vercel). Cf. src/lib/charts/render.ts.
  outputFileTracingIncludes: {
    "/dossiers/[id]/export/download": ["./assets/fonts/**/*"],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
