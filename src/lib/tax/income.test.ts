import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { Collector, DEFAULT_SETTINGS, type Conversion } from './common';
import { country } from './countries';
import { ftcGroups, type IncomeRow, type TaxRow } from './income';

const us = country('US');
const conversion = (amount: number): Conversion => ({
  foreign: new Decimal(amount),
  currency: 'USD',
  rate: new Decimal(1),
  requestedDate: '2025-05-31',
  rateDate: '2025-05-31',
  staleDays: 0,
  manual: false,
  inr: new Decimal(amount),
});

describe('foreign tax credit corrections', () => {
  it('never produces negative relief when net income is nonpositive', () => {
    const dividends: IncomeRow[] = [{
      txn: { accountId: 'U1', type: 'Dividends', kind: 'dividend', conid: '1', currency: 'USD', date: '2025-06-15', amount: new Decimal(-100), description: 'Dividend reversal' },
      description: 'Dividend reversal',
      country: us,
      quarter: 0,
      conv: conversion(-100),
      withheldForeign: new Decimal(0),
    }];
    const taxes: TaxRow[] = [{
      txn: { accountId: 'U1', type: 'Withholding Tax', kind: 'withholding', conid: '1', currency: 'USD', date: '2025-06-15', amount: new Decimal(-25), description: 'Tax' },
      head: 'dividend',
      country: us,
      conv: conversion(25),
    }];
    const log = new Collector();
    const groups = ftcGroups({ dividends, interest: [], taxes }, DEFAULT_SETTINGS, log);

    expect(groups).toEqual([]);
    expect(log.warnings.some((w) => w.message.includes('not positive after corrections'))).toBe(true);
    expect(groups.every((g) => g.reliefInr.gte(0))).toBe(true);
  });
});
