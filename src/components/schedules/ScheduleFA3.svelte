<script lang="ts">
  import Icon from '../ui/Icon.svelte';
  import ScheduleHead from '../ui/ScheduleHead.svelte';
  import FieldGroup from '../ui/FieldGroup.svelte';
  import PortalField from '../ui/PortalField.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import { app } from '../state.svelte';
  import { date, inr, money, num, portalDate, raw } from '../../lib/ui/format';
  import Decimal from 'decimal.js';
  import { entityFor } from '../../lib/assets';

  const r = $derived(app.report!);
  const rows = $derived(r.fa.a3);
  const year = $derived(r.year.cyStart.slice(0, 4));
  const closeLabel = $derived(date(r.fa.closeDate));
  let at = $state(0);
  const row = $derived(rows[Math.min(at, rows.length - 1)]);
  const KEYS = ['name', 'addr', 'zip', 'acq', 'init', 'peak', 'close', 'gross', 'proc'];
  const ids = $derived(rows.flatMap((_, i) => KEYS.map((k) => `fa3:${i}:${k}`)));
  const doneRow = (i: number) => KEYS.every((k) => app.copied[`fa3:${i}:${k}`]);
  const sum = (f: (x: (typeof rows)[number]) => Decimal | undefined) => rows.reduce((s, x) => s.add(f(x) ?? 0), new Decimal(0));
  const closingValue = (x: (typeof rows)[number]) => (x.qtyEnd.isZero() ? new Decimal(0) : x.closing?.inr);
  const ent = $derived(row ? entityFor(row.lot.symbol, row.isin, row.entityName, app.entities) : undefined);
  const fromBook = $derived(ent?.source === 'address book');
</script>

<ScheduleHead scope="fa" title="Schedule FA · Table A3 — Foreign equity holdings" path="ITR-2 › Schedule FA › A3 › Add" period={`Calendar year ${year}`} {ids}>
  <div class="callout warn">
    <Icon name="calendar" />
    <div>
      <b>One row per purchase lot held at any time in {year} — including lots sold during the year.</b>
      <p>Sold lots show a closing balance of 0 and their sale proceeds in column 12. Peak value is the highest rupee value of that lot on any day of the year.</p>
    </div>
  </div>
  {#if r.periods.fa.inProgress}
    <div class="callout accent">
      <Icon name="clock" />
      <div>
        <b>Provisional — {year} isn't over yet.</b>
        <p>Peak and closing values are as of {closeLabel}. After 31 December, export the full year and upload it again for the figures to file.</p>
      </div>
    </div>
  {/if}
</ScheduleHead>

{#if !rows.length}
  <EmptyState title="No holdings in this calendar year" text="No shares were held at any time during the year." />
{:else}
  <div class="entry-nav">
    <button class="btn sm" disabled={at === 0} onclick={() => (at -= 1)}><Icon name="arrow-left" size={16} />Previous</button>
    <label class="jump">
      <span class="sr-only">Go to row</span>
      <select bind:value={at}>
        {#each rows as x, i}<option value={i}>Row {i + 1} of {rows.length} · {x.lot.symbol} · {date(x.acquired)}{doneRow(i) ? ' ✓' : ''}</option>{/each}
      </select>
    </label>
    <button class="btn sm" disabled={at >= rows.length - 1} onclick={() => (at += 1)}>Next<Icon name="arrow-right" size={16} /></button>
  </div>

  {#key at}
    <FieldGroup title={`Row ${at + 1} · ${row.lot.symbol} · ${ent!.name}`} sub={`${num(row.qtyStart)} shares at start → ${num(row.qtyEnd)} at ${closeLabel} · peak ${row.peakQuality === 'daily' ? 'from daily prices' : 'approximate'}`}>
      <PortalField id={`fa3:${at}:country`} label="2 · Country Name and Code" display={`${row.country.itrCode || '?'} — ${row.country.name}`} text />
      <PortalField id={`fa3:${at}:name`} label="3 · Name of entity" display={ent!.name} copy={ent!.name} hint={ent!.name === row.entityName ? 'IBKR’s short name — set the legal name in Review' : fromBook ? 'From the address book' : undefined} tone={ent!.name === row.entityName ? 'warn' : undefined} text />
      <PortalField id={`fa3:${at}:addr`} label="4 · Address of entity" display={ent!.address || 'Missing — add in Review'} copy={ent!.address || undefined} tone={ent!.address ? undefined : 'warn'} hint={fromBook ? `From the address book · ${ent!.record?.issuer}` : undefined} text />
      <PortalField id={`fa3:${at}:zip`} label="5 · ZIP Code" display={ent!.zip || '—'} copy={ent!.zip || undefined} tone={ent!.zip ? undefined : 'warn'} />
      <PortalField id={`fa3:${at}:nature`} label="6 · Nature of entity" display={row.natureOfEntity} copy={row.natureOfEntity} text />
      <PortalField id={`fa3:${at}:acq`} label="7 · Date of acquiring the interest" display={date(row.acquired)} copy={portalDate(row.acquired)} />
      <PortalField id={`fa3:${at}:init`} label="8 · Initial value of the investment" display={inr(row.initial?.inr)} copy={raw(row.initial?.inr)} hint={row.initial ? `${money(row.initial.foreign, row.lot.currency)} × SBI ${row.initial.rate} (${date(row.initial.rateDate)})` : 'Rate missing'} tone={row.initial ? undefined : 'warn'} />
      <PortalField id={`fa3:${at}:peak`} label="9 · Peak value of investment during the Period" display={inr(row.peak?.inr)} copy={raw(row.peak?.inr)} hint={row.peak ? `${num(row.peak.qty)} × ${money(row.peak.price, row.lot.currency)} × SBI ${row.peak.rate} on ${date(row.peak.date)}` : 'Missing — fix the price or rate issue in Review'} tone={row.peak ? undefined : 'warn'} />
      <PortalField id={`fa3:${at}:close`} label="10 · Closing balance" display={inr(closingValue(row))} copy={raw(closingValue(row))} hint={row.closing ? `${num(row.qtyEnd)} × ${money(row.closingPrice, row.lot.currency)} × SBI ${row.closing.rate} on ${closeLabel}` : row.qtyEnd.isZero() ? 'Fully sold during the year' : 'Missing — fix the closing price or rate issue in Review'} tone={row.qtyEnd.gt(0) && !row.closing ? 'warn' : undefined} />
      <PortalField id={`fa3:${at}:gross`} label="11 · Total gross amount paid/credited with respect to the holding during the period" display={inr(row.dividends.inr)} copy={raw(row.dividends.inr)} hint="Dividends earned by this lot, gross" />
      <PortalField id={`fa3:${at}:proc`} label="12 · Total gross proceeds from sale or redemption of investment during the period" display={inr(row.proceeds.inr)} copy={raw(row.proceeds.inr)} />
    </FieldGroup>
  {/key}

  <div class="table-caption"><div><h3>All rows</h3><p>Click a row to open it above. ✓ marks rows whose values you've copied.</p></div></div>
  <div class="table-wrap">
    <table class="data">
      <thead><tr><th>#</th><th>Symbol</th><th>Acquired</th><th class="r">Initial (₹)</th><th class="r">Peak (₹)</th><th class="r">Closing (₹)</th><th class="r">Credited (₹)</th><th class="r">Proceeds (₹)</th></tr></thead>
      <tbody>
        {#each rows as x, i}
          <tr class="click" class:current={i === at} tabindex="0" role="button" aria-label={`Open row ${i + 1}: ${x.lot.symbol}`} onclick={() => (at = i)} onkeydown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); at = i; }
          }}>
            <td class="num">{i + 1}{#if doneRow(i)}<span class="ok"> ✓</span>{/if}</td>
            <td><span class="sym">{x.lot.symbol}</span><span class="sub">{entityFor(x.lot.symbol, x.isin, x.entityName, app.entities).name}</span></td>
            <td>{date(x.acquired)}</td>
            <td class="r">{inr(x.initial?.inr)}</td>
            <td class="r">{inr(x.peak?.inr)}</td>
            <td class="r">{inr(closingValue(x))}</td>
            <td class="r">{inr(x.dividends.inr)}</td>
            <td class="r">{inr(x.proceeds.inr)}</td>
          </tr>
        {/each}
      </tbody>
      <tfoot>
        <tr>
          <td colspan="3">Total</td>
          <td class="r">{inr(sum((x) => x.initial?.inr))}</td>
          <td class="r">{inr(sum((x) => x.peak?.inr))}</td>
          <td class="r">{inr(sum((x) => x.closing?.inr))}</td>
          <td class="r">{inr(sum((x) => x.dividends.inr))}</td>
          <td class="r">{inr(sum((x) => x.proceeds.inr))}</td>
        </tr>
      </tfoot>
    </table>
  </div>
{/if}

<style>
  .entry-nav { display: flex; gap: 8px; align-items: center; margin-bottom: 12px; }
  .jump { flex: 1; max-width: 420px; }
  .jump select { height: 32px; font-size: 13px; }
  tr.click { cursor: pointer; }
  tr.current td { background: var(--accent-soft) !important; }
  .ok { color: var(--success); }
</style>
