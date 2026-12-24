/**
 * The product name, drawn. Its third p is the logo: an opening with a piece in
 * it, so that the name reads as App and port. The same drawing is in
 * `apps/windows-client/src/ui/Brand.tsx` and `docs/assets/brand`.
 */
export function Wordmark({ height, label }: { height: number; label: string }) {
  return (
    <svg
      aria-label={label}
      className="wordmark"
      height={height}
      role="img"
      viewBox="0 -6.65 96.35 23.05"
      width={Math.round((height * 96.35) / 23.05)}
    >
      <path
        d="M0 11.85 5.4-6.65h3.2L14 11.85h-3.02L9.71 7.5H4.29l-1.27 4.35zM7-1.78 5.14 4.6h3.72z"
        fill="currentColor"
        fillRule="evenodd"
      />
      <path
        d="M17.35 16.4V0h6.8a3.6 3.6 0 0 1 3.6 3.6v3.2a3.6 3.6 0 0 1-3.6 3.6h-6.8M32.95 16.4V0h6.8a3.6 3.6 0 0 1 3.6 3.6v3.2a3.6 3.6 0 0 1-3.6 3.6h-6.8M48.55 16.4V0h6.8a3.6 3.6 0 0 1 3.6 3.6v3.2a3.6 3.6 0 0 1-3.6 3.6h-6.8M67.75 0h3.2a3.6 3.6 0 0 1 3.6 3.6v3.2a3.6 3.6 0 0 1-3.6 3.6h-3.2a3.6 3.6 0 0 1-3.6-3.6V3.6a3.6 3.6 0 0 1 3.6-3.6zM79.75 11.85V3.6a3.6 3.6 0 0 1 3.6-3.6h2.2M90.75-5.2v12a3.6 3.6 0 0 0 3.6 3.6h2M88.05 0h8.3"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.9"
      />
      <rect
        className="wordmark-piece"
        height="4.8"
        rx="1"
        width="4.8"
        x="51.35"
        y="2.8"
      />
    </svg>
  );
}
