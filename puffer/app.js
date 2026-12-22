// puffer phone page: talks to the ESP32 through EMQX Serverless over a secure websocket.
// Topics must match the puffer firmware (misc/puffer/firmware/src/main.cpp).

const TOPIC = {
  status: 'puffer/status',  // "online" / "offline", retained
  accel: 'puffer/accel',    // {"x":..,"y":..,"z":..} in g
  cmd: 'puffer/cmd',        // {"cmd":"pulse","t":<epoch ms>}, never retained
  event: 'puffer/event',    // {"event":"pulse","ok":true|false,"reason":".."}
};
const DEFAULT_WSS_PORT = 8084;  // EMQX Serverless secure websocket port (path /mqtt)
const STORE_KEY = 'puffer.settings';
const DATA_TIMEOUT_MS = 3000;

const $ = (id) => document.getElementById(id);
let client = null;
let deviceOnline = false;
let lastAccel = null;       // latest {x, y, z} in g
let lastAccelAt = 0;
let pulseTimer = null;
const pulseResultListeners = [];  // fn({ok, reason}) per pulse result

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

function refreshPulseButton() {
  const ready = client && client.connected && deviceOnline;
  $('pulse').disabled = !ready || pulseTimer !== null;
}

function setDevice(online, label) {
  deviceOnline = online;
  setPill('devicePill', label || (online ? 'device online' : 'device offline'), online ? 'on' : 'off');
  refreshPulseButton();
}

function showAxis(axis, g) {
  const clamped = Math.max(-2, Math.min(2, g));
  const pct = Math.abs(clamped) / 2 * 50;           // 2 g = half the bar
  const fill = $('bar' + axis);
  fill.style.width = pct + '%';
  fill.style.left = clamped >= 0 ? '50%' : (50 - pct) + '%';
  $('val' + axis).textContent = (g >= 0 ? '+' : '') + g.toFixed(2) + ' g';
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
    client.subscribe([TOPIC.status, TOPIC.accel, TOPIC.event]);
    refreshPulseButton();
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

    if (topic === TOPIC.status) {
      setDevice(text === 'online');
      log('device ' + text);
      return;
    }

    if (topic === TOPIC.accel) {
      try {
        const a = JSON.parse(text);
        showAxis('X', a.x); showAxis('Y', a.y); showAxis('Z', a.z);
        lastAccel = a;
        lastAccelAt = Date.now();
        if (!deviceOnline) setDevice(true);
      } catch { /* ignore a malformed reading */ }
      return;
    }

    if (topic === TOPIC.event) {
      let e;
      try { e = JSON.parse(text); } catch { return; }
      if (e.event !== 'pulse') return;
      clearTimeout(pulseTimer);
      pulseTimer = null;
      $('pulseNote').textContent = e.ok ? 'Light pulsed.' : 'Refused: ' + (e.reason || 'unknown');
      log(e.ok ? 'light pulsed' : 'pulse refused: ' + (e.reason || 'unknown'));
      [...pulseResultListeners].forEach((fn) => fn(e));
      refreshPulseButton();
    }
  });
}

// ---------- actions ----------

// Sends a pulse command. Returns null if sent, or why it couldn't be.
// The result arrives later on puffer/event and goes to pulseResultListeners.
function sendPulse() {
  if (!client || !client.connected) return 'not connected to the broker';
  if (!deviceOnline) return 'the device is offline';
  if (pulseTimer !== null) return 'still waiting on the last pulse';
  client.publish(TOPIC.cmd, JSON.stringify({ cmd: 'pulse', t: Date.now() }), { qos: 0, retain: false });
  $('pulseNote').textContent = 'Sent…';
  pulseTimer = setTimeout(() => {
    pulseTimer = null;
    $('pulseNote').textContent = 'No answer from the device.';
    [...pulseResultListeners].forEach((fn) => fn({ ok: false, reason: 'no answer from the device' }));
    refreshPulseButton();
  }, 4000);
  refreshPulseButton();
  return null;
}

$('pulse').addEventListener('click', () => {
  const problem = sendPulse();
  if (problem) $('pulseNote').textContent = 'Not sent: ' + problem;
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
  if (deviceOnline && lastAccelAt && Date.now() - lastAccelAt > DATA_TIMEOUT_MS) {
    $('accelNote').textContent = 'No readings for a few seconds. Device may be off, or the sensor is missing.';
  } else if (lastAccelAt) {
    $('accelNote').textContent = 'Flat on a table should read about Z = +1.00 g.';
  }
}, 1000);

// ---------- start ----------

const saved = loadSettings();
$('host').value = saved.host || '';
$('user').value = saved.user || '';
$('pass').value = saved.pass || '';
connect();
