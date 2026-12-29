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
const PULSE_MIN_MS = 20, PULSE_MAX_MS = 1000;   // the firmware enforces these too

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

// Stand-in for the light when there's no device: the whole screen flashes red.
function flashScreen(ms) {
  const f = $('flash');
  f.hidden = false;
  clearTimeout(flashScreen.timer);
  flashScreen.timer = setTimeout(() => { f.hidden = true; }, Math.max(ms, 150));
}

function refreshControls() {
  const r = ready();
  const mode = deviceState && deviceState.mode;
  document.querySelectorAll('#modes button').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === mode);
    b.disabled = !r;
  });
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
      : 'Tilt: not armed yet. Bring it back towards level to arm.',
  };
  if (runningType && !lightLive()) {
    $('modeNote').textContent = r
      ? `Playing ${typeName} without the light (the screen flashes instead). Tap Game to use the light.`
      : `No device: playing ${typeName} without the light. The screen flashes instead.`;
  } else {
    $('modeNote').textContent = !r
      ? 'Waiting for the device… You can still pick a game and play without the light.'
      : (notes[mode] || '');
  }
}

function setDevice(online, label) {
  deviceOnline = online;
  // Its mode is unknown until it reports again (it may have rebooted into tilt).
  if (!online) deviceState = null;
  setPill('devicePill', label || (online ? 'device online' : 'device offline'), online ? 'on' : 'off');
  refreshControls();
}

function showState(s) {
  deviceState = s;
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
  const extra = {};
  if (ms) extra.ms = ms;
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
// Only the selected game runs, and only while the device is in trigger mode:
// start(api) is called when it should begin, stop() when it should end.

const SOURCE_KEY = 'puffer.triggerSource';
const triggerTypes = new Map();
let selectedType = localStorage.getItem(SOURCE_KEY) || 'manual';
let runningType = null;
// A game playing without the light: picked with no device, or the device
// dropped out mid-game. Ends when the user picks a mode, or the device is back
// in trigger mode (then the real light takes over).
let noLight = false;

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
    // Fire the light. opts.ms overrides the pulse length for this pulse (max 1000).
    fire: async (opts = {}) => {
      if (noLight && !lightLive()) {
        flashScreen(opts.ms || (deviceState && deviceState.pulseMs) || 250);
        log(`${id}: no device, the light would have fired`);
        return { ok: true, simulated: true };
      }
      const e = await sendPulse(opts.ms, id);
      log(e.ok ? `${id}: light pulsed` : `${id}: pulse refused, ${e.reason}`);
      return e;
    },
    log: (msg) => log(`${id}: ${msg}`),
    setMode,                          // e.g. api.setMode('idle')
    get device() { return deviceState; },   // {mode, pulseMs, tiltDeg, armed}
    get tilt() { return lastAccel && Date.now() - lastAccelAt < DATA_TIMEOUT_MS ? lastAccel : null; },
  };
}

async function selectTrigger(id) {
  selectedType = id;
  localStorage.setItem(SOURCE_KEY, id);
  if (!ready()) {
    noLight = true;          // no device: play without the light
    syncTriggers();
    refreshControls();
    return;
  }
  syncTriggers();
  if (deviceState && deviceState.mode !== 'trigger') await setMode('trigger');
}

function syncTriggers() {
  // A game saved from an older version of the page may no longer exist.
  if (!triggerTypes.has(selectedType) && triggerTypes.size) selectedType = triggerTypes.keys().next().value;
  if (lightLive()) noLight = false;                   // the real light is back
  else if (runningType && !ready()) noLight = true;   // device dropped mid-game: carry on
  const want = lightLive() || noLight ? selectedType : null;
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
      setDevice(text === 'online');
      log('device ' + text);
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
  b.addEventListener('click', () => {
    noLight = false;          // an explicit mode choice ends a game without the light
    setMode(b.dataset.mode);
  });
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
