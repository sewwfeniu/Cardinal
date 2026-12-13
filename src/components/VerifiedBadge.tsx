/** Галочка подтверждённого аккаунта (официальный бот Cardinal) */
export function VerifiedBadge({ size = 16 }: { size?: number }) {
  return (
    <svg
      className="verified"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      role="img"
      aria-label="Подтверждённый аккаунт"
    >
      <circle cx="12" cy="12" r="11" fill="currentColor" />
      <path
        d="M7.4 12.4l3.1 3.1 6.1-6.3"
        fill="none"
        stroke="#fff"
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
