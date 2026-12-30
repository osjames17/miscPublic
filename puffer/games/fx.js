// Shared bits for games: sounds, buzz, keeping the screen on.
//   PufferFX.unlock()   call from a tap (Start button) so sounds can play
//   PufferFX.tick() / good() / buzzer() / click() / bang()
//   PufferFX.awake(true|false)   keep the screen on while a game runs

window.PufferFX = (() => {
  let audio = null;
  let wakeLock = null;
  let wantAwake = false;

  function unlock() {
    if (!audio) {
      try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { audio = null; }
    }
    if (audio && audio.state === 'suspended') audio.resume();
  }

  function beep(freq, ms, type = 'sine', gain = 0.15, delay = 0) {
    if (!audio) return;
    const t = audio.currentTime + delay / 1000;
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + ms / 1000);
    o.connect(g).connect(audio.destination);
    o.start(t);
    o.stop(t + ms / 1000);
  }

  const buzz = (pattern) => { if (navigator.vibrate) navigator.vibrate(pattern); };

  async function awake(on) {
    wantAwake = on;
    try {
      if (on && !wakeLock && navigator.wakeLock) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener('release', () => { wakeLock = null; });
      }
      if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
    } catch { /* not supported or refused: the screen may sleep */ }
  }
  // The browser drops the wake lock when the page is hidden; take it back.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && wantAwake) awake(true);
  });

  return {
    unlock,
    beep,
    awake,
    tick: () => beep(880, 70),
    good: () => { beep(660, 90); beep(990, 120, 'sine', 0.15, 90); },
    click: () => { beep(2000, 25, 'square', 0.12); buzz(30); },
    buzzer: () => { beep(140, 700, 'sawtooth', 0.25); buzz([300, 100, 300]); },
    bang: () => { beep(90, 900, 'sawtooth', 0.35); beep(60, 900, 'square', 0.2); buzz([500, 100, 500]); },
  };
})();
