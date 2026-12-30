// Template for a new game (a sub-mode of the device's trigger mode, which the
// phone calls "Game mode").
//
// The ESP32 never knows which game is in use: in trigger mode it fires on any
// pulse from the phone, so a new game needs no firmware change.
//
// To add one:
//   1. Copy this file to games/<your-id>.js and fill it in.
//   2. Add <script src="games/<your-id>.js"></script> at the end of index.html.
//   3. Optional: add a card for it in index.html with data-panel="<your-id>" hidden.
//      It is shown only while your game is running.
//
// It appears as a button under "Game". Picking it puts the device in game
// (trigger) mode and calls start(api). stop() is called when another game is
// picked, the device leaves trigger mode, or the connection drops; undo
// everything start() set up (timers, listeners, open connections).
//
// api:
//   api.fire({ ms })   fire the light; ms optional (max 1000, else the saved length).
//                      Resolves {ok: true} or {ok: false, reason}. Never throws.
//   api.log(text)      write to the page log
//   api.device         {mode, pulseMs, tiltDeg, armed} from the device
//   api.tilt           latest {x, y, z, tilt} or null if no fresh reading
//   api.setMode(mode)  'idle' | 'trigger' | 'tilt'
//   api.level()        the device's current position becomes level (0 deg)
//
// With no device, api.fire() flashes the screen instead and resolves
// {ok: true, simulated: true}; api.tilt is null.
//
// Shared helpers (load before your game in index.html):
//   games/fx.js      PufferFX: sounds, buzz, keep the screen on
//   games/speech.js  PufferSpeech: continuous speech recognition
//
// Secret API keys must not go in these files (the page is public). Call your own
// small server-side function for anything that needs a key.

(() => {
  let api = null;
  let timer = null;

  registerGame({
    id: 'example',
    name: 'Example',

    start(a) {
      api = a;
      // Example: check something every 5 s and fire when it says so.
      timer = setInterval(async () => {
        const shouldFire = false;   // replace with your condition (fetch an API, etc.)
        if (shouldFire) await api.fire();
      }, 5000);
      api.log('started');
    },

    stop() {
      clearInterval(timer);
      timer = null;
      api = null;
    },
  });
})();
