// Shared speech listening for games. Keeps the browser's recogniser running
// (it stops by itself every so often) until stop() is called.
//
//   const l = PufferSpeech.listen({
//     onStart()          the microphone is live
//     onFinal(text)      a finished phrase (Android's repeats removed)
//     onInterim(text)    words so far of the phrase being spoken
//     onError(message)   something the players should see
//   });
//   l.stop();
//
// PufferSpeech.available is false where the browser has no speech recognition.

window.PufferSpeech = (() => {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const norm = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim();

  function listen(h) {
    let rec = null;
    let wanted = true;
    let started = false;
    let quickEnds = 0;

    function open() {
      const r = new Recognition();
      r.lang = navigator.language || 'en-US';
      r.continuous = true;
      r.interimResults = true;
      r.maxAlternatives = 1;
      const openedAt = Date.now();
      let sessionText = '';   // Android repeats earlier finals at the start of later ones

      r.onaudiostart = () => { if (!started) { started = true; h.onStart && h.onStart(); } };
      r.onresult = (ev) => {
        if (rec !== r) return;
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const res = ev.results[i];
          if (!res.isFinal) { interim += res[0].transcript; continue; }
          const full = norm(res[0].transcript);
          let text = full;
          if (sessionText && full.startsWith(sessionText)) text = full.slice(sessionText.length).trim();
          sessionText = full;
          if (text && h.onFinal) h.onFinal(text);
        }
        if (interim.trim() && h.onInterim) h.onInterim(norm(interim));
      };
      r.onerror = (ev) => {
        if (ev.error === 'no-speech' || ev.error === 'aborted') return;
        const msg = {
          'not-allowed': 'Microphone blocked. Allow it for this site in the browser settings.',
          'service-not-allowed': 'Speech recognition is not allowed in this browser.',
          'audio-capture': 'No microphone found.',
          network: "Can't reach the speech service. Check the phone's internet.",
        }[ev.error] || 'Speech error: ' + ev.error;
        if (['not-allowed', 'service-not-allowed', 'audio-capture'].includes(ev.error)) wanted = false;
        if (h.onError) h.onError(msg);
      };
      r.onend = () => {
        if (rec !== r) return;
        rec = null;
        if (!wanted) return;
        quickEnds = Date.now() - openedAt < 1000 ? quickEnds + 1 : 0;
        if (quickEnds >= 5) {
          wanted = false;
          if (h.onError) h.onError('Speech recognition keeps stopping.');
          return;
        }
        setTimeout(() => { if (wanted && !rec) open(); }, 100 + quickEnds * 300);
      };
      rec = r;
      try { r.start(); } catch (err) { rec = null; if (h.onError) h.onError('Could not start listening: ' + err.message); }
    }

    open();
    return {
      stop() {
        wanted = false;
        if (rec) { const r = rec; rec = null; r.abort(); }
      },
    };
  }

  return { available: Boolean(Recognition), listen };
})();
