// Voice control: tap the mic and say a command.
// Uses the browser's built-in speech recognition (Google's service in Chrome on
// Android, Apple's in Safari on iPhone). Needs HTTPS and microphone permission.
// Relies on app.js: sendPulse, setMode, client, deviceOnline, deviceState,
// lastAccel, lastAccelAt, log, $.

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const SPEAK_KEY = 'puffer.speakReplies';
const SWITCH = '\\b(switch|change|go|set|put)\\b.*';

// First match wins. Mode changes come first, then questions, then the light
// ("is the light online?" should report status, not flash).
// To add a command (e.g. one that calls an external API), add an entry here.
const COMMANDS = [
  { name: 'idle', match: /\b(idle|standby|disarm)\b|\bstop\b/, run: (r) => cmdMode(r, 'idle') },
  { name: 'trigger mode', match: new RegExp(`\\b(trigger|manual) mode\\b|${SWITCH}\\b(trigger|manual)\\b`), run: (r) => cmdMode(r, 'trigger') },
  { name: 'tilt mode', match: new RegExp(`\\btilt mode\\b|${SWITCH}\\btilt\\b`), run: (r) => cmdMode(r, 'tilt') },
  { name: 'status', match: /\b(status|online|offline|connected|what mode)/, run: cmdStatus },
  { name: 'tilt', match: /\b(tilt|angle|level|sensor|reading)/, run: cmdTilt },
  { name: 'light', match: /\b(light|flash|puls|blink|puff|trigger)/, run: cmdPulse },
];

// ---------- commands ----------

function cmdStatus(reply) {
  const broker = client && client.connected;
  if (!broker) return reply('Not connected to the broker.');
  if (!deviceOnline) return reply('Connected, but the device is offline.');
  reply(`The device is online, in ${deviceState ? deviceState.mode : 'an unknown'} mode.`);
}

function cmdTilt(reply) {
  if (!lastAccel || Date.now() - lastAccelAt > 3000) {
    return reply('No tilt readings right now.');
  }
  const now = Math.round(lastAccel.tilt);
  const limit = deviceState ? ` It fires past ${Math.round(deviceState.tiltDeg)}.` : '';
  reply(`${now} degrees from level.${limit}`);
}

async function cmdMode(reply, mode) {
  const e = await setMode(mode);
  reply(e.ok ? `${mode[0].toUpperCase() + mode.slice(1)} mode.` : `Couldn't switch, ${e.reason}.`);
}

async function cmdPulse(reply) {
  reply('Flashing the light.', false);
  const e = await sendPulse();
  reply(e.ok ? 'Done.' : `Can't, ${e.reason}.`);
}

// ---------- replies ----------

function speakEnabled() {
  return localStorage.getItem(SPEAK_KEY) !== 'off';
}

function reply(text, speak = true) {
  $('reply').textContent = text;
  log('voice: ' + text);
  if (speak && speakEnabled() && 'speechSynthesis' in window) {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = navigator.language || 'en-US';
    speechSynthesis.speak(u);
  }
}

function handleTranscripts(transcripts) {
  // Try each alternative the recogniser offered, best first.
  for (const t of transcripts) {
    const said = t.toLowerCase();
    const cmd = COMMANDS.find((c) => c.match.test(said));
    if (cmd) {
      $('heard').textContent = '“' + t.trim() + '”';
      cmd.run(reply);
      return;
    }
  }
  $('heard').textContent = '“' + (transcripts[0] || '').trim() + '”';
  reply('Didn\'t catch a command. Try "flash the light", "what\'s the tilt" or "status".');
}

// ---------- microphone ----------

let rec = null;

function setListening(on) {
  const mic = $('mic');
  mic.classList.toggle('listening', on);
  mic.querySelector('span').textContent = on ? 'Listening… tap to stop' : 'Tap and speak';
}

function startListening() {
  if ('speechSynthesis' in window) speechSynthesis.cancel();   // don't hear ourselves
  rec = new Recognition();
  rec.lang = navigator.language || 'en-US';
  rec.interimResults = true;
  rec.continuous = false;
  rec.maxAlternatives = 3;

  rec.onresult = (ev) => {
    let interim = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const result = ev.results[i];
      if (result.isFinal) {
        handleTranscripts(Array.from(result, (alt) => alt.transcript));
      } else {
        interim += result[0].transcript;
      }
    }
    if (interim) $('heard').textContent = interim + '…';
  };

  rec.onerror = (ev) => {
    const messages = {
      'not-allowed': 'Microphone blocked. Allow it for this site in the browser settings.',
      'service-not-allowed': 'Speech service not allowed in this browser.',
      'no-speech': "Didn't hear anything.",
      'audio-capture': 'No microphone found.',
      'network': "Couldn't reach the speech service. Check the phone's internet.",
    };
    if (ev.error !== 'aborted') reply(messages[ev.error] || 'Speech error: ' + ev.error, false);
  };

  rec.onend = () => {
    rec = null;
    setListening(false);
  };

  $('heard').textContent = '';
  $('reply').textContent = '';
  rec.start();
  setListening(true);
}

// ---------- start ----------

if (!Recognition) {
  $('mic').hidden = true;
  $('voiceNote').textContent =
    'Speech recognition is not available in this browser. Use Chrome on Android or Safari on iPhone.';
} else {
  $('mic').addEventListener('click', () => {
    if (rec) rec.stop();
    else startListening();
  });
}

$('speakReplies').checked = speakEnabled();
$('speakReplies').addEventListener('change', (e) => {
  localStorage.setItem(SPEAK_KEY, e.target.checked ? 'on' : 'off');
});
