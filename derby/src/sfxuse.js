// Which of the engine's recorded clip sets (src/sfx-bank.js, Monster Mayhem's) this game loads. The bank is Monster Mayhem's
// whole library: the monsters' roars, bites, swipes, leaps and breaths among it, which no car ever makes. Every clip loaded
// is fetched, then held decoded (48,000 samples a second, 4 bytes each: a 3-second clip is half a megabyte), so the game
// takes only the sets its cues can reach. A cue with none of its clips loaded falls back to its synth recipe (src/sfx.js),
// so a cue missed here still makes a sound, just a plainer one.
// The cues: what derby code asks for through sound() in main.js (grep "sound('"), the town's breaking (src/sim.js: crumble,
// collapse, creak, glass, boom, crackle), every army ('a.') and town ('c.') cue, and the screen's. Checked against bot rounds
// on every map with the mixer's counting on (derby/tools/cues.mjs, 2026-12-02).
const CUES = ['crumble', 'collapse', 'creak', 'glass', 'boom', 'crackle', 'whoosh', 'laser', 'thunder', 'meteor', 'charge', 'stomp', 'bite', 'level', 'unlock', 'deny'];
export function usedSets(bank, mixer) {
  const C = mixer.CUES || {}, L = mixer.LAYERS || {}, want = new Set();
  const cues = [...CUES, ...Object.keys(C).filter((k) => /^[ac]\./.test(k))];
  for (const cue of cues) {
    if (bank['m_' + cue]) { want.add('m_' + cue); continue; }   // a take picked on the sound board plays in place of the rest
    if (C[cue] && C[cue].clip) want.add(C[cue].clip);
    for (const l of L[cue] || []) want.add(l.clip);
  }
  const out = {};
  for (const k of Object.keys(bank)) if (want.has(k)) out[k] = bank[k];
  return out;
}
