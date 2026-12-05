import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import localFont from "next/font/local";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const cabinetGrotesk = localFont({
  src: "./fonts/CabinetGrotesk-Variable.woff2",
  variable: "--font-cabinet",
  weight: "100 900",
  display: "swap",
});

// Fira Sans : police des graphiques de la section 4. Mêmes TTF que la rasterisation Word
// (assets/fonts/) → l'aperçu écran et le PNG exporté sont identiques. Cf. src/lib/charts/.
const firaSans = localFont({
  src: [
    { path: "../../assets/fonts/FiraSans-Regular.ttf", weight: "400", style: "normal" },
    { path: "../../assets/fonts/FiraSans-Bold.ttf", weight: "700", style: "normal" },
  ],
  variable: "--font-fira",
  display: "swap",
});

export const metadata: Metadata = {
  title: "MT Conseil — Rapports d'audit énergétique",
  description: "Outil interne de production de rapports d'audit énergétique.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="fr"
      className={`${geistSans.variable} ${geistMono.variable} ${cabinetGrotesk.variable} ${firaSans.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
