'use client';
import { useEffect, useRef, useState } from 'react';
import { Input, Label } from '@/components/ui/input';
import { useEditor } from '../store';

/**
 * Text field that edits a document value: commits on Enter/blur, reverts on
 * Escape, and shows a validation error without committing invalid input.
 * `mono` fields hold references, net names or engineering values and stay
 * left-to-right (with their unit on the right) in every language; other
 * fields follow the direction of what is typed.
 */
export function CommitField({
  id,
  label,
  value,
  validate,
  onCommit,
  disabled,
  suffix,
  focusKey,
  mono,
}: {
  id: string;
  label: string;
  value: string;
  validate?: (v: string) => string | null;
  onCommit: (v: string) => void;
  disabled?: boolean;
  suffix?: string;
  focusKey?: string;
  mono?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const focus = useEditor((s) => s.focusProperty);

  useEffect(() => {
    setDraft(value);
    setError(null);
  }, [value]);

  useEffect(() => {
    if (focus && focusKey && focus.key === focusKey) {
      ref.current?.focus();
      ref.current?.select();
    }
  }, [focus, focusKey]);

  const commit = () => {
    if (draft === value) return;
    const err = validate?.(draft) ?? null;
    setError(err);
    if (!err) onCommit(draft);
  };

  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative" dir={mono ? 'ltr' : undefined}>
        <Input
          ref={ref}
          id={id}
          value={draft}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          className={mono ? 'font-mono text-xs' : undefined}
          dir={mono ? 'ltr' : 'auto'}
          onChange={(e) => {
            setDraft(e.target.value);
            if (error) setError(validate?.(e.target.value) ?? null);
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commit();
              (e.target as HTMLInputElement).blur();
            }
            if (e.key === 'Escape') {
              setDraft(value);
              setError(null);
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
        {suffix ? <span className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2 text-xs text-fg-subtle">{suffix}</span> : null}
      </div>
      {error ? <p className="text-[11px] text-danger">{error}</p> : null}
    </div>
  );
}
