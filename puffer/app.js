// puffer phone page: talks to the ESP32 through EMQX Serverless over a secure websocket.
// Topics and commands must match the puffer firmware (misc/puffer/firmware/src/main.cpp).

const TOPIC = {
  status: 'puffer/status',  // "online" / "offline", retained
  state: 'puffer/state',    // {"mode","pulseMs","tiltDeg","armed","fw"}, retained
  accel: 'puffer/accel',    // {"x","y","z" in g, "tilt" in degrees from level}
  cmd: 'puffer/cmd',        // commands to the device, never retained
  event: 'puffer/event',    // {"event","ok","reason","source","id"}
};
const DEFAULT_WSS_PORT = 8084;  // EMQX Serverless secure websocket port (path /mqtt)
const STORE_KEY = 'puffer.settings';
const DATA_TIMEOUT_MS = 3000;
const REPLY_TIMEOUT_MS = 4000;
const PULSE_MIN_MS = 20, PULSE_MAX_MS = 250;    // the firmware enforces these too (fw 6+)
const clampPulse = (ms) => Math.min(PULSE_MAX_MS, Math.max(PULSE_MIN_MS, Math.round(ms)));

const $ = (id) => document.getElementById(id);
let client = null;
let deviceOnline = false;
let deviceState = null;     // latest puffer/state from the device
let lastAccel = null;       // latest {x, y, z, tilt}
let lastAccelAt = 0;
const pending = new Map();  // command id -> resolve(event)

// ---------- settings (stored in this browser only) ----------

function loadSettings() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; }
}

function cleanHost(raw) {
  // Accept a pasted URL: strip scheme and path, keep "host" or "host:port".
  return raw.trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
}

function brokerUrl(host) {
  const withPort = /:\d+$/.test(host) ? host : `${host}:${DEFAULT_WSS_PORT}`;
  return `wss://${withPort}/mqtt`;
}

// ---------- UI helpers ----------

function setPill(id, text, state) {
  const el = $(id);
  el.textContent = text;
  el.dataset.state = state;
}

function log(msg) {
  const li = document.createElement('li');
  const time = new Date().toLocaleTimeString([], { hour12: false });
  li.innerHTML = `<span>${time}</span>`;
  li.append(msg);
  const list = $('log');
  list.prepend(li);
  while (list.children.length > 40) list.lastChild.remove();
}

function ready() {
  return client && client.connected && deviceOnline;
}

// True when a game's pulses reach the real light.
function lightLive() {
  return ready() && deviceState && deviceState.mode === 'trigger';
}

// ---------- modes ----------
//
// The phone can switch modes even with the device off. A mode picked with no
// device (or the one it was in when it dropped out) is sent to the device when
// it connects. Games run only while the mode shown is Game ("trigger").
let localMode = 'idle';     // the mode while there's no device
let pendingMode = null;     // picked with no device: applied when it connects
let pendingSent = false;

function shownMode() {
  if (pendingMode) return pendingMode;
  return ready() && deviceState ? deviceState.mode : localMode;
}

async function chooseMode(mode) {
  localMode = mode;
  if (ready()) {
    pendingMode = null;
    return setMode(mode);
  }
  pendingMode = mode;
  log(`mode → ${mode} (applies to the device when it connects)`);
  refreshControls();
  return { ok: true, pending: true };
}

// Called whenever the device reports: apply a mode picked while it was away.
function applyPendingMode() {
  if (!pendingMode || !ready() || !deviceState) return;
  if (deviceState.mode === pendingMode) { pendingMode = null; return; }
  if (pendingSent) return;
  pendingSent = true;
  const m = pendingMode;
  setMode(m).then((e) => {
    pendingSent = false;
    if (!e.ok && pendingMode === m) { pendingMode = null; refreshControls(); }
  });
}

// Stand-in for the light when there's no device: the whole screen flashes red.
function flashScreen(ms) {
  const f = $('flash');
  f.hidden = false;
  clearTimeout(flashScreen.timer);
  flashScreen.timer = setTimeout(() => { f.hidden = true; }, Math.max(ms, 150));
}

function refreshControls() {
  const r = ready();
  const mode = shownMode();
  document.querySelectorAll('#modes button').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === mode);
    b.disabled = false;
  });
  // The list of games only matters in Game mode.
  $('sources').hidden = $('sourcesLabel').hidden = mode !== 'trigger';
  $('pulseLen').disabled = !r;
  $('tiltAngle').disabled = !r;
  $('setLevel').disabled = !r;
  syncTriggers();

  const typeName = (triggerTypes.get(selectedType) || { name: selectedType }).name;
  const notes = {
    idle: 'Idle: the light will not fire. Pick a game below to start.',
    trigger: `Game mode: playing ${typeName}.`,
    tilt: deviceState && deviceState.armed
      ? 'Tilt: armed. The light fires once when tilt passes the angle.'
      : 'Tilt: not armed yet. Hold it level for 5 seconds to arm.',
  };
  const offline = {
    idle: 'No device. Pick Game to play without the light.',
    trigger: `No device: playing ${typeName} without the light. The screen flashes instead.`,
    tilt: 'No device. It goes into tilt mode when it connects.',
  };
  if (pendingMode && r) {
    $('modeNote').textContent = `Switching the device to ${pendingMode === 'trigger' ? 'game' : pendingMode} mode…`;
  } else {
    $('modeNote').textContent = (r ? notes : offline)[mode] || '';
  }
}

function setDevice(online, label) {
  if (!online && deviceOnline) {
    // Keep showing the mode it was in, and put it back in that mode when it
    // returns (it may have rebooted into tilt). A game in progress carries on.
    if (deviceState) localMode = deviceState.mode;
    if (!pendingMode) pendingMode = localMode;
  }
  deviceOnline = online;
  // Its mode is unknown until it reports again.
  if (!online) deviceState = null;
  setPill('devicePill', label || (online ? 'device online' : 'device offline'), online ? 'on' : 'off');
  refreshControls();
}

function showState(s) {
  deviceState = s;
  // Older firmware allowed up to 1000 ms and remembers it: bring it down to the cap.
  if (s.pulseMs > PULSE_MAX_MS && !showState.capping) {
    showState.capping = true;
    setDeviceSettings({ pulseMs: PULSE_MAX_MS }).finally(() => { showState.capping = false; });
  }
  applyPendingMode();
  if (document.activeElement !== $('pulseLen')) $('pulseLen').value = s.pulseMs;
  if (document.activeElement !== $('tiltAngle')) $('tiltAngle').value = s.tiltDeg;
  $('pulseLenVal').textContent = s.pulseMs + ' ms';
  $('tiltAngleVal').textContent = Math.round(s.tiltDeg) + '°';
  refreshControls();
}

function showAxis(axis, g) {
  const clamped = Math.max(-2, Math.min(2, g));
  const pct = Math.abs(clamped) / 2 * 50;           // 2 g = half the bar
  const fill = $('bar' + axis);
  fill.style.width = pct + '%';
  fill.style.left = clamped >= 0 ? '50%' : (50 - pct) + '%';
  $('val' + axis).textContent = (g >= 0 ? '+' : '') + g.toFixed(2) + ' g';
}

// ---------- commands ----------

// Sends a command to the device and resolves with its reply event:
// {ok: true} or {ok: false, reason}. Never rejects.
function sendCommand(cmd, extra = {}) {
  if (!client || !client.connected) return Promise.resolve({ ok: false, reason: 'not connected to the broker' });
  if (!deviceOnline) return Promise.resolve({ ok: false, reason: 'the device is offline' });
  const id = Math.random().toString(36).slice(2, 10);
  client.publish(TOPIC.cmd, JSON.stringify({ cmd, ...extra, t: Date.now(), id }), { qos: 0, retain: false });
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve({ ok: false, reason: 'no answer from the device' });
    }, REPLY_TIMEOUT_MS);
    pending.set(id, (e) => { clearTimeout(timer); resolve(e); });
  });
}

// Fires the light. ms is optional (else the device's saved length); via names the
// trigger type that fired it, for the log. Trigger types call this through api.fire().
async function sendPulse(ms, via) {
  if (deviceState && deviceState.mode !== 'trigger') {
    return { ok: false, reason: `the device is in ${deviceState.mode} mode` };
  }
  // Always send a length, capped, so even older firmware never pulses longer than the cap.
  const extra = { ms: clampPulse(ms || (deviceState && deviceState.pulseMs) || PULSE_MAX_MS) };
  if (via) extra.via = via;
  return sendCommand('pulse', extra);
}

// ---------- games (phone-side sub-modes of the device's trigger mode) ----------
//
// The phone calls the device's "trigger" mode "Game mode". The ESP32 only knows
// "trigger": which game fires the light (manual, puffer, ...) is decided here on
// the phone, so new games never need a firmware change. Each lives in its own
// file in games/ and calls registerGame(). See games/_template.js.
//
// Only the selected game runs, and only while the mode shown is Game (with or
// without the device): start(api) is called when it should begin, stop() when
// it should end. With no device, api.fire() flashes the screen instead.

const SOURCE_KEY = 'puffer.triggerSource';
const triggerTypes = new Map();
let selectedType = localStorage.getItem(SOURCE_KEY) || 'manual';
let runningType = null;

function registerGame(type) {
  triggerTypes.set(type.id, type);
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = type.name;
  b.dataset.source = type.id;
  b.addEventListener('click', () => selectTrigger(type.id));
  $('sources').append(b);
  syncTriggers();
}

function apiFor(id) {
  return {
    // Fire the light. opts.ms overrides the pulse length for this pulse (max 250).
    fire: async (opts = {}) => {
      if (!lightLive()) {
        flashScreen(clampPulse(opts.ms || (deviceState && deviceState.pulseMs) || PULSE_MAX_MS));
        log(`${id}: no device, the light would have fired`);
        return { ok: true, simulated: true };
      }
      const e = await sendPulse(opts.ms, id);
      log(e.ok ? `${id}: light pulsed` : `${id}: pulse refused, ${e.reason}`);
      return e;
    },
    log: (msg) => log(`${id}: ${msg}`),
    setMode: chooseMode,              // e.g. api.setMode('idle'); works with no device too
    get device() { return deviceState; },   // {mode, pulseMs, tiltDeg, armed}
    get tilt() { return lastAccel && Date.now() - lastAccelAt < DATA_TIMEOUT_MS ? lastAccel : null; },
    level: () => sendCommand('level'),   // the device's current position becomes level (0 deg)
  };
}

async function selectTrigger(id) {
  selectedType = id;
  localStorage.setItem(SOURCE_KEY, id);
  refreshControls();
  if (shownMode() !== 'trigger') await chooseMode('trigger');
}

function syncTriggers() {
  // A game saved from an older version of the page may no longer exist.
  if (!triggerTypes.has(selectedType) && triggerTypes.size) selectedType = triggerTypes.keys().next().value;
  const want = shownMode() === 'trigger' ? selectedType : null;
  if (runningType && runningType !== want) {
    const t = triggerTypes.get(runningType);
    try { t.stop && t.stop(); } catch (err) { log(`${runningType}: stop failed, ${err.message}`); }
    runningType = null;
  }
  if (want && !runningType && triggerTypes.has(want)) {
    const t = triggerTypes.get(want);
    runningType = want;
    try { t.start && t.start(apiFor(want)); } catch (err) { log(`${want}: start failed, ${err.message}`); }
  }
  document.querySelectorAll('#sources button').forEach((b) => {
    b.classList.toggle('active', b.dataset.source === selectedType);
  });
  // Each game can have cards with data-panel="<id>"; only the running game's show.
  document.querySelectorAll('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== runningType; });
}

async function setMode(mode) {
  const e = await sendCommand('mode', { mode });
  log(e.ok ? 'mode → ' + mode : 'mode change refused: ' + e.reason);
  return e;
}

async function setDeviceSettings(values) {
  const e = await sendCommand('set', values);
  if (!e.ok) log('settings refused: ' + e.reason);
  return e;
}

// ---------- MQTT ----------

function connect() {
  const s = loadSettings();
  if (!s.host || !s.user || !s.pass) {
    setPill('brokerPill', 'not set up', 'off');
    $('settings').open = true;
    return;
  }
  if (client) client.end(true);

  setPill('brokerPill', 'connecting', 'wait');
  setDevice(false, 'device ?');

  client = mqtt.connect(brokerUrl(s.host), {
    username: s.user,
    password: s.pass,
    clientId: 'puffer-web-' + Math.random().toString(16).slice(2, 10),
    clean: true,
    reconnectPeriod: 3000,
    connectTimeout: 10000,
  });

  client.on('connect', () => {
    setPill('brokerPill', 'broker ok', 'on');
    log('connected to broker');
    client.subscribe([TOPIC.status, TOPIC.state, TOPIC.accel, TOPIC.event]);
    refreshControls();
  });

  client.on('reconnect', () => setPill('brokerPill', 'reconnecting', 'wait'));

  client.on('close', () => {
    setPill('brokerPill', 'disconnected', 'off');
    setDevice(false, 'device ?');
  });

  client.on('error', (err) => {
    log('broker error: ' + err.message);
    if (/not authori[sz]ed|bad user|password/i.test(err.message)) {
      client.end(true);                // stop retrying with a wrong password
      setPill('brokerPill', 'login failed', 'off');
      $('settings').open = true;
    }
  });

  client.on('message', (topic, payload) => {
    const text = payload.toString();
    let data = null;
    try { data = JSON.parse(text); } catch { /* status is plain text */ }

    if (topic === TOPIC.status) {
      if (text === 'online' && deviceOnline && deviceState) {
        // "online" again with no "offline" in between: it restarted, so it's
        // in tilt mode now. Put it back in the mode the phone shows.
        if (!pendingMode) pendingMode = shownMode();
        log('device restarted');
      } else {
        log('device ' + text);
      }
      setDevice(text === 'online');
    } else if (topic === TOPIC.state && data) {
      showState(data);
    } else if (topic === TOPIC.accel && data) {
      showAxis('X', data.x); showAxis('Y', data.y); showAxis('Z', data.z);
      $('tiltNow').textContent = Math.round(data.tilt) + '°';
      lastAccel = data;
      lastAccelAt = Date.now();
      if (!deviceOnline) setDevice(true);
    } else if (topic === TOPIC.event && data) {
      if (data.id && pending.has(data.id)) {
        pending.get(data.id)(data);
        pending.delete(data.id);
      }
      // Pulses this phone sent are logged by apiFor().fire; log the rest
      // (tilt mode, serial, or another phone).
      if (data.event === 'pulse' && !(data.id && data.via)) {
        const by = data.via || data.source;
        log(`light ${data.ok ? 'fired' : 'refused (' + data.reason + ')'} by ${by}`);
      }
    }
  });
}

// ---------- controls ----------

document.querySelectorAll('#modes button').forEach((b) => {
  b.addEventListener('click', () => chooseMode(b.dataset.mode));
});

$('pulseLen').min = PULSE_MIN_MS;
$('pulseLen').max = PULSE_MAX_MS;
$('pulseLen').addEventListener('input', (e) => { $('pulseLenVal').textContent = e.target.value + ' ms'; });
$('pulseLen').addEventListener('change', (e) => setDeviceSettings({ pulseMs: Number(e.target.value) }));

$('tiltAngle').addEventListener('input', (e) => { $('tiltAngleVal').textContent = e.target.value + '°'; });
$('tiltAngle').addEventListener('change', (e) => setDeviceSettings({ tiltDeg: Number(e.target.value) }));

$('setLevel').addEventListener('click', async () => {
  const e = await sendCommand('level');
  log(e.ok ? 'level set to the current position' : 'set level refused: ' + e.reason);
});

$('save').addEventListener('click', () => {
  const s = { host: cleanHost($('host').value), user: $('user').value.trim(), pass: $('pass').value };
  if (!s.host || !s.user || !s.pass) {
    log('fill in all three settings');
    return;
  }
  localStorage.setItem(STORE_KEY, JSON.stringify(s));
  $('host').value = s.host;
  $('settings').open = false;
  connect();
});

$('forget').addEventListener('click', () => {
  localStorage.removeItem(STORE_KEY);
  if (client) client.end(true);
  client = null;
  $('host').value = $('user').value = $('pass').value = '';
  setPill('brokerPill', 'not set up', 'off');
  setDevice(false, 'device ?');
  log('settings forgotten');
});

// Readings stop arriving but no "offline" yet (e.g. power cut): flag it.
setInterval(() => {
  const stale = deviceOnline && lastAccelAt && Date.now() - lastAccelAt > DATA_TIMEOUT_MS;
  $('accelNote').textContent = stale
    ? 'No readings for a few seconds. Device may be off, or the sensor is missing.'
    : 'Tilt is measured from the position you set as level.';
}, 1000);

// ---------- start ----------

const saved = loadSettings();
$('host').value = saved.host || '';
$('user').value = saved.user || '';
$('pass').value = saved.pass || '';
refreshControls();
connect();
