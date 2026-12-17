/** CircuitForge mark: a hexagonal "die" with a forged trace and two pads. */
export function LogoMark({ className = 'size-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <path d="M16 2.5 28 9.25v13.5L16 29.5 4 22.75V9.25Z" fill="var(--accent)" />
      <path d="M9 19.5h5.5l3-7h5.5" fill="none" stroke="var(--accent-fg)" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="9" cy="19.5" r="2.2" fill="var(--accent-fg)" />
      <circle cx="23" cy="12.5" r="2.2" fill="var(--accent-fg)" />
    </svg>
  );
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2" dir="ltr">
      <LogoMark />
      {compact ? null : (
        <span className="text-[15px] font-semibold tracking-tight text-fg">
          Circuit<span className="text-accent">Forge</span>
        </span>
      )}
    </span>
  );
}
