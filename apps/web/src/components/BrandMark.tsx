/**
 * The DataPilot mark: a circle, a triangle and a bar stacked on a dark tile.
 * Keep in step with src/app/icon.svg and services/api/app/services/brand_logo.py.
 */
export function BrandMark({ className = "size-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="8" fill="#1d1d1f" />
      <circle cx="16" cy="8.2" r="3.1" fill="#2b8cff" />
      <path d="M16 12.6 L23.2 21.2 L8.8 21.2 Z" fill="#bbbbbc" />
      <rect x="7" y="22.6" width="18" height="4.2" rx="1.6" fill="#ffffff" />
    </svg>
  );
}
