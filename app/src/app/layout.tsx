import type { Metadata, Viewport } from "next";
import { Archivo, IBM_Plex_Mono } from "next/font/google";
import { HtmlLang } from "@/lib/i18n";
import { APP_NAME } from "@/lib/brand";
import "./globals.css";

const sans = Archivo({ variable: "--font-archivo", subsets: ["latin"], axes: ["wdth"] });
const mono = IBM_Plex_Mono({ variable: "--font-plex-mono", subsets: ["latin"], weight: ["400", "500", "600"] });

export const metadata: Metadata = {
  title: { default: APP_NAME.es, template: "%s" },
  description: "El contratista cobra solo si sus trabajadores no avisan que les deben el sueldo.",
};

export const viewport: Viewport = { themeColor: "#f3ecdb" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <HtmlLang />
        {children}
      </body>
    </html>
  );
}
