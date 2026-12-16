import type { Metadata } from "next";
import { Suspense } from "react";
import { WorkerScreen } from "@/components/screens/worker-screen";

// Neutral title: the tab may be seen by someone else.
export const metadata: Metadata = { title: "Consulta" };

export default function WorkerPage() {
  return (
    <Suspense>
      <WorkerScreen />
    </Suspense>
  );
}
