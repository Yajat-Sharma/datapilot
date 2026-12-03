import Link from "next/link";

const linkClass = "hover:text-[var(--ink-primary)] hover:underline underline-offset-4";

export function SiteFooter() {
  return (
    <footer className="border-t border-[var(--border-hairline)] px-5 py-6 text-xs text-[var(--ink-tertiary)] sm:px-8">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
        <p>© {new Date().getFullYear()} DataPilot</p>
        <nav aria-label="Footer" className="flex flex-wrap gap-x-5 gap-y-2">
          <Link href="/pricing" className={linkClass}>
            Pricing
          </Link>
          <Link href="/privacy" className={linkClass}>
            Privacy
          </Link>
          <Link href="/terms" className={linkClass}>
            Terms &amp; refunds
          </Link>
        </nav>
      </div>
    </footer>
  );
}
