import { describe, expect, it } from 'vitest';
import { FLEX_PROMPT } from './prompt';

describe('IBKR Configure with AI prompt', () => {
  it('fits IBKR’s 200-character limit and covers every needed section', () => {
    expect(FLEX_PROMPT.length).toBeLessThanOrEqual(200);
    for (const term of ['Trades', 'Closed Lots', 'Open Positions', 'Cash Transactions', 'Account', 'Instrument Info', 'Prior Positions', 'Funds', 'Corporate Actions', 'Transfers', 'Dividend Accruals']) {
      expect(FLEX_PROMPT).toContain(term);
    }
  });
});
