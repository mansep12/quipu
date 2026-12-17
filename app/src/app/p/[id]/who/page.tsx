import { Suspense } from "react";
import { WhoScreen } from "@/components/screens/who-screen";

export default function WhoPage() {
  return (
    <Suspense>
      <WhoScreen />
    </Suspense>
  );
}
