// Game: Double down. Blackjack against a robot dealer whose cards stay hidden.
//
// Each round the dealer gets two cards, one face up. The dealer's whole hand is
// settled at the start (with "draws to 17" on, it keeps drawing until 17 or
// more, standing on soft 17), so it doesn't depend on the players. Each player
// in turn gets two cards and picks Double down (exactly one more card) or
// Stand. Bust, or losing to the dealer (a tie goes to the player), fires the
// light, without showing the dealer's cards. "Reveal cards" ends the round and
// shows everything. A fresh deck every round.

(() => {
  const FX = window.PufferFX;
  const C = window.PufferCards;
  const SETTINGS_KEY = 'puffer.game.double';

  let api = null;
  let deck = [];
  let dealer = [];
  let players = [];        // this round: {n, cards, result: 'safe'|'lights', why}
  let current = null;
  let phase = 'setup';     // setup | wait | hand | result | end

  function show(which) {
    for (const id of ['ddSetup', 'ddWait', 'ddHand', 'ddEnd']) $(id).hidden = id !== which;
    $('ddDealer').hidden = which === 'ddSetup';
  }

  function cardsInto(id, cards, hideFrom = cards.length) {
    $(id).innerHTML = '';
    cards.forEach((c, i) => $(id).append(C.el(c, { back: i >= hideFrom })));
  }

  // Draws a card; if the deck runs out (lots of players), a fresh deck
  // without the cards already out this round, or once nearly every card is
  // out, a whole second deck (like a casino shoe).
  function draw() {
    if (!deck.length) {
      const out = new Set([...dealer, ...players.flatMap((p) => p.cards)].map(C.label));
      deck = C.deck().filter((c) => !out.has(C.label(c)));
      if (deck.length < 10) deck = C.deck();
    }
    return deck.pop();
  }

  function newRound() {
    FX.unlock();
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ to17: $('ddTo17').checked }));
    deck = C.deck();
    players = [];
    dealer = [draw(), draw()];
    if ($('ddTo17').checked) while (C.blackjack(dealer).total < 17) dealer.push(draw());
    cardsInto('ddDealerCards', dealer.slice(0, 2), 1);   // up card and one face down, however many it drew
    $('ddDealerNote').textContent = 'Dealer';
    FX.awake(true);
    waitScreen();
  }

  function waitScreen() {
    phase = 'wait';
    $('ddWho').textContent = `Player ${players.length + 1}, take the phone`;
    show('ddWait');
  }

  function dealMe() {
    current = { n: players.length + 1, cards: [draw(), draw()] };
    players.push(current);
    phase = 'hand';
    $('ddHandWho').textContent = `Player ${current.n}`;
    $('ddChoice').hidden = false;
    $('ddAfter').hidden = true;
    $('ddResult').textContent = '';
    $('ddResult').className = 'big-msg';
    $('ddLight').textContent = '';
    showHand();
    show('ddHand');
  }

  function showHand() {
    cardsInto('ddCards', current.cards);
    const b = C.blackjack(current.cards);
    $('ddTotal').textContent = b.natural ? 'Blackjack! 21' : `${b.soft && !b.bust ? 'Soft ' : ''}${b.total}${b.bust ? ', bust' : ''}`;
  }

  // Did this hand beat the dealer? {safe, why}
  function judge(cards) {
    const p = C.blackjack(cards);
    const d = C.blackjack(dealer);
    if (p.bust) return { safe: false, why: `Bust with ${p.total}.` };
    if (d.bust) return { safe: true, why: 'You beat the dealer.' };
    if (p.natural && !d.natural) return { safe: true, why: 'Blackjack beats the dealer.' };
    if (d.natural && !p.natural) return { safe: false, why: 'The dealer has blackjack.' };
    if (p.total > d.total) return { safe: true, why: 'You beat the dealer.' };
    if (p.total === d.total) return { safe: true, why: 'You tied the dealer: a tie goes to you.' };
    return { safe: false, why: "You didn't beat the dealer." };
  }

  async function decide(double) {
    if (phase !== 'hand') return;
    phase = 'result';
    if (double) current.cards.push(draw());
    current.double = double;
    showHand();
    const r = judge(current.cards);
    current.result = r.safe ? 'safe' : 'lights';
    current.why = r.why;
    $('ddChoice').hidden = true;
    $('ddAfter').hidden = false;
    $('ddResult').textContent = r.safe ? 'Safe!' : 'LIGHTS!';
    $('ddResult').className = 'big-msg ' + (r.safe ? 'good' : 'bad');
    $('ddLight').textContent = r.why;
    if (r.safe) { FX.good(); return; }
    FX.bang();
    const e = await api.fire();
    if (e.simulated) $('ddLight').textContent = r.why + ' (No device: the screen flashed.)';
    else if (!e.ok) $('ddLight').textContent = r.why + ` (The light didn't fire: ${e.reason}.)`;
  }

  function reveal() {
    phase = 'end';
    cardsInto('ddDealerCards', dealer);
    const d = C.blackjack(dealer);
    $('ddDealerNote').textContent = `Dealer: ${d.natural ? 'blackjack' : d.total}${d.bust ? ', bust' : ''}`;
    $('ddList').innerHTML = '';
    for (const p of players.filter((x) => x.result)) {
      const li = document.createElement('li');
      const b = C.blackjack(p.cards);
      li.textContent = `Player ${p.n}: ${p.cards.map(C.label).join(' ')} = ${b.total}${p.double ? ' (doubled)' : ''}, ${p.result === 'safe' ? 'safe' : 'lights'}`;
      li.className = p.result === 'safe' ? 'good' : 'bad';
      $('ddList').append(li);
    }
    if (!$('ddList').children.length) $('ddList').innerHTML = '<li>No one played this round.</li>';
    show('ddEnd');
  }

  function stopGame() {
    phase = 'setup';
    FX.awake(false);
    show('ddSetup');
  }

  try { $('ddTo17').checked = (JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}).to17 !== false; } catch { $('ddTo17').checked = true; }
  $('ddDeal').addEventListener('click', () => { if (api) newRound(); });
  $('ddDealMe').addEventListener('click', () => { if (api && phase === 'wait') dealMe(); });
  $('ddDouble').addEventListener('click', () => decide(true));
  $('ddStand').addEventListener('click', () => decide(false));
  $('ddNext').addEventListener('click', () => { if (phase === 'result') waitScreen(); });
  $('ddReveal').addEventListener('click', reveal);
  $('ddReveal2').addEventListener('click', reveal);
  $('ddNew').addEventListener('click', () => { if (api) newRound(); });

  registerGame({
    id: 'double',
    name: 'Double down',
    start(a) { api = a; stopGame(); },
    stop() { stopGame(); api = null; },
  });
})();
