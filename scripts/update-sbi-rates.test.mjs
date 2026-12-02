import { describe, expect, it } from 'vitest';
import { parseCard } from './update-sbi-rates.mjs';

const card = `
  FOREX CARD RATES
  Date 02-12-2026 Time 10:30 am
  UNITED STATES DOLLAR USD/INR 90.12 91.00
  EURO EUR/INR 104.25 105.00
  GREAT BRITAIN POUND GBP/INR 118.50 119.00
  SINGAPORE DOLLAR SGD/INR 69.10 70.00
  HONG KONG DOLLAR HKD/INR 11.50 12.00
  JAPANESE YEN JPY/INR 58.25 59.00
  SWISS FRANC CHF/INR 111.20 112.00
  CANADIAN DOLLAR CAD/INR 64.30 65.00
  AUSTRALIAN DOLLAR AUD/INR 59.40 60.00
`;

describe('SBI card parser', () => {
  it('reads the card date, time and TT buying rate for every supported currency', () => {
    const out = parseCard(card);
    expect(out.date).toBe('2026-12-02');
    expect(out.time).toBe('10:30 AM');
    expect(Object.keys(out.rates)).toHaveLength(9);
    expect(out.rates.USD).toBe('90.12');
    expect(out.rates.JPY).toBe('58.25');
    expect(out.rates.AUD).toBe('59.40');
  });

  it('rejects a missing or impossible card date', () => {
    expect(() => parseCard('USD/INR 90.12')).toThrow('card date not found');
    expect(() => parseCard(card.replace('02-12-2026', '31-02-2026'))).toThrow('invalid card date');
  });
});
