import type { AnchorHTMLAttributes, ReactNode } from "react";

interface DownloadButtonProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string;
  children: ReactNode;
  /** "primary" is the bold, animated call to action; "secondary" is the outlined variant. */
  variant?: "primary" | "secondary";
}

/**
 * Download call to action. The arrow drops into the tray every few seconds to draw the eye,
 * and on hover it keeps dropping while the button lifts and glows.
 */
export function DownloadButton({ href, children, variant = "primary", className = "", ...rest }: DownloadButtonProps) {
  return (
    <a href={href} className={`download-cta download-cta--${variant} ${className}`} {...rest}>
      <span className="download-cta__icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
          <g className="download-cta__arrow">
            <path d="M12 3v11" />
            <path d="m7.5 9.5 4.5 4.5 4.5-4.5" />
          </g>
          <path className="download-cta__tray" d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
        </svg>
      </span>
      <span>{children}</span>
    </a>
  );
}
