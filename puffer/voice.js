// Voice control: tap the mic and say a command.
// Uses the browser's built-in speech recognition (Google's service in Chrome on
// Android, Apple's in Safari on iPhone). Needs HTTPS and microphone permission.
// Relies on app.js: sendPulse, pulseResultListeners, lastAccel, lastAccelAt,
// client, deviceOnline, log, $.

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const SPEAK_KEY = 'puffer.speakReplies';

// First match wins, so questions come before the light command
// ("is the light online?" should report status, not flash).
// To add a command (e.g. one that calls an external API), add an entry here.
const COMMANDS = [
  { name: 'status', match: /\b(status|online|offline|connected)/, run: cmdStatus },
  { name: 'tilt', match: /\b(tilt|angle|level|sensor|reading)/, run: cmdTilt },
  { name: 'light', match: /\b(light|flash|puls|blink|puff)/, run: cmdPulse },
];

// ---------- commands ----------

function cmdStatus(reply) {
  const broker = client && client.connected;
  if (!broker) return reply('Not connected to the broker.');
  reply(deviceOnline ? 'The device is online.' : 'Connected, but the device is offline.');
}

function cmdTilt(reply) {
  if (!lastAccel || Date.now() - lastAccelAt > 3000) {
    return reply('No tilt readings right now.');
  }
  const { x, y, z } = lastAccel;
  const mag = Math.hypot(x, y, z) || 1;
  const deg = (r) => Math.round(r * 180 / Math.PI);
  const tilt = deg(Math.acos(Math.max(-1, Math.min(1, z / mag))));
  const pitch = deg(Math.atan2(-x, Math.hypot(y, z)));
  const roll = deg(Math.atan2(y, z));
  reply(`Tilted ${tilt} degrees from flat. Pitch ${pitch}, roll ${roll}.`);
}

function cmdPulse(reply) {
  const problem = sendPulse();
  if (problem) return reply("Can't, " + problem + '.');
  reply('Flashing the light.', false);
  const once = (e) => {
    pulseResultListeners.splice(pulseResultListeners.indexOf(once), 1);
    reply(e.ok ? 'Done.' : 'Refused, ' + (e.reason || 'unknown reason') + '.');
  };
  pulseResultListeners.push(once);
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
