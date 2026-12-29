// Game: Manual. Fire the light yourself, with the big button or by voice.
// Voice uses the browser's built-in speech recognition (Google's service in Chrome
// on Android, Apple's in Safari on iPhone). Needs HTTPS and microphone permission.
// Only active while the device is in game mode with "Manual" picked.

(() => {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const SPEAK_KEY = 'puffer.speakReplies';
  const SWITCH = '\\b(switch|change|go|set|put)\\b.*';

  let api = null;   // set while running
  let rec = null;   // current recognition session

  // First match wins: mode changes, then questions, then the light
  // ("is the light online?" should report status, not flash).
  // To add a voice command, add an entry here.
  const COMMANDS = [
    { match: /\b(idle|standby|disarm)\b|\bstop\b/, run: () => cmdMode('idle') },
    { match: new RegExp(`\\btilt mode\\b|${SWITCH}\\btilt\\b`), run: () => cmdMode('tilt') },
    { match: /\b(status|online|offline|connected|what mode)/, run: cmdStatus },
    { match: /\b(tilt|angle|level|sensor|reading)/, run: cmdTilt },
    { match: /\b(light|flash|puls|blink|puff|trigger|fire)/, run: cmdPulse },
  ];

  // ---------- commands ----------

  function cmdStatus() {
    const d = api.device;
    const mode = d ? (d.mode === 'trigger' ? 'game' : d.mode) : 'an unknown';
    reply(`The device is online, in ${mode} mode, playing manual.`);
  }

  function cmdTilt() {
    const t = api.tilt;
    if (!t) return reply('No tilt readings right now.');
    const limit = api.device ? ` Tilt mode fires past ${Math.round(api.device.tiltDeg)}.` : '';
    reply(`${Math.round(t.tilt)} degrees from level.${limit}`);
  }

  async function cmdMode(mode) {
    const e = await api.setMode(mode);   // leaving trigger mode stops voice; the reply still plays
    reply(e.ok ? `${mode[0].toUpperCase() + mode.slice(1)} mode.` : `Couldn't switch, ${e.reason}.`);
  }

  async function cmdPulse() {
    reply('Flashing the light.', false);
    const e = await api.fire();
    reply(e.simulated ? 'No device, so the screen flashed instead.' : e.ok ? 'Done.' : `Can't, ${e.reason}.`);
  }

  // ---------- replies ----------

  function speakEnabled() {
    return localStorage.getItem(SPEAK_KEY) !== 'off';
  }

  function reply(text, speak = true) {
    $('reply').textContent = text;
    log('manual: ' + text);
    if (speak && speakEnabled() && 'speechSynthesis' in window) {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = navigator.language || 'en-US';
      speechSynthesis.speak(u);
    }
  }

  function handleTranscripts(transcripts) {
    if (!api) return;
    // Try each alternative the recogniser offered, best first.
    for (const t of transcripts) {
      const cmd = COMMANDS.find((c) => c.match.test(t.toLowerCase()));
      if (cmd) {
        $('heard').textContent = '“' + t.trim() + '”';
        cmd.run();
        return;
      }
    }
    $('heard').textContent = '“' + (transcripts[0] || '').trim() + '”';
    reply('Didn\'t catch a command. Try "flash the light", "what\'s the tilt" or "status".');
  }

  // ---------- microphone ----------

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

  // ---------- setup ----------

  if (!Recognition) {
    $('mic').hidden = true;
    $('voiceNote').textContent =
      'Speech recognition is not available in this browser. Use Chrome on Android or Safari on iPhone.';
  } else {
    $('mic').addEventListener('click', () => {
      if (!api) return;
      if (rec) rec.stop();
      else startListening();
    });
  }

  $('speakReplies').checked = speakEnabled();
  $('speakReplies').addEventListener('change', (e) => {
    localStorage.setItem(SPEAK_KEY, e.target.checked ? 'on' : 'off');
  });

  // ---------- the button ----------

  $('pulse').addEventListener('click', async () => {
    if (!api) return;
    $('pulse').disabled = true;
    $('pulseNote').textContent = 'Sent…';
    const e = await api.fire();
    $('pulseNote').textContent = e.simulated ? 'No device: the screen flashed instead.'
      : e.ok ? 'Light pulsed.' : 'Refused: ' + e.reason;
    $('pulse').disabled = false;
  });

  registerGame({
    id: 'manual',
    name: 'Manual',
    start(a) {
      api = a;
      $('heard').textContent = '';
      $('reply').textContent = '';
      $('pulseNote').textContent = '';
    },
    stop() {
      api = null;
      if (rec) rec.abort();
    },
  });
})();
