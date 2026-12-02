<script lang="ts">
  import Icon from './Icon.svelte';
  import { app } from '../state.svelte';

  let { value, label, id, compact = false }: { value: string; label: string; id?: string; compact?: boolean } = $props();
  let done = $state(false);
  let failed = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function copy() {
    done = false;
    failed = false;
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const t = document.createElement('textarea');
      try {
        t.value = value;
        document.body.append(t);
        t.select();
        if (!document.execCommand('copy')) throw new Error('copy command rejected');
      } catch {
        failed = true;
        announce(`Couldn't copy ${label}. Select the value and copy it manually.`);
        return;
      } finally {
        t.remove();
      }
    }
    done = true;
    if (id) app.copied = { ...app.copied, [id]: true };
    announce(`Copied ${value}`);
    clearTimeout(timer);
    timer = setTimeout(() => (done = false), 1600);
  }

  function announce(msg: string) {
    const live = document.getElementById('live-region');
    if (live) live.textContent = msg;
  }
</script>

<button class="btn sm copy" class:icon-only={compact} class:success-state={done} onclick={copy} aria-label={`Copy ${label}: ${value}`} title={`Copies ${value}`}>
  <Icon name={done ? 'check' : 'copy'} size={16} />
  {#if !compact}<span>{done ? 'Copied' : failed ? 'Retry' : 'Copy'}</span>{/if}
</button>
{#if failed}<span class="copy-failed" role="alert">Couldn't copy. Select the value and copy it manually.</span>{/if}

<style>
  .copy { min-width: 84px; }
  .copy.icon-only { min-width: 0; }
  .copy-failed { max-width: 220px; color: var(--danger-text); font-size: var(--fs-caption); }
</style>
