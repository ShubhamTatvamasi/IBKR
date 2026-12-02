// Adds today's SBI TT buying rates to public/data/ttbr/{CCY}.json.
//
// Source: SBI's published "Forex Card Rates" PDF. It only ever shows the current card, so the
// archive is built by running this daily (see .github/workflows/deploy.yml) and committing the result.
// A date that is already recorded is never overwritten: the first card seen for a day is kept.
//
//   node scripts/update-sbi-rates.mjs [path/to/card.pdf]   (defaults to downloading the live card)
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { extractText, getDocumentProxy } from 'unpdf';

const CARD_URLS = [
  'https://sbi.bank.in/documents/16012/1400784/FOREX_CARD_RATES.pdf',
  'https://bank.sbi/documents/16012/1400784/FOREX_CARD_RATES.pdf',
];
const CURRENCIES = ['USD', 'EUR', 'GBP', 'SGD', 'HKD', 'JPY', 'CHF', 'CAD', 'AUD'];
/** SBI quotes these per 100 units of foreign currency. */
const PER_100 = new Set(['JPY', 'THB', 'KRW']);
const SOURCE = 'State Bank of India — Forex Card Rates, TT buying rate';
const DIR = new URL('../public/data/ttbr/', import.meta.url);

async function loadCard(local) {
  if (local) return new Uint8Array(await readFile(local));
  for (const url of CARD_URLS) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (rate archive)' }, signal: AbortSignal.timeout(20_000) });
      if (res.ok && res.headers.get('content-type')?.includes('pdf')) return new Uint8Array(await res.arrayBuffer());
      console.warn(`${url}: HTTP ${res.status} or non-PDF response`);
    } catch (e) {
      console.warn(`${url}: ${e.message}`);
    }
  }
  throw new Error('could not download the SBI forex card');
}

export function parseCard(text) {
  const d = /Date\s+(\d{2})-(\d{2})-(\d{4})/.exec(text);
  const t = /Time\s+(\d{1,2}:\d{2}\s*[AP]M)/i.exec(text);
  if (!d) throw new Error('card date not found');
  const date = `${d[3]}-${d[2]}-${d[1]}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) throw new Error(`invalid card date ${d[0]}`);
  const rates = {};
  for (const ccy of CURRENCIES) {
    // e.g. "UNITED STATES DOLLAR USD/INR 95.85 96.7 ..." — the first number is TT BUY.
    const m = new RegExp(`\\b${ccy}/INR\\s+([\\d.]+)`).exec(text);
    if (m && Number(m[1]) > 0) rates[ccy] = m[1];
  }
  return { date, time: t?.[1].replace(/\s+/g, ' ').toUpperCase(), rates };
}

async function readJson(name, fallback) {
  try {
    return JSON.parse(await readFile(new URL(name, DIR), 'utf8'));
  } catch (e) {
    // A missing file can be initialized; malformed or unreadable history must never be replaced.
    if (e?.code === 'ENOENT') return fallback;
    throw new Error(`could not read existing rate archive ${name}: ${e.message}`);
  }
}

function validateArchive(file, ccy) {
  if (file.currency !== ccy || !file.rates || typeof file.rates !== 'object' || Array.isArray(file.rates)) {
    throw new Error(`invalid existing rate archive ${ccy}.json`);
  }
  for (const [date, rate] of Object.entries(file.rates)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !(Number(rate) > 0)) throw new Error(`invalid rate in existing archive ${ccy}.json at ${date}`);
  }
}

export async function updateRates(local = process.argv[2]) {
  const pdf = await getDocumentProxy(await loadCard(local));
  const { text } = await extractText(pdf, { mergePages: true });
  const card = parseCard(text);
  console.log(`SBI card ${card.date} ${card.time ?? ''}`);
  const missing = CURRENCIES.filter((ccy) => !card.rates[ccy]);
  if (missing.length) throw new Error(`SBI card ${card.date} did not contain ${missing.join(', ')} — no rates were written`);

  // Read and validate every input, and prepare every output, before writing anything.
  const index = await readJson('index.json', { currencies: {} });
  if (!index.currencies || typeof index.currencies !== 'object' || Array.isArray(index.currencies)) throw new Error('invalid existing rate archive index.json');
  const pending = [];
  for (const ccy of CURRENCIES) {
    const file = await readJson(`${ccy}.json`, { currency: ccy, rates: {} });
    validateArchive(file, ccy);
    const next = {
      currency: ccy,
      per: PER_100.has(ccy) ? 100 : 1,
      source: SOURCE,
      from: '',
      to: '',
      rates: { ...file.rates },
    };
    const rate = card.rates[ccy];
    if (!next.rates[card.date]) {
      next.rates[card.date] = rate;
      console.log(`  ${ccy} ${rate}`);
    }
    const dates = Object.keys(next.rates).sort();
    next.rates = Object.fromEntries(dates.map((k) => [k, next.rates[k]]));
    next.from = dates[0];
    next.to = dates.at(-1);
    for (const [date, previous] of Object.entries(file.rates)) {
      if (next.rates[date] !== previous) throw new Error(`refusing to overwrite ${ccy} history at ${date}`);
    }
    pending.push({ ccy, file, next, dates });
    index.currencies[ccy] = { from: next.from, to: next.to, count: dates.length, per: next.per };
  }

  const latestExisting = pending.flatMap((p) => Object.keys(p.file.rates)).sort().at(-1);
  if (latestExisting && card.date < latestExisting) throw new Error(`SBI card ${card.date} is older than the archive's latest date ${latestExisting} — no rates were written`);

  let changed = false;
  for (const { ccy, file, next } of pending) {
    const out = JSON.stringify(next);
    if (out !== JSON.stringify(file)) {
      await writeFile(new URL(`${ccy}.json`, DIR), out);
      changed = true;
    }
  }
  if (changed) {
    index.source = SOURCE;
    index.updatedAt = new Date().toISOString();
    delete index.generatedAt;
    await writeFile(new URL('index.json', DIR), JSON.stringify(index, null, 2) + '\n');
  }
  console.log(changed ? 'rates updated' : 'no new rates');
  return { changed, card };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  updateRates().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
