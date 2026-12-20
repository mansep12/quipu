import type { Metadata, Viewport } from "next";
import { Atkinson_Hyperlegible_Next, Hedvig_Letters_Serif } from "next/font/google";
import { HtmlLang } from "@/lib/i18n";
import { APP_NAME } from "@/lib/brand";
import "./globals.css";

const serif = Hedvig_Letters_Serif({ variable: "--font-hedvig", subsets: ["latin"] });
const sans = Atkinson_Hyperlegible_Next({ variable: "--font-atkinson", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: APP_NAME, template: "%s" },
  description: "Si no te pagan, no les pagan. Un pago retenido que los trabajadores pueden frenar sin dar su nombre.",
};

export const viewport: Viewport = { themeColor: "#faf5f7" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className={`${serif.variable} ${sans.variable}`}>
      <body>
        <HtmlLang />
        {children}
      </body>
    </html>
  );
}
