// Game: Secret number. The phone picks a secret number from 1 to 1000. Players
// pass the phone; each secretly types a number. The light fires if it's higher
// than the previous player's number, or lower than the secret number. Then
// every number is revealed.

(() => {
  const FX = window.PufferFX;
  const MAX = 1000;

  let api = null;
  let secret = 0;
  let entries = [];       // numbers entered this game, in order
  let over = false;

  function show(which) {
    for (const id of ['nmPass', 'nmEntry', 'nmOut']) $(id).hidden = id !== which;
  }

  function newGame() {
    secret = 1 + Math.floor(Math.random() * MAX);
    entries = [];
    over = false;
    passScreen();
  }

  function passScreen() {
    $('nmCount').textContent = entries.length === 0 ? 'No numbers yet. First player, go!'
      : entries.length === 1 ? '1 number in. Pass the phone.' : `${entries.length} numbers in. Pass the phone.`;
    show('nmPass');
  }

  function entryScreen() {
    FX.unlock();
    $('nmInput').value = '';
    $('nmError').textContent = '';
    show('nmEntry');
    $('nmInput').focus();
  }

  async function done() {
    const raw = $('nmInput').value.trim();
    const n = Number(raw);
    if (!/^\d+$/.test(raw) || n < 1 || n > MAX) {
      $('nmError').textContent = `Type a whole number from 1 to ${MAX}.`;
      return;
    }
    const prev = entries.length ? entries[entries.length - 1] : null;
    entries.push(n);
    $('nmInput').value = '';
    $('nmInput').blur();
    const reasons = [];
    if (prev !== null && n > prev) reasons.push(`${n} is higher than the previous number (${prev})`);
    if (n < secret) reasons.push(`${n} is lower than the secret number (${secret})`);
    if (!reasons.length) {
      FX.good();
      passScreen();
      return;
    }
    over = true;
    FX.bang();
    $('nmWhy').textContent = reasons.join(', and ') + '.';
    $('nmSecret').textContent = secret;
    $('nmList').innerHTML = '';
    entries.forEach((x, i) => {
      const li = document.createElement('li');
      li.textContent = x;
      if (i === entries.length - 1) li.className = 'bad';
      $('nmList').append(li);
    });
    $('nmLight').textContent = '';
    show('nmOut');
    const e = await api.fire();
    if (e.simulated) $('nmLight').textContent = '(No device: the screen flashed.)';
    else if (!e.ok) $('nmLight').textContent = `(The light didn't fire: ${e.reason}.)`;
  }

  $('nmEnter').addEventListener('click', () => { if (api && !over) entryScreen(); });
  $('nmDone').addEventListener('click', () => { if (api) done(); });
  $('nmInput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && api) done(); });
  $('nmCancel').addEventListener('click', passScreen);
  $('nmNew').addEventListener('click', newGame);
  $('nmNew2').addEventListener('click', newGame);

  registerGame({
    id: 'number',
    name: 'Number',
    start(a) {
      api = a;
      newGame();
    },
    stop() {
      api = null;
    },
  });
})();
