import type { Metadata } from "next";
import { PricingView } from "@/components/account/PricingView";

export const metadata: Metadata = {
  title: "Pricing — DataPilot",
  description: "DataPilot is free for files up to 10 MB. Pro is $7 a month for files up to 25 MB.",
};

export default function PricingPage() {
  return <PricingView />;
}
