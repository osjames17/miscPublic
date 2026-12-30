// Shared playing-card helpers for the card games.
//   PufferCards.deck()            a shuffled 52-card deck (fair shuffle, crypto random)
//   PufferCards.el(card, opts)    a DOM element showing a card (opts.back, opts.selected)
//   PufferCards.blackjack(cards)  {total, soft, bust, natural}
//   PufferCards.poker(cards)      {score: [...], name} for 5 cards; compare scores with cmp()
//   PufferCards.cmp(a, b)         >0 if score a beats b, 0 if equal
// A card is {rank: 2..14 (11 J, 12 Q, 13 K, 14 A), suit: 's'|'h'|'d'|'c'}.

window.PufferCards = (() => {
  const SUITS = ['s', 'h', 'd', 'c'];
  const SUIT_CHAR = { s: '♠', h: '♥', d: '♦', c: '♣' };
  const RANK_CHAR = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
  const RANK_NAME = { 2: 'twos', 3: 'threes', 4: 'fours', 5: 'fives', 6: 'sixes', 7: 'sevens', 8: 'eights',
    9: 'nines', 10: 'tens', 11: 'jacks', 12: 'queens', 13: 'kings', 14: 'aces' };

  const rand = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n;

  function deck() {
    const d = [];
    for (const suit of SUITS) for (let rank = 2; rank <= 14; rank++) d.push({ rank, suit });
    for (let i = d.length - 1; i > 0; i--) { const j = rand(i + 1); [d[i], d[j]] = [d[j], d[i]]; }
    return d;
  }

  const label = (c) => (RANK_CHAR[c.rank] || String(c.rank)) + SUIT_CHAR[c.suit];

  function el(card, opts = {}) {
    const e = document.createElement('span');
    e.className = 'pc' + (opts.back ? ' back' : '') + (!opts.back && (card.suit === 'h' || card.suit === 'd') ? ' red' : '')
      + (opts.selected ? ' selected' : '');
    e.textContent = opts.back ? '' : label(card);
    return e;
  }

  // ---------- blackjack ----------

  function blackjack(cards) {
    let total = 0, aces = 0;
    for (const c of cards) {
      if (c.rank === 14) { aces++; total += 11; } else total += Math.min(c.rank, 10);
    }
    while (total > 21 && aces) { total -= 10; aces--; }
    return { total, soft: aces > 0, bust: total > 21, natural: cards.length === 2 && total === 21 };
  }

  // ---------- poker (5 cards) ----------

  const CATEGORY = ['High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight', 'Flush',
    'Full house', 'Four of a kind', 'Straight flush'];

  function poker(cards) {
    const ranks = cards.map((c) => c.rank).sort((a, b) => b - a);
    const counts = new Map();
    for (const r of ranks) counts.set(r, (counts.get(r) || 0) + 1);
    // Ranks grouped by how many: biggest group first, then higher rank first.
    const groups = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
    const byGroup = groups.map((g) => g[0]);
    const flush = cards.every((c) => c.suit === cards[0].suit);
    const unique = [...counts.keys()].sort((a, b) => b - a);
    let straightHigh = 0;
    if (unique.length === 5) {
      if (unique[0] - unique[4] === 4) straightHigh = unique[0];
      else if (unique.join() === '14,5,4,3,2') straightHigh = 5;   // A-2-3-4-5, the ace plays low
    }
    let cat;
    if (straightHigh && flush) cat = 8;
    else if (groups[0][1] === 4) cat = 7;
    else if (groups[0][1] === 3 && groups[1][1] === 2) cat = 6;
    else if (flush) cat = 5;
    else if (straightHigh) cat = 4;
    else if (groups[0][1] === 3) cat = 3;
    else if (groups[0][1] === 2 && groups[1][1] === 2) cat = 2;
    else if (groups[0][1] === 2) cat = 1;
    else cat = 0;
    const tiebreak = straightHigh ? [straightHigh] : byGroup;
    let name = CATEGORY[cat];
    if (cat === 8 && straightHigh === 14) name = 'Royal flush';
    else if (cat === 7 || cat === 3 || cat === 1) name += ', ' + RANK_NAME[byGroup[0]];
    else if (cat === 2) name += ', ' + RANK_NAME[byGroup[0]] + ' and ' + RANK_NAME[byGroup[1]];
    else if (cat === 6) name += ', ' + RANK_NAME[byGroup[0]] + ' over ' + RANK_NAME[byGroup[1]];
    return { score: [cat, ...tiebreak], name };
  }

  function cmp(a, b) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const d = (a[i] || 0) - (b[i] || 0);
      if (d) return d;
    }
    return 0;
  }

  return { deck, el, label, blackjack, poker, cmp };
})();
