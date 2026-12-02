import Decimal from 'decimal.js';
import { describe, expect, it, vi } from 'vitest';
import { clearStored, inr, raw, removeStored } from './format';

describe('rupee formatting', () => {
  it('leaves missing values unavailable instead of turning them into zero', () => {
    expect(inr(undefined)).toBe('—');
    expect(raw(undefined)).toBeUndefined();
    expect(raw(null)).toBeUndefined();
  });

  it('uses the same half-up rounding for displayed and copied values', () => {
    for (const value of [1.5, 2.5, -1.5, -2.5]) {
      const d = new Decimal(value);
      expect(raw(d)).toBe(inr(d).replace(/[₹,]/g, ''));
    }
    expect(inr(-1.5)).toBe('₹-2');
    expect(raw(-1.5)).toBe('-2');
  });

  it('preserves legitimate zeroes', () => {
    expect(inr(new Decimal(0))).toBe('₹0');
    expect(raw(new Decimal(0))).toBe('0');
  });
});

describe('stored privacy data', () => {
  it('clears every AIS entry without deleting unrelated settings', () => {
    const values = new Map([
      ['ibkr-tax:ais:U1:2025', '{}'],
      ['ibkr-tax:ais:U2:2024', '{}'],
      ['ibkr-tax:settings', '{}'],
      ['unrelated', 'keep'],
    ]);
    vi.stubGlobal('localStorage', {
      get length() { return values.size; },
      key: (i: number) => [...values.keys()][i] ?? null,
      removeItem: (key: string) => { values.delete(key); },
    });
    try {
      clearStored('ais:');
      removeStored('settings');
      expect([...values.keys()]).toEqual(['unrelated']);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
