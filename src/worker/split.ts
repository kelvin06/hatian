/**
 * The one split rule. Pure, so the client can use it for its preview.
 * `userIds` are the included members in ride join order (`position`). The first
 * `amount % n` of them pay one centavo more, so the shares always sum to the amount.
 */
export interface Share {
  userId: number;
  shareCentavos: number;
}

export function splitAmount(amountCentavos: number, userIds: readonly number[]): Share[] {
  if (!Number.isSafeInteger(amountCentavos) || amountCentavos < 0) throw new RangeError('Amount must be whole centavos.');
  if (userIds.length === 0) throw new RangeError('At least one member is needed.');
  const base = Math.floor(amountCentavos / userIds.length);
  const remainder = amountCentavos - base * userIds.length;
  return userIds.map((userId, index) => ({ userId, shareCentavos: index < remainder ? base + 1 : base }));
}
