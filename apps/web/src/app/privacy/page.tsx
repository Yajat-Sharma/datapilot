import type { Metadata } from "next";
import { LegalPage } from "@/components/LegalPage";

export const metadata: Metadata = {
  title: "Privacy — DataPilot",
  description: "What happens to your files and your data when you use DataPilot.",
};

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy"
      intro="The short version: your files are processed to give you results, kept only while you work, and never sold or used to train AI."
    >
      <section>
        <h2>Your files</h2>
        <ul>
          <li>
            Files you upload, and Google Sheets you import, are processed on our server to clean and
            analyze them. They are held in memory, not saved to disk or a database.
          </li>
          <li>
            Each file is removed after 4 hours without activity, or sooner if the server is busy or restarts.
            Cancelling an analysis removes its file straight away.
          </li>
          <li>
            For a Google Sheets link, we download only the tab the link points to, once, when you click
            Import.
          </li>
          <li>
            Cleaning and analysis run on our server with fixed rules, not AI. The optional “Check with AI”
            button on the Dashboard sends an AI provider computed summaries only (counts, totals, averages,
            common category values and our findings), never rows from your file, and only when you click it.
          </li>
          <li>We don’t sell your data, share it with advertisers, or use it to train AI models.</li>
        </ul>
      </section>

      <section>
        <h2>Stored in your browser</h2>
        <p>
          Your list of recent analyses, your data-quality rules and your theme choice are saved in your
          own browser (local storage). Clearing your browser data removes them. If you sign in, your
          sign-in session is kept there too.
        </p>
      </section>

      <section>
        <h2>Accounts</h2>
        <p>
          You only need an account to buy Pro. If you create one, we store your email address and
          your plan. Sign-in is handled by Supabase, which stores your password in hashed form; we
          never see it.
        </p>
      </section>

      <section>
        <h2>Payments</h2>
        <p>
          Pro subscriptions are sold through Lemon Squeezy, which acts as the seller and handles your
          payment details, taxes and receipts. We receive your subscription status (for example,
          active or cancelled), never your card details.
        </p>
      </section>

      <section>
        <h2>Services we use</h2>
        <ul>
          <li>Vercel hosts the website.</li>
          <li>Render runs the server that processes your files.</li>
          <li>Supabase handles sign-in and stores account details.</li>
          <li>Lemon Squeezy handles payments.</li>
        </ul>
        <p>We don’t use advertising or tracking cookies.</p>
      </section>

      <section>
        <h2>Your choices</h2>
        <p>
          You can use DataPilot without an account. If you have one, you can ask us to delete it and
          everything stored with it; cancel any Pro subscription first.
        </p>
      </section>
    </LegalPage>
  );
}
