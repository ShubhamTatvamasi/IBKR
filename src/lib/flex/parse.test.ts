import { describe, expect, it } from 'vitest';
import { FlexParseError, parseFlexXml, toIsoDate } from './parse';

function statement(accountId: string, body = '', fromDate = '20250101', toDate = '20251231') {
  return `<FlexQueryResponse type="AF"><FlexStatements><FlexStatement accountId="${accountId}" fromDate="${fromDate}" toDate="${toDate}">${body}</FlexStatement></FlexStatements></FlexQueryResponse>`;
}

describe('toIsoDate', () => {
  it('accepts the date formats used by IBKR exports', () => {
    expect(toIsoDate('20250131')).toBe('2025-01-31');
    expect(toIsoDate('2025-01-31;202000')).toBe('2025-01-31');
    expect(toIsoDate('01/31/2025 20:20:00')).toBe('2025-01-31');
    expect(toIsoDate(' 2025-01-31 ')).toBe('2025-01-31');
  });

  it('rejects missing and unknown formats', () => {
    expect(toIsoDate(undefined)).toBeUndefined();
    expect(toIsoDate('31-01-2025')).toBeUndefined();
    expect(toIsoDate('not a date')).toBeUndefined();
  });
});

describe('parseFlexXml validation', () => {
  it('rejects malformed XML instead of silently accepting a partial document', () => {
    const malformed = statement('U1').replace('</FlexStatements>', '');
    expect(() => parseFlexXml(malformed, 'broken.xml')).toThrow(FlexParseError);
    expect(() => parseFlexXml(malformed, 'broken.xml')).toThrow(/broken\.xml: not valid XML/);
  });

  it('rejects non-Activity Flex exports and documents without statements', () => {
    expect(() => parseFlexXml('<FlexQueryResponse />', 'other.xml')).toThrow(/no <FlexQueryResponse>|no statements/);
    expect(() => parseFlexXml(statement('U1').replace('type="AF"', 'type="TRF"'), 'trade.xml')).toThrow(/Activity Flex Query is required/);
    expect(() => parseFlexXml('<FlexQueryResponse type="AF"><FlexStatements /></FlexQueryResponse>', 'empty.xml')).toThrow(/contains no statements/);
  });

  it('requires statement coverage dates', () => {
    const xml = '<FlexQueryResponse type="AF"><FlexStatements><FlexStatement accountId="U1" /></FlexStatements></FlexQueryResponse>';
    expect(() => parseFlexXml(xml, 'dates.xml')).toThrow(/statement has no from\/to date/);
  });
});

describe('parseFlexXml merging', () => {
  const cashRow = (amount: string) => `<CashTransactions><CashTransaction type="Dividends" amount="${amount}" currency="USD" symbol="AAPL" conid="1" dateTime="20250615;202000" transactionID="42" levelOfDetail="DETAIL" /></CashTransactions>`;

  it('uses the statement account when row account IDs are omitted', () => {
    const data = parseFlexXml(statement('U1', cashRow('10')), 'u1.xml');
    parseFlexXml(statement('U2', cashRow('20')), 'u2.xml', data);

    expect(data.cash).toHaveLength(2);
    expect(data.cash.map((t) => [t.accountId, t.amount.toNumber()])).toEqual([
      ['U1', 10],
      ['U2', 20],
    ]);
  });

  it('still de-duplicates overlapping exports with inherited account IDs', () => {
    const xml = statement('U1', cashRow('10'));
    const data = parseFlexXml(xml, 'first.xml');
    parseFlexXml(xml, 'overlap.xml', data);

    expect(data.cash).toHaveLength(1);
    expect(data.statements).toHaveLength(2);
  });

  it('merges account metadata supplied by different exports', () => {
    const first = statement('U1', '<AccountInformation currency="USD" />');
    const second = statement('U1', '<AccountInformation name="Example" dateOpened="20200102" dateFunded="20200103" ibEntity="IBLLC-US" />');
    const data = parseFlexXml(first, 'first.xml');
    parseFlexXml(second, 'second.xml', data);

    expect(data.accounts).toEqual([
      {
        accountId: 'U1',
        name: 'Example',
        baseCurrency: 'USD',
        dateOpened: '2020-01-02',
        dateFunded: '2020-01-03',
        ibEntity: 'IBLLC-US',
      },
    ]);
  });

  it('rolls back every change when any value in a file is invalid', () => {
    const data = parseFlexXml(statement('U1', cashRow('10')), 'u1.xml');
    const badCash = cashRow('20').replace('amount="20"', 'amount="not-a-number"');
    const invalid = statement('U2', '<AccountInformation name="Broken" dateOpened="20200101" />' + badCash, '20250101', '20251231');

    expect(() => parseFlexXml(invalid, 'broken.xml', data)).toThrow();
    expect(data.statements.map((s) => s.accountId)).toEqual(['U1']);
    expect(data.accounts.map((a) => a.accountId)).toEqual([]);
    expect(data.cash).toHaveLength(1);

    // Retrying a corrected file must not be affected by de-duplication keys from the failed attempt.
    parseFlexXml(statement('U2', cashRow('20')), 'u2.xml', data);
    expect(data.cash.map((t) => [t.accountId, t.amount.toNumber()])).toEqual([
      ['U1', 10],
      ['U2', 20],
    ]);
  });

  it('keeps distinct same-day sales when trade and transaction IDs are absent', () => {
    const pair = (time: string) => `
      <Trade currency="USD" assetCategory="STK" symbol="AAPL" conid="1" dateTime="${time}" tradeDate="20250615" quantity="-5" proceeds="500" ibCommission="-1" buySell="SELL" levelOfDetail="EXECUTION" />
      <Lot currency="USD" assetCategory="STK" symbol="AAPL" conid="1" dateTime="${time}" tradeDate="20250615" quantity="-5" cost="-100" fifoPnlRealized="399" buySell="SELL" levelOfDetail="CLOSED_LOT" openDateTime="20240101;100000" />`;
    const data = parseFlexXml(statement('U1', `<Trades>${pair('20250615;100000')}${pair('20250615;110000')}</Trades>`), 'sales.xml');

    expect(data.closedLots).toHaveLength(2);
    expect(data.closedLots.map((l) => l.realizedPnl.toNumber())).toEqual([399, 399]);
  });
});
