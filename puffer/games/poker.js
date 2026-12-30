// Game: Poker hotseat. Five-card draw where the phone knows who has the best
// hand and nobody else does.
//
// Deal: the phone goes round; each player privately sees 5 cards, taps the
// ones to swap (0-5), sees the final hand, hides it and passes on.
// Betting, starting from this round's starter (random in round 1, then the
// next player each round):
//   Round 1, everyone once: Stay in or Fold.
//   Round 2, everyone still in: All in or Fold.
// "Best hand" = best among players still in (ties count as best for all of them).
// Fold the best hand: light, out. Fold anything else: safely out.
// All in without the best hand: light, out. All in with it: a winner.
// Round 1 results show straight away. Round 2 choices stay secret until
// everyone still in has chosen (otherwise a light, or no light, would tell
// the next player who has the best hand); then the light flashes if anyone
// got it wrong, and everyone who went all in with the best hand wins.

(() => {
  const FX = window.PufferFX;
  const C = window.PufferCards;
  const SETTINGS_KEY = 'puffer.game.poker';
  const MIN = 2, MAX = 8;

  let api = null;
  let n = 3;
  let deck = [];
  let discards = [];
  let hands = [];
  let status = [];         // per player: 'in' | 'allin' (with the best hand) | 'folded' (safe) | 'out' (lights)
  let why = [];            // per player: why they got the lights
  let chosen = new Set();  // round 2: who has chosen (shown only as "chosen" until the end)
  let starter = -1;
  let dealIdx = 0;
  let selected = new Set();
  let swapped = false;
  let stage = 1;
  let order = [];
  let turn = 0;            // index into order
  let phase = 'setup';     // setup | pass | deal | bet | end

  const name = (i) => `Player ${i + 1}`;

  function show(which) {
    for (const id of ['pkSetup', 'pkPass', 'pkDeal', 'pkBet', 'pkEnd']) $(id).hidden = id !== which;
  }

  function draw() {
    if (!deck.length) {   // out of cards: shuffle the swapped-out ones back in
      deck = discards;
      discards = [];
      for (let i = deck.length - 1; i > 0; i--) {
        const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
    }
    return deck.pop();
  }

  // ---------- setup ----------

  function showCount() {
    $('pkCount').textContent = n;
    $('pkLess').disabled = n <= MIN;
    $('pkMore').disabled = n >= MAX;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ n }));
  }

  // ---------- deal ----------

  function newRound(first) {
    FX.unlock();
    FX.awake(true);
    deck = C.deck();
    discards = [];
    hands = Array.from({ length: n }, () => [draw(), draw(), draw(), draw(), draw()]);
    status = Array(n).fill('in');
    why = Array(n).fill('');
    chosen = new Set();
    starter = first ? crypto.getRandomValues(new Uint32Array(1))[0] % n : (starter + 1) % n;
    dealIdx = 0;
    passScreen();
  }

  function passScreen() {
    phase = 'pass';
    $('pkPassWho').textContent = `Pass the phone to ${name(dealIdx)}`;
    $('pkPassNote').textContent = 'Only you look. Tap when nobody else can see.';
    show('pkPass');
  }

  function dealScreen() {
    phase = 'deal';
    selected = new Set();
    swapped = false;
    $('pkDealWho').textContent = `${name(dealIdx)}'s cards`;
    renderDeal();
    show('pkDeal');
  }

  function renderDeal() {
    const hand = hands[dealIdx];
    $('pkCards').innerHTML = '';
    hand.forEach((c, i) => {
      const e = C.el(c, { selected: selected.has(i) });
      if (!swapped) e.addEventListener('click', () => toggle(i));
      $('pkCards').append(e);
    });
    $('pkHandName').textContent = swapped ? C.poker(hand).name : '';
    $('pkDealHint').textContent = swapped ? 'Your final hand. Remember it!' : 'Tap the cards you want to swap.';
    $('pkTrade').hidden = swapped;
    $('pkTrade').textContent = selected.size ? `Swap ${selected.size}` : 'Keep all 5';
    $('pkHide').hidden = !swapped;
  }

  function toggle(i) {
    if (swapped) return;
    if (selected.has(i)) selected.delete(i); else selected.add(i);
    renderDeal();
  }

  function trade() {
    if (swapped) return;
    const hand = hands[dealIdx];
    for (const i of selected) { discards.push(hand[i]); hand[i] = draw(); }
    swapped = true;
    selected = new Set();
    renderDeal();
  }

  function hideAndPass() {
    dealIdx++;
    if (dealIdx < n) passScreen();
    else startBetting();
  }

  // ---------- betting ----------

  function bestSet() {
    const live = status.map((s, i) => (s === 'in' || s === 'allin' ? i : -1)).filter((i) => i >= 0);
    if (!live.length) return new Set();
    const scores = live.map((i) => ({ i, s: C.poker(hands[i]).score }));
    const top = scores.reduce((a, b) => (C.cmp(b.s, a.s) > 0 ? b : a)).s;
    return new Set(scores.filter((x) => C.cmp(x.s, top) === 0).map((x) => x.i));
  }

  function startBetting() {
    stage = 1;
    order = Array.from({ length: n }, (_, k) => (starter + k) % n);
    turn = 0;
    $('pkMsg').textContent = `${name(starter)} starts.`;
    $('pkMsg').className = 'center';
    betScreen();
  }

  function betScreen() {
    phase = 'bet';
    const i = order[turn];
    $('pkTurn').textContent = stage === 1 ? `${name(i)}: stay in or fold?` : `${name(i)}: all in or fold?`;
    $('pkGo').textContent = stage === 1 ? 'Stay in' : 'All in';
    $('pkPeekCards').hidden = true;
    $('pkPeek').textContent = 'Peek at my cards';
    renderStatus();
    show('pkBet');
  }

  function renderStatus() {
    $('pkStatus').innerHTML = '';
    status.forEach((s, i) => {
      const li = document.createElement('li');
      const shown = chosen.has(i) ? 'chosen' : s;
      li.textContent = `${name(i)}: ${shown}`;
      li.className = shown;
      $('pkStatus').append(li);
    });
  }

  function peek() {
    const i = order[turn];
    const open = $('pkPeekCards').hidden;
    $('pkPeekCards').innerHTML = '';
    if (open) {
      hands[i].forEach((c) => $('pkPeekCards').append(C.el(c)));
      const line = document.createElement('div');
      line.className = 'hint center';
      line.textContent = C.poker(hands[i]).name;
      $('pkPeekCards').append(line);
    }
    $('pkPeekCards').hidden = !open;
    $('pkPeek').textContent = open ? 'Hide my cards' : 'Peek at my cards';
  }

  async function lights(msg) {
    $('pkMsg').textContent = msg;
    $('pkMsg').className = 'center bad';
    FX.bang();
    const e = await api.fire();
    if (e.simulated) $('pkMsg').textContent = msg + ' (No device: the screen flashed.)';
    else if (!e.ok) $('pkMsg').textContent = msg + ` (The light didn't fire: ${e.reason}.)`;
  }

  function say(msg) {
    $('pkMsg').textContent = msg;
    $('pkMsg').className = 'center';
  }

  function act(goIn) {
    if (phase !== 'bet') return;
    const i = order[turn];
    const best = bestSet().has(i);
    if (stage === 2) {
      // Settled now (so the best hand moves on if it folds), told nobody until the end.
      if (goIn) status[i] = best ? 'allin' : 'out';
      else status[i] = best ? 'out' : 'folded';
      if (status[i] === 'out') why[i] = goIn ? 'all in without the best hand' : 'folded the best hand';
      chosen.add(i);
      say(`${name(i)} has chosen. Pass the phone.`);
      FX.click();
    } else if (!goIn) {
      status[i] = best ? 'out' : 'folded';
      if (best) { why[i] = 'folded the best hand'; lights(`${name(i)} folded the best hand!`); } else { say(`${name(i)} folded.`); FX.click(); }
    } else {
      say(`${name(i)} stays in.`);
      FX.click();
    }
    advance();
  }

  function advance() {
    turn++;
    if (stage === 1 && turn >= order.length) {
      stage = 2;
      order = order.filter((i) => status[i] === 'in');
      turn = 0;
    }
    while (turn < order.length && status[order[turn]] !== 'in') turn++;
    if (turn >= order.length) return endRound();
    betScreen();
  }

  async function endRound() {
    phase = 'end';
    const winners = status.map((s, i) => (s === 'allin' ? i : -1)).filter((i) => i >= 0);
    const list = (ids) => ids.map(name).join(ids.length > 2 ? ', ' : ' and ').replace(/, ([^,]*)$/, ' and $1');
    $('pkEndMsg').textContent = winners.length
      ? `${list(winners)} went all in with the best hand and ${winners.length > 1 ? 'win' : 'wins'}!`
      : 'Nobody won this round.';
    $('pkEndMsg').className = 'big-msg ' + (winners.length ? 'good' : '');
    const wrong = [...chosen].filter((i) => status[i] === 'out');
    $('pkEndLights').textContent = wrong.length ? 'Lights: ' + wrong.map((i) => `${name(i)} (${why[i]})`).join(', ') + '.' : '';
    chosen = new Set();
    // Show every hand, best first.
    const all = hands.map((h, i) => ({ i, h, p: C.poker(h) })).sort((a, b) => C.cmp(b.p.score, a.p.score));
    $('pkHands').innerHTML = '';
    for (const x of all) {
      const li = document.createElement('li');
      const row = document.createElement('div');
      row.className = 'cards';
      x.h.forEach((c) => row.append(C.el(c)));
      const label = document.createElement('div');
      const s = status[x.i];
      label.textContent = `${name(x.i)}: ${x.p.name}, ${s === 'allin' ? 'all in, winner' : s === 'out' ? 'lights: ' + why[x.i] : s}`;
      li.append(label, row);
      $('pkHands').append(li);
    }
    $('pkNextStarter').textContent = `Next round starts with ${name((starter + 1) % n)}.`;
    show('pkEnd');
    if (!wrong.length) { if (winners.length) FX.good(); return; }
    FX.bang();
    const e = await api.fire();
    if (e.simulated) $('pkEndLights').textContent += ' (No device: the screen flashed.)';
    else if (!e.ok) $('pkEndLights').textContent += ` (The light didn't fire: ${e.reason}.)`;
  }

  function stopGame() {
    phase = 'setup';
    FX.awake(false);
    show('pkSetup');
  }

  // ---------- wiring ----------

  try { n = Math.min(MAX, Math.max(MIN, (JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}).n || 3)); } catch { n = 3; }
  showCount();
  $('pkLess').addEventListener('click', () => { n = Math.max(MIN, n - 1); showCount(); });
  $('pkMore').addEventListener('click', () => { n = Math.min(MAX, n + 1); showCount(); });
  $('pkStart').addEventListener('click', () => { if (api) newRound(true); });
  $('pkShow').addEventListener('click', () => { if (phase === 'pass') dealScreen(); });
  $('pkTrade').addEventListener('click', trade);
  $('pkHide').addEventListener('click', () => { if (phase === 'deal' && swapped) hideAndPass(); });
  $('pkGo').addEventListener('click', () => act(true));
  $('pkFold').addEventListener('click', () => act(false));
  $('pkPeek').addEventListener('click', peek);
  $('pkNext').addEventListener('click', () => { if (api) newRound(false); });
  $('pkQuit').addEventListener('click', stopGame);

  registerGame({
    id: 'poker',
    name: 'Poker',
    start(a) { api = a; stopGame(); },
    stop() { stopGame(); api = null; },
  });
})();
