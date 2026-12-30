// Game: Roulette. Two players, each starting with 2 points.
//
// Load: the loader spends points on bullets (1 point = 1 bullet, at most 5 in
// the 6-slot chamber), the chamber is spun (nobody sees where they are) and
// the phone/puffer goes to the other player.
// Fire: the firer tilts the puffer past the fire angle to pull the trigger
// (or taps Fire when there's no device). Each empty click earns 1 point for
// this turn. They must fire at least once, then can stop and keep the turn's
// points; at most 6 pulls a turn (once round the chamber). A bullet fires the
// light and they lose this turn's points. Either way the chamber is emptied
// and the firer then loads for the other player. Points are hidden; "Show points" shows them for a moment.

(() => {
  const FX = window.PufferFX;
  const SETTINGS_KEY = 'puffer.game.roulette';
  const SLOTS = 6, MAX_BULLETS = 5, START_POINTS = 2;
  const REARM_BELOW = 0.5;   // tilt must drop under half the fire angle before the next shot
  const SHOT_PAUSE_MS = 1200;
  const SHOW_POINTS_MS = 3000;

  let api = null;
  let players = [];
  let loader = 0;            // index of the player loading; the other one fires
  let chamber = [];          // SLOTS booleans: true = bullet
  let pos = 0;               // next slot to fire
  let toLoad = 0;
  let turnPoints = 0;
  let shots = 0;
  let armed = false;
  let busyUntil = 0;
  let phase = 'setup';       // setup | load | fire | bang
  let poller = null;
  let pointsTimer = null;

  const firer = () => 1 - loader;
  const maxLoad = () => Math.min(players[loader].points, MAX_BULLETS - bullets());
  const rand = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n;   // 0..n-1, fair for small n
  const bullets = () => chamber.filter(Boolean).length;
  const angle = () => Number($('rlAngle').value);

  function loadSettings() {
    try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch { return {}; }
  }
  function saveSettings() {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      p1: $('rlP1').value, p2: $('rlP2').value, angle: angle(),
    }));
  }
  function showAngle() { $('rlAngleVal').textContent = angle() + '°'; saveSettings(); }

  function show(which) {
    for (const id of ['rlSetup', 'rlLoad', 'rlFire', 'rlBang']) $(id).hidden = id !== which;
    $('rlEndRow').hidden = $('rlPointsRow').hidden = which === 'rlSetup';
    hidePoints();
  }

  // Points stay hidden; a tap shows them for a few seconds (tap again to hide).
  function togglePoints() {
    if (!$('rlScores').hidden) return hidePoints();
    scores();
    $('rlScores').hidden = false;
    $('rlPoints').textContent = 'Hide points';
    pointsTimer = setTimeout(hidePoints, SHOW_POINTS_MS);
  }
  function hidePoints() {
    clearTimeout(pointsTimer);
    $('rlScores').hidden = true;
    $('rlPoints').textContent = 'Show points';
  }

  function scores() {
    $('rlScores').innerHTML = '';
    players.forEach((p) => {
      const li = document.createElement('li');
      li.textContent = `${p.name}: ${p.points}`;
      $('rlScores').append(li);
    });
  }

  // ---------- game ----------

  function startGame() {
    FX.unlock();
    saveSettings();
    players = [
      { name: $('rlP1').value.trim() || 'Player 1', points: START_POINTS },
      { name: $('rlP2').value.trim() || 'Player 2', points: START_POINTS },
    ];
    chamber = Array(SLOTS).fill(false);
    pos = 0;
    loader = 0;
    FX.awake(true);
    if (api.tilt) {   // where the puffer is now becomes level; don't hold the game up for the reply
      api.level().then((e) => api && api.log(e.ok ? 'level set for roulette' : `couldn't set level: ${e.reason}`));
    }
    loadScreen();
  }

  function loadScreen() {
    phase = 'load';
    toLoad = 0;
    const p = players[loader];
    const room = MAX_BULLETS - bullets();
    $('rlLoadWho').textContent = `${p.name}: load the chamber`;
    $('rlLoadInfo').textContent = room === 0
      ? 'The chamber is full (5 bullets).'
      : `You have ${p.points} point${p.points === 1 ? '' : 's'}. Room for ${room} more bullet${room === 1 ? '' : 's'}.`;
    $('rlSpin').textContent = `Spin and pass to ${players[firer()].name}`;
    showLoad();
    scores();
    show('rlLoad');
  }

  function showLoad() {
    const max = maxLoad();
    $('rlToLoad').textContent = toLoad;
    $('rlLess').disabled = toLoad <= 0;
    $('rlMore').disabled = toLoad >= max;
  }

  function spin() {
    players[loader].points -= toLoad;
    const total = bullets() + toLoad;
    chamber = Array(SLOTS).fill(false);
    // Random slots for the bullets: shuffle the slot numbers (Fisher-Yates), take the first few.
    const slots = [...Array(SLOTS).keys()];
    for (let i = SLOTS - 1; i > 0; i--) { const j = rand(i + 1); [slots[i], slots[j]] = [slots[j], slots[i]]; }
    slots.slice(0, total).forEach((i) => { chamber[i] = true; });
    pos = rand(SLOTS);
    api.log(`${players[loader].name} loaded ${toLoad}`);
    fireScreen();
  }

  function fireScreen() {
    phase = 'fire';
    turnPoints = 0;
    shots = 0;
    armed = false;
    busyUntil = 0;
    $('rlFireWho').textContent = `${players[firer()].name}: your turn to fire`;
    $('rlShot').textContent = '';
    $('rlShot').className = 'rl-shot';
    updateFire();
    scores();
    show('rlFire');
  }

  function updateFire() {
    $('rlTurn').textContent = `This turn: +${turnPoints}`;
    $('rlStop').hidden = shots === 0;
    $('rlStop').textContent = `Stop and keep +${turnPoints}`;
    $('rlFireBtn').disabled = shots >= SLOTS;
  }

  async function shoot() {
    if (phase !== 'fire' || shots >= SLOTS || Date.now() < busyUntil) return;
    busyUntil = Date.now() + SHOT_PAUSE_MS;
    shots++;
    const hit = chamber[pos];
    chamber[pos] = false;               // a fired bullet is spent
    pos = (pos + 1) % SLOTS;
    if (!hit) {
      turnPoints++;
      FX.click();
      $('rlShot').textContent = 'Click. +1';
      $('rlShot').className = 'rl-shot safe';
      updateFire();
      return;
    }
    phase = 'bang';
    emptyChamber();
    const p = players[firer()];
    FX.bang();
    $('rlBangWhy').textContent = turnPoints
      ? `${p.name} loses the ${turnPoints} point${turnPoints === 1 ? '' : 's'} from this turn.`
      : `${p.name} had no points this turn to lose.`;
    $('rlNext').textContent = `${p.name} loads next`;
    $('rlLight').textContent = '';
    scores();
    show('rlBang');
    const e = await api.fire();
    if (e.simulated) $('rlLight').textContent = '(No device: the screen flashed.)';
    else if (!e.ok) $('rlLight').textContent = `(The light didn't fire: ${e.reason}.)`;
  }

  // A turn ends when the firer is shot or stops: the chamber is emptied.
  function emptyChamber() { chamber = Array(SLOTS).fill(false); }

  function stopTurn() {
    if (phase !== 'fire' || shots === 0) return;
    emptyChamber();
    players[firer()].points += turnPoints;
    api.log(`${players[firer()].name} kept +${turnPoints}`);
    loader = firer();
    loadScreen();
  }

  function afterBang() {
    loader = firer();
    loadScreen();
  }

  // Tilting the puffer past the angle pulls the trigger; it must come back
  // down before the next shot. With no tilt readings, the Fire button shows.
  function poll() {
    if (phase !== 'fire') return;
    const t = api && api.tilt;
    $('rlFireBtn').hidden = Boolean(t);
    if (shots >= SLOTS) { $('rlHow').textContent = 'All 6 pulled: tap Stop.'; return; }
    $('rlHow').textContent = t
      ? `Tilt the puffer past ${angle()}° to fire. (Now ${Math.round(t.tilt)}°)`
      : 'No tilt readings from the puffer: tap Fire.';
    if (!t) return;
    if (t.tilt < angle() * REARM_BELOW) armed = true;
    else if (armed && t.tilt >= angle() && Date.now() >= busyUntil) {
      armed = false;
      shoot();
    }
  }

  function endGame() {
    phase = 'setup';
    FX.awake(false);
    show('rlSetup');
  }

  // ---------- wiring ----------

  const saved = loadSettings();
  $('rlP1').value = saved.p1 || '';
  $('rlP2').value = saved.p2 || '';
  $('rlAngle').value = saved.angle || 45;
  showAngle();
  $('rlAngle').addEventListener('input', showAngle);
  $('rlStart').addEventListener('click', () => { if (api) startGame(); });
  $('rlLess').addEventListener('click', () => { toLoad = Math.max(0, toLoad - 1); showLoad(); });
  $('rlMore').addEventListener('click', () => { toLoad = Math.min(maxLoad(), toLoad + 1); showLoad(); });
  $('rlSpin').addEventListener('click', () => { if (api && phase === 'load') spin(); });
  $('rlFireBtn').addEventListener('click', shoot);
  $('rlStop').addEventListener('click', stopTurn);
  $('rlNext').addEventListener('click', afterBang);
  $('rlEnd').addEventListener('click', endGame);
  $('rlPoints').addEventListener('click', togglePoints);

  registerGame({
    id: 'roulette',
    name: 'Roulette',
    start(a) {
      api = a;
      show('rlSetup');
      poller = setInterval(poll, 100);
    },
    stop() {
      endGame();
      clearInterval(poller);
      poller = null;
      api = null;
    },
  });
})();
