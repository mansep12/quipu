import type { Metadata } from "next";
import { WhyScreen } from "@/components/screens/why-screen";

export const metadata: Metadata = { title: "Por qué quipu" };

export default function WhyPage() {
  return <WhyScreen />;
}
