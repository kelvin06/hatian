import { describe, expect, it } from 'vitest';
import { formatDate, parseAmount, peso } from '../../src/client/money';

describe('money text', () => {
  it.each([
    ['0.01', 1],
    ['1,000,000', 100_000_000],
    ['1000000.00', 100_000_000],
    ['0.29', 29],
    ['1234.57', 123457],
    ['1,234.5', 123450],
    [' 7. ', 700],
  ])('reads %s as whole centavos', (text, centavos) => {
    expect(parseAmount(text)).toBe(centavos);
  });

  it.each(['', '0', '1000000.01', '12.345', '1,00', 'abc', '-1', '1e3', '.5', '9999999999999999'])('refuses "%s"', (text) => {
    expect(parseAmount(text)).toBeNull();
  });

  it('shows pesos and dates', () => {
    expect(peso(479166)).toBe('₱4,791.66');
    expect(peso(5)).toBe('₱0.05');
    expect(formatDate('2026-12-19')).toBe('Sat, Dec 19, 2026');
  });
});
