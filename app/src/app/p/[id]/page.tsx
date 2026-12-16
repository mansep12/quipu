import { Suspense } from "react";
import { PaymentScreen } from "@/components/screens/payment-screen";

export default function PaymentPage() {
  return (
    <Suspense>
      <PaymentScreen />
    </Suspense>
  );
}
