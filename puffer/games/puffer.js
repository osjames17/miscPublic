// Game: Puffer. Hot potato with a category.
//
// The phone shows a category ("Car brands"). Each player says an answer into it
// and passes it on, forever. You're out, and the light fires, if you say
// something already said, or run out of time. Needs games/categories.js and
// games/puffer-match.js loaded first.
//
// Listening runs the whole time a round is on. List categories ignore anything
// not on the list (so chatter and mishearing only cost time); free categories
// take any answer except common chatter ("your turn", "um").
//
// Optional AI judge (misc/puffer/judge, a Cloudflare Worker): for answers with no
// list, it says 1 (counts) or 0 (off category, or a repeat in other words).
// The clock is frozen while it decides; if it's slow or unreachable the answer
// is accepted, so a network problem never knocks anyone out.

(() => {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const M = window.PufferMatch;
  const SETTINGS_KEY = 'puffer.game.puffer';
  const GRACE_MS = 2500;        // at 0 s, a player still mid-word gets up to this long
  const SPEAKING_MS = 1200;     // "mid-word" = recogniser heard speech this recently
  const REPEAT_MS = 1500;       // the same final result again this soon is the recogniser repeating itself
  const JUDGE_KEY = 'puffer.judge';   // {url, key, on} in this browser only
  const JUDGE_TIMEOUT_MS = 3000;

  let api = null;               // set while the game is selected and the device is in game mode
  let phase = 'setup';          // setup | playing | checking | paused | out
  let cat = null;               // {id, name, kind, ...} or a custom {name, kind: 'free'}
  let index = null;             // list index for list/api categories
  let strict = true;
  let answers = [];             // [{key, text}]
  let deadline = 0;
  let pausedLeft = 0;
  let lastSpeechAt = 0;
  let lastSecond = null;
  let ticker = null;
  let loadToken = 0;

  // ---------- settings ----------

  function loadSettings() {
    try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch { return {}; }
  }
  function saveSettings() {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      category: $('pfCategory').value,
      custom: $('pfCustom').value,
      timeS: Number($('pfTime').value),
      flashMs: Number($('pfFlash').value),
      strict: $('pfStrict').checked,
    }));
  }
  const timeMs = () => Number($('pfTime').value) * 1000;

  // ---------- sounds and buzz ----------

  let audio = null;
  function beep(freq, ms, type = 'sine', gain = 0.15) {
    if (!audio) return;
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(gain, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + ms / 1000);
    o.connect(g).connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + ms / 1000);
  }
  const tick = () => beep(880, 70);
  const good = () => { beep(660, 90); setTimeout(() => beep(990, 120), 90); };
  const buzzer = () => { beep(140, 700, 'sawtooth', 0.25); if (navigator.vibrate) navigator.vibrate([300, 100, 300]); };

  // ---------- keep the screen on during a round ----------

  let wakeLock = null;
  async function keepAwake(on) {
    try {
      if (on && !wakeLock && navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen');
      if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
    } catch { /* not supported or refused: the screen may sleep */ }
  }

  // ---------- listening ----------

  let rec = null;
  let wantListening = false;
  let quickEnds = 0;
  let lastFinal = { text: '', at: 0 };

  function startListening() {
    wantListening = true;
    quickEnds = 0;
    if (!rec) openRecognition();
  }

  function stopListening() {
    wantListening = false;
    if (rec) { const r = rec; rec = null; r.abort(); }
  }

  function openRecognition() {
    const r = new Recognition();
    r.lang = navigator.language || 'en-US';
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 3;
    const openedAt = Date.now();
    let sessionText = '';   // finals so far this session (Android repeats them at the start of later ones)

    r.onresult = (ev) => {
      if (rec !== r) return;
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        if (!res.isFinal) { interim += res[0].transcript; continue; }
        let alts = Array.from(res, (a) => M.norm(a.transcript)).filter(Boolean);
        if (sessionText) {
          alts = alts.map((a) => (a.startsWith(sessionText) ? a.slice(sessionText.length).trim() : a));
        }
        sessionText = M.norm(Array.from(res, (a) => a.transcript)[0] || '');
        alts = alts.filter(Boolean);
        if (!alts.length) continue;
        const now = Date.now();
        if (alts[0] === lastFinal.text && now - lastFinal.at < REPEAT_MS) continue;
        lastFinal = { text: alts[0], at: now };
        handleSpeech(alts);
      }
      if (interim.trim()) {
        lastSpeechAt = Date.now();
        if (phase === 'playing') $('pfHeard').textContent = interim.trim() + '…';
      }
    };

    r.onerror = (ev) => {
      if (ev.error === 'no-speech' || ev.error === 'aborted') return;   // it just restarts
      const fatal = { 'not-allowed': 'Microphone blocked. Allow it for this site in the browser settings.',
        'service-not-allowed': 'Speech recognition is not allowed in this browser.',
        'audio-capture': 'No microphone found.' }[ev.error];
      if (fatal) {
        wantListening = false;
        status(fatal);
        pause();
      } else {
        status(ev.error === 'network'
          ? "Can't reach the speech service. Check the phone's internet."
          : 'Speech error: ' + ev.error);
      }
    };

    r.onend = () => {
      if (rec !== r) return;
      rec = null;
      if (!wantListening) return;
      // The recogniser stops by itself every so often; start it again.
      quickEnds = Date.now() - openedAt < 1000 ? quickEnds + 1 : 0;
      if (quickEnds >= 5) {
        wantListening = false;
        status('Speech recognition keeps stopping. Tap Resume to try again.');
        pause();
        return;
      }
      setTimeout(() => { if (wantListening && !rec) openRecognition(); }, 100 + quickEnds * 300);
    };

    rec = r;
    try { r.start(); } catch (err) { rec = null; status('Could not start listening: ' + err.message); }
  }

  // ---------- AI judge ----------

  function judgeSettings() {
    try { return JSON.parse(localStorage.getItem(JUDGE_KEY)) || {}; } catch { return {}; }
  }
  const judgeOn = () => { const j = judgeSettings(); return Boolean(j.on && j.url && j.key); };

  // Resolves {ok: true, verdict: 1|0, ms} or {ok: false, error}. Never throws.
  async function askJudge(category, earlier, answer) {
    const j = judgeSettings();
    const started = Date.now();
    try {
      const r = await fetch(j.url.replace(/\/+$/, '') + '/judge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Puffer-Key': j.key },
        body: JSON.stringify({ category, earlier, answer }),
        signal: AbortSignal.timeout(JUDGE_TIMEOUT_MS),
      });
      const d = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
      return { ...d, total: Date.now() - started };
    } catch (err) {
      const timedOut = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
      return { ok: false, error: timedOut ? 'too slow' : "couldn't reach it", total: Date.now() - started };
    }
  }

  // Freezes the clock while the judge decides. Resolves 1 (counts), 0 (out),
  // or null if the game moved on meanwhile (paused, ended).
  async function judge(ans) {
    pausedLeft = Math.max(0, deadline - Date.now());
    phase = 'checking';
    status(`Checking “${ans.text}”…`);
    const res = await askJudge(cat.name, answers.map((a) => a.text), ans.text);
    if (phase !== 'checking') return null;
    phase = 'playing';
    if (res.ok) return res.verdict;
    api.log(`judge: ${res.error}, accepted “${ans.text}”`);
    return 1;
  }

  // ---------- answers ----------

  async function handleSpeech(alts) {
    if (phase !== 'playing') return;
    $('pfHeard').textContent = '“' + alts[0] + '”';

    let found = [];
    if (index) {
      for (const a of alts) {
        const ids = M.findInList(index, a);
        if (ids.length) { found = ids.map((id) => ({ key: id, text: index.nameOf.get(id) })); break; }
      }
      if (!found.length) {
        if (strict) return status(`“${alts[0]}” isn't on the list. Keep going!`);
        const f = M.freeAnswer(alts[0]);
        if (f) found = [f];
      }
    } else {
      const f = M.freeAnswer(alts[0]);
      if (f) found = [f];
    }
    if (!found.length) return;   // chatter

    for (const ans of found) {
      ans.free = !index || !index.nameOf.has(ans.key);   // not a list answer: compare by spelling
      const flat = (k) => k.replace(/ /g, '');
      const earlier = answers.findIndex((a) => a.key === ans.key
        || ((a.free || ans.free) && M.sameFree(flat(a.key), flat(ans.key))));
      if (earlier >= 0) {
        const was = answers[earlier].text;
        return out(`“${ans.text}” was already said (answer ${earlier + 1}${was !== ans.text ? ': ' + was : ''}).`);
      }
      if (ans.free && judgeOn()) {
        const verdict = await judge(ans);
        if (verdict === null) return;
        if (verdict === 0) return out(`The judge says “${ans.text}” doesn't count (off topic, or already said).`);
      }
      answers.push(ans);
      addChip(ans.text);
    }
    good();
    status(`${answers.length} said. Next player!`);
    nextTurn();
  }

  function addChip(text) {
    const li = document.createElement('li');
    li.textContent = text;
    $('pfAnswers').prepend(li);
    $('pfCount').textContent = answers.length === 1 ? '1 answer' : `${answers.length} answers`;
  }

  // ---------- turns and the clock ----------

  function nextTurn() {
    deadline = Date.now() + timeMs();
    lastSecond = null;
    render();
  }

  function render() {
    const left = phase === 'paused' || phase === 'checking' ? pausedLeft : Math.max(0, deadline - Date.now());
    const secs = Math.ceil(left / 1000);
    $('pfSecs').textContent = secs;
    $('pfBar').style.width = (100 * left / timeMs()) + '%';
    $('pfBar').classList.toggle('low', left <= 3000);
    return { left, secs };
  }

  function onTick() {
    if (phase !== 'playing') return;
    const { left, secs } = render();
    if (secs !== lastSecond) {
      if (secs > 0 && secs <= 3) tick();
      lastSecond = secs;
    }
    if (left > 0) return;
    const now = Date.now();
    // Someone is still talking: give the recogniser a moment to finish.
    if (now - lastSpeechAt < SPEAKING_MS && now - deadline < GRACE_MS) return;
    out("Time's up!");
  }

  // ---------- out ----------

  async function out(why) {
    phase = 'out';
    stopListening();
    buzzer();
    $('pfOutWhy').textContent = why;
    $('pfOutLight').textContent = '';
    $('pfOut').hidden = false;
    $('pfPause').disabled = true;
    status('');
    render();
    const e = await api.fire({ ms: Number($('pfFlash').value) });
    if (e.simulated) $('pfOutLight').textContent = '(No device: the light would have fired.)';
    else if (!e.ok) $('pfOutLight').textContent = `(Light didn't fire: ${e.reason}.)`;
  }

  // ---------- rounds ----------

  async function startRound(keepAnswers) {
    if (!audio) {
      try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { audio = null; }
    }
    if (audio && audio.state === 'suspended') audio.resume();
    if (!keepAnswers) {
      answers = [];
      $('pfAnswers').innerHTML = '';
      $('pfCount').textContent = '0 answers';
    }
    $('pfOut').hidden = true;
    $('pfHeard').textContent = '';
    $('pfPause').disabled = false;
    $('pfPause').textContent = 'Pause';
    phase = 'playing';
    lastFinal = { text: '', at: 0 };
    startListening();
    keepAwake(true);
    status(keepAnswers ? 'Next player, go!' : 'Go! First player.');
    nextTurn();
  }

  function pause() {
    if (phase !== 'playing') return;
    pausedLeft = Math.max(0, deadline - Date.now());
    phase = 'paused';
    stopListening();
    $('pfPause').textContent = 'Resume';
    render();
  }

  function resume() {
    if (phase !== 'paused') return;
    phase = 'playing';
    deadline = Date.now() + pausedLeft;
    $('pfPause').textContent = 'Pause';
    startListening();
    status('');
  }

  function endGame() {
    phase = 'setup';
    stopListening();
    keepAwake(false);
    $('pfPlay').hidden = true;
    $('pfSetup').hidden = false;
  }

  function status(text) {
    $('pfStatus').textContent = text;
  }

  // ---------- setup screen ----------

  function selectedCategory() {
    const id = $('pfCategory').value;
    if (id === 'custom') return { id: 'custom', name: $('pfCustom').value.trim(), kind: 'free' };
    return window.PUFFER_CATEGORIES.find((c) => c.id === id);
  }

  async function onCategoryChange() {
    const c = selectedCategory();
    const token = ++loadToken;
    $('pfCustom').hidden = c.id !== 'custom';
    $('pfStrictRow').hidden = c.kind === 'free';
    index = null;
    if (c.kind === 'free') {
      $('pfCatNote').textContent = c.id === 'custom'
        ? 'No list for custom categories yet: anything counts, only repeats and running out of time are out.'
        : 'No list: anything counts, only repeats and running out of time are out.';
      $('pfStart').disabled = false;
      return;
    }
    $('pfStart').disabled = true;
    $('pfCatNote').textContent = 'Loading the list…';
    const { items, note } = await window.pufferLoadCategory(c);
    if (token !== loadToken) return;   // picked something else meanwhile
    index = M.buildIndex(items);
    $('pfCatNote').textContent = `${index.size} answers known. ${note}`.trim();
    $('pfStart').disabled = false;
  }

  function fillCategories() {
    const groups = { list: 'Built-in lists', api: 'Lists from the internet', free: 'Anything goes' };
    for (const [kind, label] of Object.entries(groups)) {
      const g = document.createElement('optgroup');
      g.label = label;
      for (const c of window.PUFFER_CATEGORIES.filter((x) => x.kind === kind)) {
        const o = document.createElement('option');
        o.value = c.id;
        o.textContent = c.name;
        g.append(o);
      }
      $('pfCategory').append(g);
    }
    const o = document.createElement('option');
    o.value = 'custom';
    o.textContent = 'Custom… (type your own)';
    $('pfCategory').append(o);
  }

  function showSlider(id, unit) {
    $(id + 'Val').textContent = $(id).value + unit;
  }

  // ---------- wiring ----------

  fillCategories();
  const saved = loadSettings();
  if (saved.category) $('pfCategory').value = saved.category;
  if (!$('pfCategory').value) $('pfCategory').value = 'car-brands';
  $('pfCustom').value = saved.custom || '';
  $('pfTime').value = saved.timeS || 7;
  $('pfFlash').value = Math.min(250, saved.flashMs || 250);
  $('pfStrict').checked = saved.strict !== false;
  showSlider('pfTime', ' s');
  showSlider('pfFlash', ' ms');

  $('pfCategory').addEventListener('change', () => { saveSettings(); onCategoryChange(); });
  $('pfCustom').addEventListener('change', saveSettings);
  $('pfTime').addEventListener('input', () => { showSlider('pfTime', ' s'); saveSettings(); });
  $('pfFlash').addEventListener('input', () => { showSlider('pfFlash', ' ms'); saveSettings(); });
  $('pfStrict').addEventListener('change', saveSettings);

  $('pfStart').addEventListener('click', () => {
    if (!api) return;
    const c = selectedCategory();
    if (!c.name) { $('pfCatNote').textContent = 'Type a category first.'; return; }
    if (!Recognition) return;
    saveSettings();
    cat = c;
    strict = $('pfStrict').checked;
    $('pfCatTitle').textContent = cat.name;
    $('pfRule').textContent = index && strict ? 'Only answers on the list count.'
      : judgeOn() ? 'The AI judge checks every answer.' : 'Any answer counts.';
    $('pfSetup').hidden = true;
    $('pfPlay').hidden = false;
    startRound(false);
  });
  $('pfContinue').addEventListener('click', () => startRound(true));
  $('pfRestart').addEventListener('click', () => startRound(false));
  $('pfPause').addEventListener('click', () => (phase === 'paused' ? resume() : pause()));
  $('pfEnd').addEventListener('click', endGame);

  // AI judge settings (saved in this browser only, like the broker login).
  const js = judgeSettings();
  $('pfJudgeUrl').value = js.url || '';
  $('pfJudgeKey').value = js.key || '';
  $('pfJudgeOn').checked = Boolean(js.on);
  const saveJudge = () => localStorage.setItem(JUDGE_KEY, JSON.stringify({
    url: $('pfJudgeUrl').value.trim(), key: $('pfJudgeKey').value, on: $('pfJudgeOn').checked,
  }));
  ['pfJudgeUrl', 'pfJudgeKey'].forEach((id) => $(id).addEventListener('change', saveJudge));
  $('pfJudgeOn').addEventListener('change', saveJudge);
  $('pfJudgeTest').addEventListener('click', async () => {
    saveJudge();
    const j = judgeSettings();
    if (!j.url || !j.key) { $('pfJudgeNote').textContent = 'Fill in the address and password first.'; return; }
    $('pfJudgeNote').textContent = 'Testing…';
    const a = await askJudge('fruits', ['apple'], 'banana');   // should be 1
    const b = await askJudge('fruits', ['apple'], 'apples');   // should be 0
    if (!a.ok || !b.ok) { $('pfJudgeNote').textContent = `Not working: ${(a.ok ? b : a).error}.`; return; }
    const right = a.verdict === 1 && b.verdict === 0;
    $('pfJudgeNote').textContent = `${right ? 'Working' : 'Answering, but it got the test wrong'}: `
      + `${a.total} ms and ${b.total} ms per check.`;
  });

  // Locking the phone or switching apps stops the microphone: pause.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
    else if (phase !== 'setup' && phase !== 'out') keepAwake(true);
  });

  if (!Recognition) {
    $('pfStart').disabled = true;
    $('pfCatNote').textContent = 'Speech recognition is not available in this browser. Use Chrome on Android or Safari on iPhone.';
  } else {
    onCategoryChange();
  }

  registerGame({
    id: 'puffer',
    name: 'Puffer',
    start(a) {
      api = a;
      ticker = setInterval(onTick, 100);
    },
    stop() {
      endGame();
      clearInterval(ticker);
      ticker = null;
      api = null;
    },
  });
})();
