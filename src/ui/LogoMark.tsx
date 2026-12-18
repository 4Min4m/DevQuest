/** The Opsipelago mark (design/handoff/logo-mark.svg) drawn in token colours, so it follows the theme. Decorative. */
export function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <svg className="dq-mark" width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <circle cx="24" cy="24" r="22" className="dq-mark__sun" />
      <path d="M6 36 A18 10 0 0 1 42 36 Z" className="dq-mark__hill" />
      <rect x="22" y="10" width="3" height="22" className="dq-mark__hill" />
      <path d="M25 10 L37 15 L25 20 Z" className="dq-mark__flag" />
    </svg>
  );
}
