// Flow's figure, the suspension: a voice inside the choir (alto, tenor or
// bass) holds its old note into the new chord and falls a step to its own
// note a moment later, on its own, the way Bach's voices keep moving between
// chords. The melody is never held back, so the chord still answers the
// press at once. Only figures that need nothing but the chord before and the
// chord now are possible live, and only those that pass the engine's own
// ornament checker (checkSurface) are used. That checker allows a dissonance
// on the beat only if it was held over from the chord before.
//
// An earlier version had lead-in figures too (anticipations, passing and
// neighbour notes), each on a pad of its own, pressed and then lifted. In
// play they read as a bounce, and a lead-in needs the next chord before it is
// played; they're in this repo's history (660d6ad).
//
// In the checker's terms each chord is two eighths (on the beat, off the
// beat): a suspension takes the new chord's on-beat. surfaceOf() writes that
// out so the figures can be checked.

import { checkSurface } from '../vendor/choral-counterpoint/engine.js';

const mod12 = x => ((x % 12) + 12) % 12;
const VOICES = ['s', 'a', 't', 'b'];

// The voices of `voices` that can suspend, alto first, then tenor, bass: each
// falls a step into the new chord, holds a note that isn't in it, and makes
// one of the four suspensions of the textbooks, 4–3, 7–6 and 9–8 over the
// bass or 2–3 in it. Other holds (a 6–5, a bass held under nothing a step
// away) sound like a voice arriving late, not a suspension. None after a
// cadence: the next chord starts a phrase.
const CLASSIC = new Set(['4–3', '7–6', '9–8', '2–3']);
export function suspendable(prev, chord, voices = ['a', 't', 'b']) {
  if (!prev || prev.cadence) return [];
  const pcs = new Set([chord.s, chord.a, chord.t, chord.b].map(mod12));
  return voices.filter(v => v !== 's' && (prev[v] - chord[v] === 1 || prev[v] - chord[v] === 2)
    && !pcs.has(mod12(prev[v])) && CLASSIC.has(suspensionName(held(prev, v), chord)));
}
const held = (prev, v) => ({ type: 'suspension', voice: v, pitch: prev[v] });

// Every voice of `voices` that can suspend, together, as long as the
// engine's ornament checker finds nothing the holds add (voices held a fifth
// or an octave apart would fall into parallels): each voice in turn joins if
// the checker still agrees, so a clash drops the later voice, not the change.
// [] if none can.
export function suspensions(prev, chord, voices = ['a', 't', 'b']) {
  const order = suspendable(prev, chord, voices);
  if (order.length <= 1) return order.map(v => held(prev, v));
  const { figures, ...bare } = chord;
  const check = figs => checkFigures([prev, { ...bare, figures: figs }], chord.tonicPc, chord.mode, []).V;
  const plain = check([]);
  let chosen = [];
  for (const v of order) {
    const next = [...chosen, held(prev, v)];
    const left = [...plain];
    if (check(next).every(m => { const k = left.indexOf(m); if (k < 0) return false; left.splice(k, 1); return true; })) chosen = next;
  }
  return chosen;
}

// A suspension's name as figured bass counts it: the held note over the bass,
// then the note it falls to (9–8, 7–6, 6–5, 4–3, 3–2 …). A held bass is
// named by the voice it clashes with, a step above it: 2–3. '' if the bass
// holds under nothing a step away.
const DEGREE = { 0: '8', 1: '9', 2: '9', 3: '3', 4: '3', 5: '4', 7: '5', 8: '6', 9: '6', 10: '7', 11: '7' };
export function suspensionName(f, chord) {
  if (f.voice === 'b')
    return ['s', 'a', 't'].some(v => [1, 2].includes(mod12(chord[v] - f.pitch))) ? '2–3' : '';
  const hold = mod12(f.pitch - chord.b), to = mod12(chord[f.voice] - chord.b);
  const h = hold === 6 ? (to === 5 ? '5' : '4') : DEGREE[hold];
  const t = to === 1 || to === 2 ? '2' : to === 6 ? (hold === 7 ? '4' : '5') : DEGREE[to];
  return `${h}–${t}`;
}

// The chords as the checker reads them: two eighths each, suspensions written in.
export function surfaceOf(chords) {
  const slots = chords.map(c => Object.fromEntries(VOICES.map(v => [v, [[c[v], 2]]])));
  chords.forEach((c, i) => {
    for (const f of c.figures ?? []) slots[i][f.voice] = [[f.pitch, 1], [c[f.voice], 1]];
  });
  const events = Object.fromEntries(VOICES.map(v => [v, slots.flatMap(sl => sl[v])]));
  const skel = Object.fromEntries(VOICES.map(v => [v, chords.map(c => c[v])]));
  return { events, skel };
}

// The engine's ornament checker over a single-key run of chords.
export function checkFigures(chords, tonicPc, mode, fermatas) {
  const { events, skel } = surfaceOf(chords);
  return checkSurface(events, skel, tonicPc, mode, fermatas);
}
