import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * A file name from a project name: keeps letters and digits of any script
 * (accented French, Arabic, …) plus space _ . -, and drops path separators,
 * control and bidi-control characters and other punctuation.
 */
export function safeFileName(name: string): string {
  return (
    name
      .normalize('NFC')
      .replace(/\p{Zs}/gu, ' ')
      .replace(/[^\p{L}\p{M}\p{N} _.-]/gu, '')
      .trim()
      .replace(/\s+/g, '_') || 'project'
  );
}
