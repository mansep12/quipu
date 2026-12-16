import type { Metadata } from "next";
import { OperatorScreen } from "@/components/screens/operator-screen";

export const metadata: Metadata = { title: "Operador", robots: { index: false, follow: false } };

export default function OperatorPage() {
  return <OperatorScreen />;
}
