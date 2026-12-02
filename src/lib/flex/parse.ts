import Decimal from 'decimal.js';
// The standalone validator currently requires Node's Buffer, so use the browser-compatible
// validator bundled with the parser until that changes.
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import type { IsoDate } from '../dates';
import type {
  Account,
  CashKind,
  CashTxn,
  ClosedLot,
  FlexData,
  Instrument,
  OpenLot,
} from './model';

type Attrs = Record<string, string>;
interface Node {
  tag: string;
  attrs: Attrs;
  children: Node[];
}

/** Asset classes whose trades feed capital gains and Schedule FA A3. ETFs are STK in IBKR. */
const EQUITY = new Set(['STK']);

export class FlexParseError extends Error {}

/** Converts IBKR date / date-time strings to YYYY-MM-DD. Supports yyyyMMdd, yyyy-MM-dd and MM/dd/yyyy prefixes. */
export function toIsoDate(raw: string | undefined): IsoDate | undefined {
  if (!raw) return undefined;
  const s = raw.trim();
  let m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  if (m) return `${m[3]}-${m[1]}-${m[2]}`;
  return undefined;
}

function dec(raw: string | undefined): Decimal {
  if (raw === undefined || raw.trim() === '' || raw === '--') return new Decimal(0);
  return new Decimal(raw.replace(/,/g, ''));
}

function toNodes(ordered: unknown[]): Node[] {
  const out: Node[] = [];
  for (const item of ordered as Record<string, unknown>[]) {
    const tag = Object.keys(item).find((k) => k !== ':@');
    if (!tag || tag === '#text' || tag === '?xml') continue;
    out.push({
      tag,
      attrs: (item[':@'] as Attrs) ?? {},
      children: toNodes((item[tag] as unknown[]) ?? []),
    });
  }
  return out;
}

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseAttributeValue: false,
  parseTagValue: false,
  trimValues: true,
});

function cashKind(type: string, description: string): CashKind {
  const t = type.toLowerCase();
  if (t.includes('withholding')) return 'withholding';
  if (t.includes('dividend')) return 'dividend'; // "Dividends", "Payment In Lieu Of Dividends"
  if (t.includes('interest') && t.includes('received')) return 'interest';
  if (/credit int/i.test(description) && t.includes('interest')) return 'interest';
  if (t.includes('deposit')) return 'transfer'; // "Deposits/Withdrawals"
  return 'other';
}

export function emptyFlexData(): FlexData {
  return {
    statements: [],
    accounts: [],
    instruments: new Map(),
    closedLots: [],
    openLots: [],
    cash: [],
    prices: [],
    funds: [],
    cashReports: [],
    corporateActions: [],
    transfers: [],
    dividendAccruals: [],
    unsupportedTrades: [],
    sections: new Set(),
    saleExecutions: 0,
    fields: new Map(),
  };
}

/** A mutable staging copy. Decimal values are immutable and can safely be shared. */
function cloneFlexData(d: FlexData): FlexData {
  const rows = <T extends object>(xs: T[]): T[] => xs.map((x) => ({ ...x }));
  const copy: FlexData = {
    statements: d.statements.map((s) => ({ ...s, sections: new Set(s.sections), fields: new Map([...s.fields].map(([k, v]) => [k, new Set(v)])) })),
    accounts: rows(d.accounts),
    instruments: new Map([...d.instruments].map(([k, v]) => [k, { ...v }])),
    closedLots: rows(d.closedLots),
    openLots: rows(d.openLots),
    cash: rows(d.cash),
    prices: rows(d.prices),
    funds: rows(d.funds),
    cashReports: rows(d.cashReports),
    corporateActions: rows(d.corporateActions),
    transfers: rows(d.transfers),
    dividendAccruals: rows(d.dividendAccruals),
    unsupportedTrades: rows(d.unsupportedTrades),
    sections: new Set(d.sections),
    saleExecutions: d.saleExecutions,
    fields: new Map([...d.fields].map(([k, v]) => [k, new Set(v)])),
  };
  seenKeys.set(copy, new Set(seenKeys.get(d)));
  return copy;
}

/**
 * Parses one Activity Flex Query XML export and merges it into `into`.
 * Rows already present (from an overlapping export) are skipped.
 */
export function parseFlexXml(xml: string, fileName: string, into: FlexData = emptyFlexData()): FlexData {
  const valid = XMLValidator.validate(xml);
  if (valid !== true) {
    throw new FlexParseError(`${fileName}: not valid XML (${valid.err.msg} at line ${valid.err.line}, column ${valid.err.col})`);
  }
  let doc: Node[];
  try {
    doc = toNodes(parser.parse(xml));
  } catch (e) {
    throw new FlexParseError(`${fileName}: not valid XML (${(e as Error).message})`);
  }
  const root = doc.find((n) => n.tag === 'FlexQueryResponse');
  if (!root) {
    throw new FlexParseError(
      `${fileName}: not an IBKR Flex Query XML export (no <FlexQueryResponse>). Make sure the query format is XML.`,
    );
  }
  if (root.attrs.type && root.attrs.type !== 'AF') {
    throw new FlexParseError(`${fileName}: this is a "${root.attrs.type}" Flex Query; an Activity Flex Query is required.`);
  }
  const statements = root.children.find((n) => n.tag === 'FlexStatements')?.children ?? [];
  const activityStatements = statements.filter((n) => n.tag === 'FlexStatement');
  if (!activityStatements.length) {
    throw new FlexParseError(`${fileName}: the Flex Query contains no statements. Export an Activity Flex Query for the required date range.`);
  }
  // Stage the whole file: a bad value near its end must not leave partial rows or coverage behind.
  const staged = cloneFlexData(into);
  for (const st of activityStatements) {
    parseStatement(st, fileName, staged);
  }
  resolveSymbolIds(staged);
  Object.assign(into, staged);
  seenKeys.set(into, new Set(seenKeys.get(staged)));
  return into;
}

function parseStatement(st: Node, fileName: string, d: FlexData) {
  const accountId = st.attrs.accountId ?? '';
  const fromDate = toIsoDate(st.attrs.fromDate);
  const toDate = toIsoDate(st.attrs.toDate);
  if (!fromDate || !toDate) throw new FlexParseError(`${fileName}: statement has no from/to date`);
  const info = { accountId, fromDate, toDate, fileName, sections: new Set<string>(), fields: new Map<string, Set<string>>(), saleExecutions: 0, closedLots: 0 };
  d.statements.push(info);

  const keys = seenKeys.get(d) ?? new Set<string>();
  seenKeys.set(d, keys);
  const once = (key: string) => (keys.has(key) ? false : (keys.add(key), true));

  for (const section of st.children) {
    // A selected section with nothing in the period is still exported as an empty element.
    d.sections.add(section.tag);
    info.sections.add(section.tag);
    const seen = d.fields.get(section.tag) ?? new Set<string>();
    const localSeen = info.fields.get(section.tag) ?? new Set<string>();
    for (const k of Object.keys(section.attrs)) {
      if (section.tag === 'AccountInformation') {
        seen.add(k);
        localSeen.add(k);
      }
    }
    for (const row of section.children) {
      for (const k of Object.keys(row.attrs)) {
        seen.add(k);
        localSeen.add(k);
      }
      // Row-level account IDs are optional when every row belongs to the containing statement.
      // Normalize them before building de-duplication keys so equal IDs from two accounts cannot collide.
      if (!row.attrs.accountId) row.attrs.accountId = accountId;
      // Queries built without the Conid field: key instruments by symbol until resolved.
      if (!row.attrs.conid && row.attrs.symbol) row.attrs.conid = `${SYMBOL_KEY}${row.attrs.symbol}|${row.attrs.currency ?? ''}`;
    }
    d.fields.set(section.tag, seen);
    info.fields.set(section.tag, localSeen);
    switch (section.tag) {
      case 'AccountInformation':
        addAccount(d, section.attrs, accountId);
        break;
      case 'SecuritiesInfo':
        for (const n of section.children) addInstrument(d, n.attrs);
        break;
      case 'Trades': {
        const salesBefore = d.saleExecutions;
        const lotsBefore = d.closedLots.length;
        parseTrades(section.children, accountId, d, once);
        info.saleExecutions += d.saleExecutions - salesBefore;
        info.closedLots += d.closedLots.length - lotsBefore;
        break;
      }
      case 'OpenPositions':
        for (const { attrs: a } of section.children) {
          // Lot rows carry an open date; without the Level of Detail field that is the only tell.
          if (a.levelOfDetail ? a.levelOfDetail !== 'LOT' : !a.openDateTime) continue;
          if (!EQUITY.has(a.assetCategory)) continue;
          const reportDate = toIsoDate(a.reportDate) ?? toDate;
          const openDate = toIsoDate(a.openDateTime);
          if (!openDate) continue;
          if (!once(`op|${a.accountId}|${reportDate}|${a.conid}|${a.openDateTime}|${a.position}|${a.costBasisMoney}`)) continue;
          addInstrument(d, a);
          const lot: OpenLot = {
            accountId: a.accountId ?? accountId,
            conid: a.conid,
            symbol: a.symbol,
            description: a.description ?? a.symbol,
            currency: a.currency,
            assetCategory: a.assetCategory,
            reportDate,
            openDateTime: a.openDateTime,
            openDate,
            quantity: dec(a.position ?? a.quantity),
            costBasisMoney: dec(a.costBasisMoney),
            markPrice: dec(a.markPrice),
          };
          d.openLots.push(lot);
        }
        break;
      case 'CashTransactions':
        for (const { attrs: a } of section.children) {
          if (a.levelOfDetail && a.levelOfDetail !== 'DETAIL') continue;
          const date = toIsoDate(a.dateTime) ?? toIsoDate(a.settleDate) ?? toIsoDate(a.reportDate);
          if (!date) continue;
          const key = a.transactionID
            ? `ct|${a.accountId}|${a.transactionID}`
            : `ct|${a.accountId}|${a.type}|${a.dateTime}|${a.conid}|${a.amount}|${a.description}`;
          if (!once(key)) continue;
          const txn: CashTxn = {
            accountId: a.accountId ?? accountId,
            type: a.type ?? '',
            kind: cashKind(a.type ?? '', a.description ?? ''),
            conid: a.conid || undefined,
            symbol: a.symbol || undefined,
            isin: a.isin || undefined,
            issuerCountryCode: a.issuerCountryCode || undefined,
            currency: a.currency,
            date,
            amount: dec(a.amount),
            description: a.description ?? '',
          };
          d.cash.push(txn);
        }
        break;
      case 'PriorPeriodPositions':
        for (const { attrs: a } of section.children) {
          if (!EQUITY.has(a.assetCategory)) continue;
          const date = toIsoDate(a.date);
          if (!date || !a.price) continue;
          if (!once(`pp|${a.accountId}|${a.conid}|${date}`)) continue;
          d.prices.push({ accountId: a.accountId ?? accountId, conid: a.conid, date, price: dec(a.price), currency: a.currency });
        }
        break;
      case 'StmtFunds':
        for (const { attrs: a } of section.children) {
          const date = toIsoDate(a.date) ?? toIsoDate(a.reportDate);
          if (!date) continue;
          const key = `sf|${a.accountId}|${a.currency}|${a.levelOfDetail}|${date}|${a.activityCode}|${a.amount}|${a.balance}|${a.tradeID ?? ''}|${a.transactionID ?? ''}`;
          if (!once(key)) continue;
          d.funds.push({
            accountId: a.accountId ?? accountId,
            currency: a.currency,
            levelOfDetail: a.levelOfDetail ?? '',
            date,
            amount: dec(a.amount),
            balance: dec(a.balance),
            activityCode: a.activityCode ?? '',
          });
        }
        break;
      case 'CashReport':
        for (const { attrs: a } of section.children) {
          // Overlapping files repeat the same period's report; keep one per account, currency and period.
          if (!once(`cr|${a.accountId}|${a.currency}|${a.levelOfDetail}|${a.fromDate ?? fromDate}|${a.toDate ?? toDate}`)) continue;
          d.cashReports.push({
            accountId: a.accountId ?? accountId,
            currency: a.currency,
            levelOfDetail: a.levelOfDetail ?? '',
            fromDate: toIsoDate(a.fromDate) ?? fromDate,
            toDate: toIsoDate(a.toDate) ?? toDate,
            startingCash: dec(a.startingCash),
            endingCash: dec(a.endingCash),
          });
        }
        break;
      case 'CorporateActions':
        for (const { attrs: a } of section.children) {
          const date = toIsoDate(a.dateTime) ?? toIsoDate(a.reportDate);
          if (!date || !once(`ca|${a.accountId}|${a.transactionID ?? `${a.conid}|${a.dateTime}|${a.type}|${a.quantity}`}`)) continue;
          d.corporateActions.push({
            accountId: a.accountId ?? accountId,
            conid: a.conid,
            symbol: a.symbol,
            date,
            type: a.type ?? '',
            description: a.description ?? a.actionDescription ?? '',
            quantity: dec(a.quantity),
          });
        }
        break;
      case 'Transfers':
        for (const { attrs: a } of section.children) {
          if (!EQUITY.has(a.assetCategory)) continue;
          const date = toIsoDate(a.date) ?? toIsoDate(a.dateTime) ?? toIsoDate(a.reportDate);
          if (!date || !once(`tf|${a.accountId}|${a.transactionID ?? `${a.conid}|${date}|${a.quantity}|${a.direction}`}`)) continue;
          const qty = dec(a.quantity);
          d.transfers.push({
            accountId: a.accountId ?? accountId,
            conid: a.conid,
            symbol: a.symbol,
            date,
            type: a.type ?? '',
            direction: (a.direction ?? '').toUpperCase() === 'OUT' || qty.lt(0) ? 'OUT' : 'IN',
            quantity: qty.abs(),
            description: a.description ?? '',
          });
        }
        break;
      case 'ChangeInDividendAccruals':
        for (const { attrs: a } of section.children) {
          if (!once(`da|${a.accountId}|${a.conid}|${a.exDate}|${a.payDate}|${a.code ?? ''}|${a.date ?? ''}`)) continue;
          d.dividendAccruals.push({
            accountId: a.accountId ?? accountId,
            conid: a.conid,
            exDate: toIsoDate(a.exDate),
            payDate: toIsoDate(a.payDate),
          });
        }
        break;
    }
  }
}

const seenKeys = new WeakMap<FlexData, Set<string>>();

/** Prefix of a placeholder instrument id used when a section has no Conid field. */
export const SYMBOL_KEY = 'sym:';

/** Replace symbol placeholders with real conids wherever another section supplied the mapping. */
function resolveSymbolIds(d: FlexData) {
  const real = new Map<string, string>();
  for (const i of d.instruments.values()) {
    if (!i.conid.startsWith(SYMBOL_KEY) && i.symbol) real.set(`${SYMBOL_KEY}${i.symbol}|${i.currency ?? ''}`, i.conid);
  }
  if (!real.size) return;
  const fix = (id: string | undefined) => (id && real.get(id)) || id;
  for (const r of d.openLots) r.conid = fix(r.conid)!;
  for (const r of d.closedLots) r.conid = fix(r.conid)!;
  for (const r of d.prices) r.conid = fix(r.conid)!;
  for (const r of d.cash) r.conid = fix(r.conid);
  for (const r of d.corporateActions) r.conid = fix(r.conid)!;
  for (const r of d.transfers) r.conid = fix(r.conid)!;
  for (const r of d.dividendAccruals) r.conid = fix(r.conid)!;
  for (const [id, inst] of [...d.instruments]) {
    const to = real.get(id);
    if (to) {
      d.instruments.delete(id);
      const target = d.instruments.get(to);
      if (target) d.instruments.set(to, { ...inst, ...target, description: target.description || inst.description });
    }
  }
}

function addAccount(d: FlexData, a: Attrs, statementAccountId: string) {
  const accountId = a.accountId || statementAccountId;
  if (!accountId) return;
  const prev = d.accounts.find((x) => x.accountId === accountId);
  const acct: Account = {
    accountId,
    name: a.name || prev?.name || '',
    baseCurrency: a.currency || prev?.baseCurrency || 'USD',
    dateOpened: toIsoDate(a.dateOpened) ?? prev?.dateOpened,
    dateFunded: toIsoDate(a.dateFunded) ?? prev?.dateFunded,
    ibEntity: a.ibEntity || prev?.ibEntity,
  };
  if (prev) Object.assign(prev, acct);
  else d.accounts.push(acct);
}

function addInstrument(d: FlexData, a: Attrs) {
  if (!a.conid) return;
  const prev = d.instruments.get(a.conid);
  const next: Instrument = {
    conid: a.conid,
    symbol: a.symbol ?? prev?.symbol ?? '',
    description: a.description || prev?.description || a.symbol || '',
    isin: a.isin || prev?.isin,
    assetCategory: a.assetCategory ?? prev?.assetCategory ?? '',
    subCategory: a.subCategory || prev?.subCategory,
    issuerCountryCode: a.issuerCountryCode || prev?.issuerCountryCode,
    currency: a.currency || prev?.currency,
  };
  d.instruments.set(a.conid, next);
}

/** Trade rows are followed by the CLOSED_LOT rows they closed; document order links them. */
function parseTrades(rows: Node[], accountId: string, d: FlexData, once: (k: string) => boolean) {
  let parent: Attrs | undefined;
  for (const { tag, attrs: a } of rows) {
    const level = a.levelOfDetail ?? (tag === 'Lot' ? 'CLOSED_LOT' : '');
    if (level === 'EXECUTION' || (tag === 'Trade' && level !== 'CLOSED_LOT')) {
      parent = a;
      addInstrument(d, a);
      if (EQUITY.has(a.assetCategory) && a.buySell?.startsWith('SELL') && once(`se|${a.accountId}|${a.tradeID ?? `${a.conid}|${a.dateTime}|${a.quantity}`}`)) d.saleExecutions++;
      if (!EQUITY.has(a.assetCategory) && a.assetCategory !== 'CASH') {
        const date = toIsoDate(a.tradeDate) ?? toIsoDate(a.dateTime);
        if (date && once(`ut|${a.accountId}|${a.tradeID ?? a.transactionID ?? `${a.conid}|${a.dateTime}|${a.quantity}`}`)) {
          d.unsupportedTrades.push({ symbol: a.symbol, assetCategory: a.assetCategory, date });
        }
      }
      continue;
    }
    if (level !== 'CLOSED_LOT' || !EQUITY.has(a.assetCategory)) continue;

    const closeDate = toIsoDate(a.tradeDate) ?? toIsoDate(a.dateTime);
    const openDate = toIsoDate(a.openDateTime);
    if (!closeDate || !openDate) continue;
    const quantity = dec(a.quantity).abs();
    const cost = dec(a.cost).abs();
    const realizedPnl = dec(a.fifoPnlRealized);

    const sameTrade =
      parent &&
      parent.conid === a.conid &&
      (toIsoDate(parent.tradeDate) ?? toIsoDate(parent.dateTime)) === closeDate &&
      !dec(parent.quantity).isZero();
    let proceeds: Decimal;
    let commission: Decimal;
    let proceedsSource: ClosedLot['proceedsSource'];
    if (sameTrade && parent) {
      const share = quantity.div(dec(parent.quantity).abs());
      proceeds = dec(parent.proceeds).abs().mul(share);
      commission = dec(parent.ibCommission).abs().mul(share);
      proceedsSource = 'execution';
    } else {
      proceeds = cost.add(realizedPnl);
      commission = new Decimal(0);
      proceedsSource = 'derived';
    }
    const executionKey = parent?.tradeID ?? parent?.transactionID ?? `${parent?.dateTime ?? a.dateTime}|${parent?.quantity ?? ''}|${parent?.proceeds ?? ''}`;
    const key = `cl|${a.accountId}|${sameTrade ? executionKey : a.dateTime}|${a.conid}|${a.openDateTime}|${a.quantity}|${a.cost}`;
    if (!once(key)) continue;
    d.closedLots.push({
      accountId: a.accountId ?? accountId,
      conid: a.conid,
      symbol: a.symbol,
      currency: a.currency,
      assetCategory: a.assetCategory,
      openDateTime: a.openDateTime,
      openDate,
      closeDate,
      quantity,
      cost,
      proceeds,
      commission,
      realizedPnl,
      proceedsSource,
      isShortCover: (sameTrade && parent?.buySell?.startsWith('BUY')) ?? false,
    });
  }
}
