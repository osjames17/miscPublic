// Game: Random timer. A clock counts up; at a secret moment somewhere in the
// chosen range the light fires. For musical chairs, pass the parcel, etc.

(() => {
  const FX = window.PufferFX;
  const SETTINGS_KEY = 'puffer.game.timer';

  let api = null;
  let phase = 'setup';     // setup | running | paused | done
  let secretMs = 0;
  let startedAt = 0;       // Date.now() when the clock would have started, minus pauses
  let pausedAt = 0;
  let ticker = null;

  const fmt = (ms) => {
    const s = Math.floor(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  // Slider positions -> seconds: finer steps at the short end.
  const STEPS = [5, 10, 15, 20, 30, 45, 60, 90, 120, 150, 180, 240, 300, 420, 600, 900, 1200];
  const secs = (id) => STEPS[Number($(id).value)];

  function loadSettings() {
    try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch { return {}; }
  }
  function showRange() {
    let lo = Number($('tmMin').value), hi = Number($('tmMax').value);
    if (hi <= lo) {   // keep max above min
      if (document.activeElement === $('tmMin')) { hi = Math.min(lo + 1, STEPS.length - 1); $('tmMax').value = hi; }
      else { lo = Math.max(hi - 1, 0); $('tmMin').value = lo; }
    }
    $('tmMinVal').textContent = fmt(secs('tmMin') * 1000);
    $('tmMaxVal').textContent = fmt(secs('tmMax') * 1000);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ min: Number($('tmMin').value), max: Number($('tmMax').value) }));
  }

  function show(which) {
    $('tmSetup').hidden = which !== 'setup';
    $('tmRun').hidden = which === 'setup';
  }

  function elapsed() {
    return (phase === 'paused' ? pausedAt : Date.now()) - startedAt;
  }

  function start() {
    FX.unlock();
    const lo = secs('tmMin') * 1000, hi = secs('tmMax') * 1000;
    secretMs = lo + Math.random() * (hi - lo);
    startedAt = Date.now();
    phase = 'running';
    $('tmClock').classList.remove('done');
    $('tmResult').textContent = '';
    $('tmPause').hidden = false;
    $('tmPause').textContent = 'Pause';
    $('tmAgain').hidden = true;
    $('tmHint').textContent = `Lights somewhere between ${fmt(lo)} and ${fmt(hi)}.`;
    show('run');
    FX.awake(true);
    render();
  }

  function render() {
    $('tmClock').textContent = fmt(phase === 'done' ? secretMs : elapsed());
  }

  async function onTick() {
    if (phase !== 'running') return;
    if (elapsed() < secretMs) { render(); return; }
    phase = 'done';
    render();
    $('tmClock').classList.add('done');
    $('tmPause').hidden = true;
    $('tmAgain').hidden = false;
    FX.bang();
    const e = await api.fire();
    $('tmResult').textContent = e.simulated ? 'Lights! (No device: the screen flashed.)'
      : e.ok ? 'Lights!' : `Time! (The light didn't fire: ${e.reason}.)`;
  }

  function pause() {
    if (phase === 'running') { phase = 'paused'; pausedAt = Date.now(); $('tmPause').textContent = 'Resume'; }
    else if (phase === 'paused') { startedAt += Date.now() - pausedAt; phase = 'running'; $('tmPause').textContent = 'Pause'; }
  }

  function stopGame() {
    phase = 'setup';
    FX.awake(false);
    show('setup');
  }

  $('tmMin').max = $('tmMax').max = STEPS.length - 1;
  const saved = loadSettings();
  $('tmMin').value = saved.min ?? STEPS.indexOf(30);
  $('tmMax').value = saved.max ?? STEPS.indexOf(180);
  showRange();
  $('tmMin').addEventListener('input', showRange);
  $('tmMax').addEventListener('input', showRange);
  $('tmStart').addEventListener('click', () => { if (api) start(); });
  $('tmAgain').addEventListener('click', () => { if (api) start(); });
  $('tmPause').addEventListener('click', pause);
  $('tmStop').addEventListener('click', stopGame);

  registerGame({
    id: 'timer',
    name: 'Timer',
    start(a) {
      api = a;
      ticker = setInterval(onTick, 200);
    },
    stop() {
      stopGame();
      clearInterval(ticker);
      ticker = null;
      api = null;
    },
  });
})();
