import { describe, expect, it } from 'vitest';
import { splitAmount } from '../src/worker/split';

const [A, B, C, D] = [1, 2, 3, 4];
const values = (amount: number, ids: number[]) => splitAmount(amount, ids).map((share) => share.shareCentavos);

describe('worked examples', () => {
  it('matches the spec table and totals', () => {
    expect(values(400000, [A, B, C, D])).toEqual([100000, 100000, 100000, 100000]);
    expect(values(150000, [A, B, C, D])).toEqual([37500, 37500, 37500, 37500]);
    expect(values(100000, [A, B, C])).toEqual([33334, 33333, 33333]);
    const totals: Record<number, number> = {};
    for (const share of [
      ...splitAmount(400000, [A, B, C, D]),
      ...splitAmount(150000, [A, B, C, D]),
      ...splitAmount(100000, [A, B, C]),
    ]) {
      totals[share.userId] = (totals[share.userId] ?? 0) + share.shareCentavos;
    }
    expect(totals).toEqual({ [A]: 170834, [B]: 170833, [C]: 170833, [D]: 137500 });
    expect(values(90000, [B, C])).toEqual([45000, 45000]);
    expect(values(2, [A, B, C])).toEqual([1, 1, 0]);
  });
});

describe('boundaries', () => {
  it('handles the limits', () => {
    expect(values(100000000, [A, B, C])).toEqual([33333334, 33333333, 33333333]);
    const fifty = Array.from({ length: 50 }, (_, i) => i + 1);
    expect(values(99999999, fifty)).toEqual([...Array(49).fill(2000000), 1999999]);
    expect(values(1, fifty)).toEqual([1, ...Array(49).fill(0)]);
    expect(values(12345, [A])).toEqual([12345]);
  });

  it('refuses no members and fractions', () => {
    expect(() => splitAmount(100, [])).toThrow(RangeError);
    expect(() => splitAmount(1.5, [A])).toThrow(RangeError);
  });

  it('always sums to the amount with shares within 1 centavo', () => {
    for (let n = 1; n <= 50; n += 1) {
      const ids = Array.from({ length: n }, (_, i) => i + 1);
      for (const amount of [1, 2, n - 1, n, n + 1, 999, 100001, 12345678, 100000000].filter((a) => a > 0)) {
        const shares = values(amount, ids);
        expect(shares.reduce((a, b) => a + b, 0)).toBe(amount);
        expect(Math.max(...shares) - Math.min(...shares)).toBeLessThanOrEqual(1);
        expect(shares.every(Number.isInteger)).toBe(true);
      }
    }
  });
});
