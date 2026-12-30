// Game: 5 second rule. One player at a time: tap Go, a random category shows,
// name 3 things in 5 seconds out loud. Fail and the light fires.
//
// Counting "things" from speech is rough: it counts the words that aren't
// filler ("um", "the", "and"...), so "frying pan" counts as two. It errs on
// the generous side; the group can still fail someone with "Fail them".

(() => {
  const FX = window.PufferFX;
  const SP = window.PufferSpeech;
  const SETTINGS_KEY = 'puffer.game.five';
  const START_FALLBACK_MS = 1500;  // start the clock even if the mic never reports it's live
  const GRACE_MS = 1500;           // still talking at 0: wait this long for the last words
  const SPEAKING_MS = 1000;

  const PROMPTS = [
    'types of cheese', 'things in a fridge', 'dog breeds', 'singers', 'things that are round',
    'breakfast cereals', 'things you take camping', 'superheroes', 'sports with a ball',
    'fast food chains', 'things in a bathroom', 'pizza toppings', 'countries in Europe',
    'board games', 'things that are cold', 'musical instruments', 'animals with stripes',
    'car brands', 'things at the beach', 'vegetables', 'cocktails', 'beers', 'things with wheels',
    'things that fly', 'Disney movies', 'things in a classroom', 'colours', 'fruits',
    'things you plug in', 'yellow things', 'jobs', 'things in a toolbox', 'reality TV shows',
    'sea creatures', 'things you wear on your feet', 'social media apps', 'cartoon characters',
    'things at a wedding', 'things in a supermarket', 'chocolate bars', 'video games',
    'things that are sticky', 'Australian animals', 'capital cities', 'things in a park',
    'things you find in a handbag', 'excuses for being late', 'things that smell bad',
    'famous rappers', 'types of dance', 'things on a farm', 'things that are hot',
    'things you do on a Sunday', 'types of pasta', 'things in a garden', 'card games',
    'insects', 'things made of glass', 'brands of shoes', 'things that are green',
    'things in space', 'kitchen utensils', 'hairstyles', 'things you shout at the TV',
    'things that have buttons', 'types of bread', 'things in a hospital', 'Pokémon',
  ];
  const FILLER = new Set(('um umm uh uhh uhm er erm ah hmm mm okay ok so like and or the a an some '
    + 'of my i its it is um uh well yeah oh').split(' '));

  let api = null;
  let phase = 'ready';      // ready | waiting (mic starting) | counting | result
  let deck = [];
  let prompt = '';
  let finals = [];
  let interim = '';
  let lastSpeechAt = 0;
  let deadline = 0;
  let listener = null;
  let ticker = null;
  let startTimer = null;

  const need = () => Number($('fvItems').value);
  const limitMs = () => Number($('fvSecs').value) * 1000;

  function loadSettings() {
    try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch { return {}; }
  }
  function showSettings() {
    $('fvSecsVal').textContent = $('fvSecs').value + ' s';
    $('fvItemsVal').textContent = $('fvItems').value;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ secs: Number($('fvSecs').value), items: need() }));
  }

  // Things named in some speech: the words that aren't filler.
  function countThings(text) {
    return text.split(' ').filter((w) => w && !FILLER.has(w)).length;
  }
  const heardText = (withInterim) => [...finals, ...(withInterim && interim ? [interim] : [])].join(', ');
  const counted = (withInterim) => countThings(heardText(withInterim).replace(/,/g, ' '));

  function show(which) {
    for (const id of ['fvReady', 'fvPlay', 'fvResult']) $(id).hidden = id !== which;
  }

  function nextPrompt() {
    if (!deck.length) {   // shuffle (Fisher-Yates); no repeats until all are used
      deck = PROMPTS.slice();
      for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    }
    return deck.pop();
  }

  function go() {
    FX.unlock();
    prompt = nextPrompt();
    finals = [];
    interim = '';
    phase = 'waiting';
    $('fvPrompt').textContent = `Name ${need()}: ${prompt}`;
    $('fvClock').textContent = (limitMs() / 1000).toFixed(1);
    $('fvHeard').textContent = '';
    $('fvCount').textContent = `0 / ${need()}`;
    $('fvStatus').textContent = 'Starting the microphone…';
    show('fvPlay');
    FX.awake(true);
    listener = SP.listen({
      onStart: beginClock,
      onFinal: (t) => { finals.push(t); interim = ''; lastSpeechAt = Date.now(); update(); },
      onInterim: (t) => { interim = t; lastSpeechAt = Date.now(); update(); },
      onError: (m) => { $('fvStatus').textContent = m; },
    });
    startTimer = setTimeout(beginClock, START_FALLBACK_MS);
  }

  function beginClock() {
    if (phase !== 'waiting') return;
    clearTimeout(startTimer);
    phase = 'counting';
    deadline = Date.now() + limitMs();
    $('fvStatus').textContent = 'Go!';
    FX.tick();
  }

  function update() {
    if (phase !== 'counting' && phase !== 'waiting') return;
    $('fvHeard').textContent = heardText(true);
    $('fvCount').textContent = `${Math.min(counted(true), need())} / ${need()}`;
    if (phase === 'counting' && counted(false) >= need()) finish(true);
  }

  function onTick() {
    if (phase !== 'counting') return;
    const left = Math.max(0, deadline - Date.now());
    $('fvClock').textContent = (left / 1000).toFixed(1);
    if (left > 0) return;
    const now = Date.now();
    if (now - lastSpeechAt < SPEAKING_MS && now - deadline < GRACE_MS) return;   // let them finish the word
    finish(counted(true) >= need());
  }

  async function finish(made) {
    phase = 'result';
    if (listener) { listener.stop(); listener = null; }
    clearTimeout(startTimer);
    $('fvVerdict').textContent = made ? 'Made it!' : 'Too slow!';
    $('fvVerdict').className = 'fv-verdict ' + (made ? 'good' : 'bad');
    $('fvSaid').textContent = heardText(true) ? `“${heardText(true)}”` : 'Nothing heard.';
    $('fvLight').textContent = '';
    $('fvFail').hidden = !made;
    show('fvResult');
    if (made) { FX.good(); return; }
    await lights();
  }

  async function lights() {
    FX.bang();
    const e = await api.fire();
    if (e.simulated) $('fvLight').textContent = '(No device: the screen flashed.)';
    else if (!e.ok) $('fvLight').textContent = `(The light didn't fire: ${e.reason}.)`;
  }

  function reset() {
    phase = 'ready';
    if (listener) { listener.stop(); listener = null; }
    clearTimeout(startTimer);
    FX.awake(false);
    show('fvReady');
  }

  const saved = loadSettings();
  $('fvSecs').value = saved.secs || 5;
  $('fvItems').value = saved.items || 3;
  showSettings();
  $('fvSecs').addEventListener('input', showSettings);
  $('fvItems').addEventListener('input', showSettings);
  $('fvGo').addEventListener('click', () => { if (api && SP.available) go(); });
  $('fvNext').addEventListener('click', reset);
  $('fvFail').addEventListener('click', () => { $('fvFail').hidden = true; $('fvVerdict').textContent = 'Failed by the group!'; $('fvVerdict').className = 'fv-verdict bad'; lights(); });
  if (!SP.available) {
    $('fvGo').disabled = true;
    $('fvNote').textContent = 'Speech recognition is not available in this browser. Use Chrome on Android or Safari on iPhone.';
  }

  registerGame({
    id: 'five',
    name: '5 seconds',
    start(a) {
      api = a;
      ticker = setInterval(onTick, 100);
      reset();
    },
    stop() {
      reset();
      clearInterval(ticker);
      ticker = null;
      api = null;
    },
  });
})();
