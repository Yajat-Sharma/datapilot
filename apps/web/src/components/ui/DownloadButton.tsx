import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";

interface BaseProps {
  children: ReactNode;
  /** "primary" is the bold, animated call to action; "secondary" is the outlined variant. */
  variant?: "primary" | "secondary";
  className?: string;
}

/** A file link: give `href` (and usually `download`). */
type LinkProps = BaseProps & AnchorHTMLAttributes<HTMLAnchorElement> & { href: string };
/** A download made in the page (e.g. Save as PDF): give `onClick` and no `href`. */
type ActionProps = BaseProps & ButtonHTMLAttributes<HTMLButtonElement> & { href?: undefined };

const icon = (
  <span className="download-cta__icon" aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
      <g className="download-cta__arrow">
        <path d="M12 3v11" />
        <path d="m7.5 9.5 4.5 4.5 4.5-4.5" />
      </g>
      <path className="download-cta__tray" d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
    </svg>
  </span>
);

/**
 * Download call to action, the same on every page. The arrow drops into the tray every few
 * seconds to draw the eye, and on hover it keeps dropping while the button lifts and glows.
 */
export function DownloadButton(props: LinkProps | ActionProps) {
  const { children, variant = "primary", className = "", ...rest } = props;
  const classes = `download-cta download-cta--${variant} ${className}`;

  if (typeof props.href === "string") {
    return (
      <a className={classes} {...(rest as AnchorHTMLAttributes<HTMLAnchorElement>)}>
        {icon}
        <span>{children}</span>
      </a>
    );
  }
  return (
    <button type="button" className={classes} {...(rest as ButtonHTMLAttributes<HTMLButtonElement>)}>
      {icon}
      <span>{children}</span>
    </button>
  );
}
