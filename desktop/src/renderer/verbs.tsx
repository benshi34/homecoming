// While an answer or a text is written (Ask, Query a Past You): a word that says nothing about it, then another. It's not
// read aloud: the line it's in says what's happening.

import { useEffect, useState } from 'react';
import { VERB_MS, verbs } from '../shared/yourself.ts';

export function Verbs() {
  const [deck] = useState(verbs);
  const [n, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((x) => x + 1), VERB_MS);
    return () => clearInterval(t);
  }, []);
  return <span className="verb" key={n} aria-hidden>{deck[n % deck.length]}…</span>;
}
