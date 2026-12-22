// Trigger type: a big button on the page.

(() => {
  let api = null;

  $('pulse').addEventListener('click', async () => {
    if (!api) return;
    $('pulse').disabled = true;
    $('pulseNote').textContent = 'Sent…';
    const e = await api.fire();
    $('pulseNote').textContent = e.ok ? 'Light pulsed.' : 'Refused: ' + e.reason;
    $('pulse').disabled = false;
  });

  registerTrigger({
    id: 'button',
    name: 'Button',
    start(a) { api = a; $('pulseNote').textContent = ''; },
    stop() { api = null; },
  });
})();
