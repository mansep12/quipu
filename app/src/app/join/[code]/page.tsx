import type { Metadata } from "next";
import { Suspense } from "react";
import { JoinScreen } from "@/components/screens/join-screen";

// Neutral title: the tab may be seen by someone else.
export const metadata: Metadata = { title: "Invitación" };

export default function JoinPage() {
  return (
    <Suspense>
      <JoinScreen />
    </Suspense>
  );
}
