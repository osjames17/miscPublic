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

function refreshControls() {
  const r = ready();
  const mode = deviceState && deviceState.mode;
  document.querySelectorAll('#modes button').forEach((b) => {
    b.classList.toggle('active', b.dataset.mode === mode);
    b.disabled = !r;
  });
  $('pulse').disabled = !r || mode !== 'trigger';
  $('pulseLen').disabled = !r;
  $('tiltAngle').disabled = !r;
  $('setLevel').disabled = !r;

  const notes = {
    idle: 'Idle: the light will not fire.',
    trigger: 'Trigger: the light fires when you tap the button or use voice.',
    tilt: deviceState && deviceState.armed
      ? 'Tilt: armed. The light fires once when tilt passes the angle.'
      : 'Tilt: not armed yet. Bring it back towards level to arm.',
  };
  $('modeNote').textContent = !r ? 'Waiting for the device…' : (notes[mode] || '');
}

function setDevice(online, label) {
  deviceOnline = online;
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

// Used by the button and by voice. ms is optional (else the device's saved length).
async function sendPulse(ms) {
  if (deviceState && deviceState.mode !== 'trigger') {
    return { ok: false, reason: `the device is in ${deviceState.mode} mode` };
  }
  $('pulseNote').textContent = 'Sent…';
  const e = await sendCommand('pulse', ms ? { ms } : {});
  $('pulseNote').textContent = e.ok ? 'Light pulsed.' : 'Refused: ' + e.reason;
  return e;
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
      if (data.event === 'pulse' && data.source !== 'phone') {
        log(`light ${data.ok ? 'fired' : 'refused (' + data.reason + ')'} by ${data.source}`);
      } else if (data.event === 'pulse') {
        log(data.ok ? 'light pulsed' : 'pulse refused: ' + data.reason);
      }
    }
  });
}

// ---------- controls ----------

document.querySelectorAll('#modes button').forEach((b) => {
  b.addEventListener('click', () => setMode(b.dataset.mode));
});

$('pulse').addEventListener('click', () => sendPulse());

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
