import { Suspense } from "react";
import { ContractorScreen } from "@/components/screens/contractor-screen";

export default function ContractorPage() {
  return (
    <Suspense>
      <ContractorScreen />
    </Suspense>
  );
}
