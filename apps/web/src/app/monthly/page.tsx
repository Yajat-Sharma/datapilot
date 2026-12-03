import type { Metadata } from "next";
import { MonthlyCheckView } from "@/components/monthly/MonthlyCheckView";

export const metadata: Metadata = {
  title: "Monthly check — DataPilot",
  description: "Drop this month's file: DataPilot re-applies your saved fixes and tells you what changed.",
};

export default function MonthlyCheckPage() {
  return <MonthlyCheckView />;
}
