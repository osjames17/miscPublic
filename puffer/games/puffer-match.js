// Answer matching for the Puffer game: turns what the speech recogniser heard
// into answers, and decides whether two answers are the same.
// No page code here, so it can be tested on its own.

window.PufferMatch = (() => {
  const FILLERS = new Set(['um', 'umm', 'uh', 'uhh', 'uhm', 'er', 'erm', 'ah', 'hmm', 'mm', 'mmm']);
  // Said before an answer: "I'll say...", "um, how about the...". Stripped from the start.
  const LEAD_INS = [
    'i say', 'ill say', 'i will say', 'i would say', 'id say', 'i choose', 'i pick', 'i got',
    'ive got', 'i have', 'my answer is', 'my answer', 'how about', 'what about', 'its', 'it is',
    'maybe', 'okay', 'ok', 'so', 'and', 'like', 'a', 'an', 'the', 'some', 'uh',
  ];
  // Chatter that is not an answer (free categories only; list categories ignore
  // anything not on the list anyway).
  const NOT_ANSWERS = new Set([
    'yes', 'yeah', 'yep', 'no', 'nope', 'what', 'oh', 'ooh', 'wait', 'hang on', 'go', 'pass',
    'your turn', 'my turn', 'ha', 'haha', 'hahaha', 'lol', 'oh no', 'oh my god', 'omg', 'come on',
    'hurry', 'hurry up', 'quick', 'next', 'me', 'you', 'i dont know', 'dont know', 'no idea',
    'idk', 'i cant think', 'shit', 'fuck', 'damn', 'oh shit', 'oh fuck', 'ready', 'start', 'stop',
    'okay', 'ok', 'um', 'uh', 'hmm', 'and', 'so', 'the', 'a',
  ]);

  // Lower case, no accents or punctuation, "&" as "and".
  function norm(s) {
    return String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/&/g, ' and ').replace(/['’`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  }

  // Plurals count as the same word: "apples" = "apple", "cherries" = "cherry",
  // "shoes" = "shoe". Not real English singulars, just a stem that both forms
  // share ("cherri", "sho"), applied the same way to every answer.
  function singular(w) {
    if (w.length <= 3) return w;
    if (w.endsWith('ies')) w = w.slice(0, -3) + 'i';
    else if (/(ches|shes|xes|sses|zes|oes)$/.test(w)) w = w.slice(0, -2);
    else if (/[^su]s$/.test(w)) w = w.slice(0, -1);
    if (w.length > 3 && w.endsWith('y')) w = w.slice(0, -1) + 'i';
    else if (w.length > 3 && w.endsWith('e')) w = w.slice(0, -1);
    return w;
  }

  // Words of a phrase, normalised but not stemmed. Spelled-out letters are
  // joined: "b m w" = "bmw".
  function rawWords(s) {
    const out = [];
    let afterLetter = false;
    for (const w of norm(s).split(' ').filter(Boolean)) {
      const letter = /^[b-hj-z]$/.test(w);   // single letters, not "a" or "i"
      if (letter && afterLetter) out[out.length - 1] += w;
      else out.push(w);
      afterLetter = letter;
    }
    return out;
  }

  // Words of a phrase, normalised and stemmed: what answers are compared on.
  function words(s) {
    return rawWords(s).map(singular);
  }

  const LEAD_IN_WORDS = LEAD_INS.map(words);
  const NOT_ANSWER_KEYS = new Set([...NOT_ANSWERS].map((p) => words(p).join(' ')));

  // Drops fillers anywhere and lead-ins at the start. Returns the indexes of
  // the words kept, so callers can use the stemmed or the unstemmed words.
  function answerPart(stems) {
    let keep = stems.map((_, i) => i).filter((i) => !FILLERS.has(stems[i]));
    for (let changed = true; changed && keep.length;) {
      changed = false;
      for (const p of LEAD_IN_WORDS) {
        if (p.length < keep.length && p.every((x, k) => stems[keep[k]] === x)) {
          keep = keep.slice(p.length);
          changed = true;
          break;
        }
      }
    }
    return keep;
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }

  // 1 = identical, 0 = nothing alike.
  function similarity(a, b) {
    const len = Math.max(a.length, b.length);
    return len ? 1 - levenshtein(a, b) / len : 1;
  }

  // ---------- list categories ----------

  // items: [name | [name, ...aliases]]. Returns an index for findInList().
  function buildIndex(items) {
    const names = [];
    const entries = [];
    const byFirst = new Map();
    items.forEach((it) => {
      const all = Array.isArray(it) ? it : [it];
      const ws0 = words(all[0]);
      if (!ws0.length) return;
      // The same answer from two sources (built-in + API) shares one id.
      const id = ws0.join(' ');
      if (!names.some((n) => n.id === id)) names.push({ id, name: all[0] });
      for (const n of all) {
        const w = words(n);
        if (!w.length) continue;
        const e = { id, w, flat: w.join('') };
        entries.push(e);
        if (!byFirst.has(w[0])) byFirst.set(w[0], []);
        byFirst.get(w[0]).push(e);
      }
    });
    const nameOf = new Map(names.map((n) => [n.id, n.name]));
    return { entries, byFirst, nameOf, size: names.length };
  }

  // Finds list answers in a transcript, in the order they were said. Usually
  // one; two if the next player answered before the recogniser finished.
  function findInList(index, transcript) {
    const w = words(transcript).filter((x) => !FILLERS.has(x));
    const found = [];
    for (let i = 0; i < w.length;) {
      let best = null;
      for (const e of index.byFirst.get(w[i]) || []) {
        if ((!best || e.w.length > best.w.length) && e.w.every((x, k) => w[i + k] === x)) best = e;
      }
      if (best) {
        if (found[found.length - 1] !== best.id) found.push(best.id);  // "toyota toyota" = once
        i += best.w.length;
      } else {
        i++;
      }
    }
    if (found.length) return found;

    // Nothing exact: allow a close spelling ("lamborgini") of the whole answer.
    const flat = answerPart(w).map((i) => w[i]).join('');
    if (flat.length < 5) return [];
    let bestE = null, bestS = 0;
    for (const e of index.entries) {
      if (Math.abs(e.flat.length - flat.length) > 3) continue;
      const s = similarity(flat, e.flat);
      if (s > bestS) { bestS = s; bestE = e; }
    }
    return bestE && bestS >= 0.8 ? [bestE.id] : [];
  }

  // ---------- free categories ----------

  // The answer in a transcript, or null if it's chatter ("um", "your turn").
  function freeAnswer(transcript) {
    const raw = rawWords(transcript);
    const stems = raw.map(singular);
    if (NOT_ANSWER_KEYS.has(stems.join(' '))) return null;
    const keep = answerPart(stems);
    const key = keep.map((i) => stems[i]).join(' ');
    if (!key || NOT_ANSWER_KEYS.has(key)) return null;
    return { key: key.replace(/ /g, ''), text: keep.map((i) => raw[i]).join(' ') };
  }

  // Two free answers are the same if they match after normalising, or are
  // spelled almost the same ("hamburger" / "hamburgers", "sausage sizzle" /
  // "sausage sizzel"). Different things that share words ("sausage" /
  // "sausage roll") are not; that needs an LLM.
  function sameFree(a, b) {
    if (a === b) return true;
    if (a.length < 5 || b.length < 5) return false;
    return similarity(a, b) >= 0.85;
  }

  return { norm, words, singular, similarity, buildIndex, findInList, freeAnswer, sameFree };
})();
