import type { Metadata } from "next";
import { LegalPage } from "@/components/LegalPage";

export const metadata: Metadata = {
  title: "Terms & refunds — DataPilot",
  description: "The terms for using DataPilot, the Pro subscription and refunds.",
};

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms & refunds"
      intro="By using DataPilot you agree to these terms. They’re written to be read, so please do."
    >
      <section>
        <h2>Using DataPilot</h2>
        <ul>
          <li>Only upload data you have the right to use.</li>
          <li>Don’t upload anything unlawful, and don’t try to break, overload or misuse the service.</li>
          <li>
            DataPilot points out problems and suggests fixes, but it can be wrong. Check results before
            you rely on them for important decisions.
          </li>
        </ul>
      </section>

      <section>
        <h2>Plans</h2>
        <ul>
          <li>The Free plan handles files up to 10 MB and needs no account.</li>
          <li>
            Pro costs $7 a month (plus any local taxes) and handles files up to 25 MB. It renews
            every month until you cancel.
          </li>
          <li>
            Cancel anytime from your account page. Pro stays on until the end of the month you’ve
            already paid for, and you won’t be charged again.
          </li>
          <li>If the price ever changes, we’ll tell you before your next renewal.</li>
        </ul>
      </section>

      <section>
        <h2>Refunds</h2>
        <p>
          If Pro isn’t right for you, ask for a refund within 14 days of your first payment and we’ll
          refund it in full. After that, cancelling stops future payments, but payments already made
          aren’t refunded.
        </p>
        <p>Payments are processed by Lemon Squeezy, which issues refunds back to your original payment method.</p>
      </section>

      <section>
        <h2>The service</h2>
        <p>
          DataPilot is provided as it is. We work to keep it running, but it may sometimes be
          unavailable, and features or limits may change. Where the law allows, our liability is
          limited to what you paid us in the 12 months before a claim.
        </p>
      </section>
    </LegalPage>
  );
}
