// Calls onChange whenever anything under static/levels changes (any tab, script or AI).
export function watchLibrary(onChange) {
  let seen = null, busy = false;
  async function tick() {
    if (busy || document.hidden) return;
    busy = true;
    try {
      const { rev } = await (await fetch('/api/revision', { cache: 'no-store' })).json();
      if (seen !== null && rev !== seen) await onChange();
      seen = rev;
    } catch (_) {} finally { busy = false; }
  }
  setInterval(tick, 2000);
  window.addEventListener('focus', tick);
  document.addEventListener('visibilitychange', tick);
  tick();
}
