import { Suspense } from "react";
import { CompanyScreen } from "@/components/screens/company-screen";

export default function CompanyPage() {
  return (
    <Suspense>
      <CompanyScreen />
    </Suspense>
  );
}
