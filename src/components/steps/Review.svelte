<script lang="ts">
  import Icon from '../ui/Icon.svelte';
  import { app } from '../state.svelte';
  import { BASE, date, money, num } from '../../lib/ui/format';
  import type { LotOverride } from '../../lib/tax/common';
  import { normalizeLotOverride, type LotToCheck } from '../../lib/tax/lotcheck';
  import { entityFor } from '../../lib/assets';
  import { quotedPer } from '../../lib/tax/fx';

  const r = $derived(app.report!);
  const errors = $derived(r.warnings.filter((w) => w.level === 'error' && !w.message.includes('enter it manually')));
  const warns = $derived(r.warnings.filter((w) => w.level === 'warn' && w.area !== 'Schedule FSI'));
  const infos = $derived(r.warnings.filter((w) => w.level === 'info'));
  const entities = $derived(
    [...new Map(r.fa.a3.map((row) => [row.lot.symbol, row])).values()].map((row) => ({
      symbol: row.lot.symbol,
      ibkr: row.entityName,
      ent: entityFor(row.lot.symbol, row.isin, row.entityName, app.entities),
    })),
  );
  const needsInput = $derived(app.needsInput);
  const multi = $derived(r.accounts.length > 1);

  function setLot(key: string, field: keyof LotOverride, value: string) {
    const next = { ...app.settings.lotOverrides[key], [field]: value.trim() || undefined };
    const all = { ...app.settings.lotOverrides };
    if (next.openDate || next.unitCost) all[key] = next;
    else delete all[key];
    app.settings.lotOverrides = all;
  }
  const blocking = $derived(app.mustFix);
  const validCost = (l: LotToCheck) => normalizeLotOverride(l.override).cost !== undefined;
  const invalidCost = (l: LotToCheck) => !!l.override?.unitCost?.trim() && !validCost(l);
  const corrected = (l: LotToCheck) => {
    const v = normalizeLotOverride(l.override);
    return v.date !== undefined || v.cost !== undefined;
  };

  const CHOICES = [
    {
      key: 'lotMatching' as const,
      title: 'Which lot a sale comes from',
      options: [
        { v: 'fifo', l: 'First in, first out', d: 'The oldest shares are treated as sold first — the order CBDT circulars and tribunals apply to identical shares. Recomputed when IBKR matched differently.' },
        { v: 'ibkr', l: 'As IBKR matched them', d: 'Uses the lot IBKR chose (for example “specific lot” or “highest cost”). Defensible only if you identified the lot at the time of sale.' },
      ],
    },
    {
      key: 'cgFxMethod' as const,
      title: 'Capital gains: how to convert to rupees',
      options: [
        { v: 'gain', l: 'Convert the dollar gain once (statutory reading)', d: 'Gain worked out in dollars, converted at the SBI rate for the month before the sale. Rule 115/206 names one date — the month before the transfer — for the whole gain.' },
        { v: 'split', l: 'Convert sale value and cost separately', d: 'Sale at the SBI rate for the month before the sale; cost at the rate for the month before purchase. A common practitioner reading; captures the rupee’s fall as part of the gain.' },
      ],
    },
    {
      key: 'faIncomeRate' as const,
      title: 'Schedule FA: rate for dividends and sale proceeds',
      options: [
        { v: 'cyEnd', l: 'Rate on 31 December', d: 'CBDT filing instructions convert Schedule FA income at the 31 December rate.' },
        { v: 'txn', l: 'Rate on each transaction date', d: 'Each credit converted on the day it happened.' },
      ],
    },
    {
      key: 'interestRate' as const,
      title: 'Broker interest: conversion date',
      options: [
        { v: 'fyEnd', l: 'Rate on 31 March', d: 'The conversion rule for “other income”: the last day of the financial year.' },
        { v: 'monthly', l: 'Month-end before each credit', d: 'Treated like dividends. Many filers use this.' },
      ],
    },
    {
      key: 'faA2Basis' as const,
      title: 'Schedule FA A2: what the account balance includes',
      options: [
        { v: 'cash', l: 'Cash only', d: 'The account’s uninvested cash, rebuilt day by day. The shares are reported separately in Table A3, so the same value is not counted twice.' },
        { v: 'total', l: 'Cash and holdings (total account value)', d: 'The whole account: cash plus the market value of every holding, day by day. Many CAs report this as the custodial account’s peak and closing balance; it aligns with the AIS account balance when that includes holdings.' },
      ],
    },
  ];
</script>

<header class="page-head">
  <h1>Review before you file</h1>
  <p class="muted">Fix anything blocking, fill in what IBKR can't provide, and confirm the method choices.</p>
</header>

<div class="summary">
  <div class="sum {blocking ? 'danger' : 'success'}"><Icon name={blocking ? 'error' : 'check-circle'} /><b class="num">{blocking}</b><span>must fix</span></div>
  <div class="sum {needsInput ? 'warn' : 'success'}"><Icon name={needsInput ? 'building' : 'check-circle'} /><b class="num">{needsInput}</b><span>need your input</span></div>
  <div class="sum neutral"><Icon name="warn" /><b class="num">{warns.length}</b><span>to check</span></div>
  <div class="sum neutral"><Icon name="info" /><b class="num">{infos.length}</b><span>notes</span></div>
</div>

{#if r.settings.residency !== 'ROR'}
  <div class="callout info">
    <Icon name="info" />
    <div>
      <b>Foreign income and Schedule FA do not apply to you.</b>
      <p>As {r.settings.residency === 'RNOR' ? 'RNOR' : 'a non-resident'}, income from these foreign shares is not taxable in India and Schedule FA is not required. The figures below are for reference; you do not need a foreign TIN or company addresses for this return.</p>
    </div>
  </div>
{/if}

{#if !blocking && !needsInput}
  <div class="callout success"><Icon name="check-circle" /><div><b>Ready to file.</b><p>Nothing blocking. Skim the checks below, then go to “File your return”.</p></div></div>
{/if}

{#if blocking}
  <section class="group">
    <h2 class="g-title danger"><Icon name="error" />Must fix</h2>
    <ul class="issues">
      {#each errors as w}
        <li class="issue danger"><div><span class="area">{w.area}</span><p>{w.message}</p></div></li>
      {/each}
      {#if r.missingRates.length}
        <li class="issue danger">
          <div>
            <span class="area">Exchange rates</span>
            <p>SBI rates are archived from January 2020. Enter the SBI TT buying rate for these dates from SBI's rate card (your bank or CA can provide it).</p>
            <div class="rate-grid">
              {#each r.missingRates as m}
                <label class="field">
                  <span>{m.currency} on {date(m.date)}</span>
                  <input
                    type="number"
                    inputmode="decimal"
                    step="0.01"
                    min="0"
                    placeholder={quotedPer(m.currency) === 100 ? `INR per 100 ${m.currency}` : `INR per ${m.currency}`}
                    value={app.rateOverrides[`${m.currency}|${m.date}`] ?? ''}
                    onchange={(e) => (app.rateOverrides = { ...app.rateOverrides, [`${m.currency}|${m.date}`]: e.currentTarget.value })}
                  />
                  {#if quotedPer(m.currency) === 100}<small>Per 100 {m.currency}, as SBI quotes it</small>{/if}
                </label>
              {/each}
            </div>
          </div>
        </li>
      {/if}
    </ul>
  </section>
{/if}

{#if needsInput}
  <section class="group">
    <h2 class="g-title warn"><Icon name="building" />Needs your input</h2>
    <ul class="issues">
      {#if app.needsTin}
        <li class="issue warn">
          <div>
            <span class="area">Schedules FSI and TR</span>
            <p>You have foreign income this year, so Schedules FSI and TR need a Taxpayer Identification Number for the foreign country. IBKR doesn't report one and Indian residents usually have no US TIN (your W-8BEN uses your PAN) — use your passport number.</p>
            <label class="field narrow"><span>Foreign TIN or passport number</span><input bind:value={app.settings.tin} autocomplete="off" /></label>
          </div>
        </li>
      {/if}
      {#if app.missingAddresses.length}
        <li class="issue warn">
          <div>
            <span class="area">Schedule FA · A3</span>
            <p>No address yet for {app.missingAddresses.join(', ')} — they aren't in the address book. Fill them in under <button class="link-btn" onclick={() => document.getElementById('companies')?.scrollIntoView({ behavior: 'smooth' })}>Companies and funds</button> below.</p>
          </div>
        </li>
      {/if}
    </ul>
  </section>
{/if}

{#if r.lotsToCheck.length}
  <section class="group" id="lots">
    <h2 class="g-title" class:warn={r.lotsToCheck.some((l) => l.reason === 'zero-cost' && !validCost(l))}><Icon name="receipt" />Lots to check</h2>
    <p class="muted g-sub">
      IBKR may not know the real purchase date or cost of shares transferred in from another broker or vested as RSUs. Enter the original
      date and the cost per share (for RSUs, the market value taxed as salary on vesting, from Form 16 — in today's shares, after any split).
      Leave a field empty to keep IBKR's value. Saved in this browser.
    </p>
    <div class="table-wrap lots">
      <table class="data">
        <thead><tr><th>Lot</th><th class="r">Shares</th><th>IBKR says</th><th>Purchase date</th><th>Cost per share</th></tr></thead>
        <tbody>
          {#each r.lotsToCheck as l (l.key)}
            <tr>
              <td>
                <span class="sym">{l.symbol}</span>
                <span class="badge {l.reason === 'zero-cost' && !validCost(l) ? 'danger' : corrected(l) ? 'success' : 'warn'}">
                  {invalidCost(l) ? 'Invalid cost' : corrected(l) ? 'Corrected' : l.reason === 'zero-cost' ? 'No cost' : 'Transferred in'}
                </span>
                {#if multi}<span class="sub">{l.accountId}</span>{/if}
              </td>
              <td class="r">{num(l.quantity)}</td>
              <td><span class="sub">bought {date(l.openDate)}</span><span class="sub">{money(l.unitCost, l.currency)} per share</span></td>
              <td class="in"><input type="date" aria-label={`${l.symbol} original purchase date`} value={l.override?.openDate ?? ''} max={l.openDate} onchange={(e) => setLot(l.key, 'openDate', e.currentTarget.value)} /></td>
              <td class="in">
                <input type="text" inputmode="decimal" aria-label={`${l.symbol} cost per share in ${l.currency}`} aria-invalid={invalidCost(l)} placeholder={l.currency} value={l.override?.unitCost ?? ''} onchange={(e) => setLot(l.key, 'unitCost', e.currentTarget.value.replace(/,/g, ''))} />
                {#if invalidCost(l)}<span class="sub">Enter a valid, non-negative number.</span>{/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </section>
{/if}

{#if r.settings.residency === 'ROR'}
<section class="group" id="companies">
  <h2 class="g-title" class:warn={app.missingAddresses.length}><Icon name="building" />Companies and funds</h2>
  <p class="muted g-sub">
    Schedule FA needs each holding's legal name, registered address and ZIP. Known assets are filled from the
    <a href={`${BASE}assets/`}>address book</a> of public issuer records; type in any field to override it. Saved in this browser.
  </p>
  <div class="addr card">
    <div class="addr-row head" aria-hidden="true"><span>Symbol</span><span>Legal name</span><span>Registered address</span><span>ZIP</span></div>
    {#each entities as e}
      <div class="addr-row">
        <div class="addr-name">
          <b>{e.symbol}</b>
          <span class="badge {e.ent.source === 'missing' ? 'danger' : e.ent.source === 'address book' ? 'success' : 'accent'}">
            {e.ent.source === 'missing' ? 'Missing' : e.ent.source === 'address book' ? 'Address book' : 'Your entry'}
          </span>
        </div>
        <input aria-label={`${e.symbol} legal name`} placeholder={e.ent.record?.name ?? e.ibkr} value={app.entities[e.symbol]?.name ?? ''} onchange={(ev) => app.setEntity(e.symbol, 'name', ev.currentTarget.value)} />
        <input aria-label={`${e.symbol} address`} placeholder={e.ent.record?.address ?? 'Registered address'} value={app.entities[e.symbol]?.address ?? ''} onchange={(ev) => app.setEntity(e.symbol, 'address', ev.currentTarget.value)} />
        <input aria-label={`${e.symbol} ZIP code`} class="zip" placeholder={e.ent.record?.zip ?? 'ZIP'} value={app.entities[e.symbol]?.zip ?? ''} onchange={(ev) => app.setEntity(e.symbol, 'zip', ev.currentTarget.value)} />
      </div>
    {/each}
  </div>
</section>
{/if}

<section class="group">
  <h2 class="g-title"><Icon name="exchange" />Method choices</h2>
  <p class="muted g-sub">The law leaves room on these points. Pick one, note it for your CA, and use it consistently every year.</p>
  <div class="choices">
    {#each CHOICES as c}
      <fieldset class="choice card">
        <legend>{c.title}</legend>
        {#each c.options as o}
          <label class="opt" class:on={app.settings[c.key] === o.v}>
            <input type="radio" name={c.key} value={o.v} bind:group={app.settings[c.key]} />
            <span><b>{o.l}</b><small>{o.d}</small></span>
          </label>
        {/each}
      </fieldset>
    {/each}
  </div>
</section>

{#if warns.length}
  <section class="group">
    <h2 class="g-title warn"><Icon name="warn" />Should check</h2>
    <ul class="issues">
      {#each warns as w}<li class="issue warn"><div><span class="area">{w.area}</span><p>{w.message}</p></div></li>{/each}
    </ul>
  </section>
{/if}

{#if infos.length}
  <details class="group info-group">
    <summary class="g-title info"><Icon name="info" />For your information ({infos.length})</summary>
    <ul class="issues">
      {#each infos as w}<li class="issue info"><div><span class="area">{w.area}</span><p>{w.message}</p></div></li>{/each}
    </ul>
  </details>
{/if}

<style>
  .page-head { margin-bottom: 20px; }
  .page-head p { margin-top: 6px; }
  .summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 20px; }
  .sum { display: flex; align-items: center; gap: 10px; padding: 12px 14px; border-radius: var(--r-lg); border: 1px solid var(--border); background: var(--surface); font-size: 13px; color: var(--text-2); }
  .sum b { font-size: 20px; color: var(--text); }
  .sum.danger :global(.icon) { color: var(--danger); }
  .sum.warn :global(.icon) { color: var(--warn); }
  .sum.success :global(.icon) { color: var(--success); }
  .sum.neutral :global(.icon) { color: var(--text-3); }
  .group { margin-top: 28px; }
  .g-title { display: flex; align-items: center; gap: 8px; font-size: var(--fs-h3); margin-bottom: 12px; }
  .g-title.danger :global(.icon) { color: var(--danger); }
  .g-title.warn :global(.icon) { color: var(--warn); }
  .g-sub a { color: var(--accent); }
  .g-title.info :global(.icon) { color: var(--info); }
  .g-sub { margin: -6px 0 12px; font-size: var(--fs-ui); }
  .info-group summary { cursor: pointer; list-style: none; }
  .issues { list-style: none; padding: 0; margin: 0; display: grid; gap: 8px; }
  .issue { display: flex; padding: 14px 16px; border: 1px solid var(--border); border-left: 3px solid var(--info); border-radius: var(--r-md); background: var(--surface); }
  .issue.danger { border-left-color: var(--danger); }
  .issue.warn { border-left-color: var(--warn); }
  .issue > div { display: grid; gap: 6px; flex: 1; min-width: 0; }
  .area { font-size: var(--fs-caption); font-weight: 600; color: var(--text-3); text-transform: uppercase; letter-spacing: 0.04em; }
  .issue p { font-size: var(--fs-ui); color: var(--text); }
  .issue p a { color: var(--accent); }
  .rate-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 10px; margin-top: 6px; }
  .narrow { max-width: 360px; margin-top: 6px; }
  .lots { max-height: none; }
  .lots td.in { width: 170px; }
  .lots td.in input { height: 34px; }
  .lots .badge { margin-left: 6px; }
  .addr { display: grid; gap: 8px; }
  .addr-row { display: grid; grid-template-columns: 150px 1fr 1.4fr 100px; gap: 8px; align-items: center; }
  .addr-row.head { font-size: var(--fs-caption); color: var(--text-3); font-weight: 600; }
  .addr-name { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 13px; min-width: 0; }
  .addr-name .faint { font-size: var(--fs-caption); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .choices { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 12px; }
  .choice { margin: 0; display: grid; gap: 8px; padding: 16px; }
  .choice legend { float: left; width: 100%; font-weight: 600; font-size: var(--fs-ui); margin-bottom: 4px; }
  .opt { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--r-md); cursor: pointer; }
  .opt.on { border-color: var(--accent); background: var(--accent-soft); }
  .opt input { width: 16px; height: 16px; margin: 2px 0 0; accent-color: var(--accent); flex: none; }
  .opt span { display: grid; gap: 2px; font-size: 13px; }
  .opt small { color: var(--text-2); font-size: var(--fs-caption); line-height: 1.45; }
  @media (max-width: 640px) {
    .addr-row { grid-template-columns: 1fr 96px; }
    .addr-row.head { display: none; }
    .addr-name, .addr-row input:not(.zip) { grid-column: 1 / -1; }
  }
</style>
