/** Money is whole centavos everywhere; pesos only exist as text. */

export const peso = (centavos: number) =>
  `₱${Math.floor(centavos / 100).toLocaleString('en-US')}.${String(centavos % 100).padStart(2, '0')}`;

/** Integer centavos, or null when the text is not an amount from 0.01 to 1,000,000.00. */
export function parseAmount(text: string): number | null {
  const match = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{0,2}))?$/.exec(text.trim());
  if (!match) return null;
  const centavos = Number(match[1]!.replace(/,/g, '')) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return centavos >= 1 && centavos <= 100_000_000 ? centavos : null;
}

const DATE_PARTS = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' } as const;

/** A ride date (YYYY-MM-DD) has no time zone, so it is read and shown as UTC. */
export const formatDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', ...DATE_PARTS });

/** A moment, such as a link's expiry, in the reader's own time zone. */
export const formatMoment = (iso: string) => new Date(iso).toLocaleDateString('en-US', DATE_PARTS);
