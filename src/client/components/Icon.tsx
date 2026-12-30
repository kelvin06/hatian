/** The preview's single line-icon set. Icons are decoration: the words carry the meaning. */
import type { ReactNode } from 'react';

const PATHS = {
  back: <path d="M15 5l-7 7 7 7" />,
  plus: <path d="M12 5v14M5 12h14" />,
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="1" />
      <path d="M8 11V8a4 4 0 018 0v3" />
    </>
  ),
  check: <path d="M4 12.5l5 5L20 6.5" />,
  open: (
    <>
      <rect x="5" y="11" width="14" height="9" rx="1" />
      <path d="M8 11V8a4 4 0 017.5-2" />
    </>
  ),
  alert: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5V13M12 16.5v.01" />
    </>
  ),
  edit: <path d="M4 20l1-4L16 5l3 3L8 19zM14 7l3 3" />,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />,
  transient: <path d="M3 19V6M3 15h18M21 19v-7a3 3 0 00-3-3h-8v6" />,
  food: <path d="M7 3v18M4 3v5a3 3 0 006 0V3M17 21V3c-3 2-3 9 0 11" />,
  liquor: <path d="M10 3h4v5l2 3v10H8V11l2-3zM8 15h8" />,
  transport: <path d="M5 21V4h9v17M3 21h13M5 10h9M14 8h3l2 3v7a1.5 1.5 0 01-3 0v-4h-2" />,
  other: <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {PATHS[name]}
    </svg>
  );
}
