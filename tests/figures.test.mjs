import { test } from 'node:test';
import assert from 'node:assert/strict';
import { surfaceOf, suspensions, suspensionName } from '../choir/figures.js';
import { playedWithFlow } from '../tools/choir-eval.mjs';

const chord = (s, a, t, b, extra = {}) => ({ s, a, t, b, tonicPc: 0, mode: 'major', cadence: false, ...extra });

test('flow: only the four classic suspensions, in lit voices, never the melody', () => {
  const prev = chord(76, 72, 67, 48), g = chord(74, 71, 67, 43);       // C over C, then G: the alto's C held over G is a 4–3
  assert.deepEqual(suspensions(prev, g), [{ type: 'suspension', voice: 'a', pitch: 72 }]);
  assert.deepEqual(suspensions(prev, g, ['t', 'b']), []);               // the alto is unlit; the tenor stays, the bass leaps
  assert.deepEqual(suspensions(null, g), []);
  assert.deepEqual(suspensions({ ...prev, cadence: true }, g), []);     // a new phrase owes nothing
  assert.deepEqual(suspensions(chord(78, 72, 67, 48), chord(76, 71, 67, 48)), []);   // only the soprano would fall: never
  // both of these fall a step, but neither is a suspension: the tenor's E over
  // G7 is a 6–5, and the alto's G is in the new chord (a late voice, no clash)
  assert.deepEqual(suspensions(chord(72, 67, 64, 48), chord(71, 65, 62, 43)), []);
  // the hold is written into the surface the checker reads
  const { events } = surfaceOf([prev, { ...g, figures: suspensions(prev, g) }]);
  assert.deepEqual(events.a, [[72, 2], [72, 1], [71, 1]]);
});

test('flow: suspensions named as figured bass counts them', () => {
  const name = (pitch, voice, c) => suspensionName({ type: 'suspension', voice, pitch }, c);
  assert.equal(name(72, 'a', chord(76, 71, 67, 55)), '4–3');            // C over G, falling to B
  assert.equal(name(69, 'a', chord(76, 67, 64, 48)), '6–5');            // A over C, falling to G
  assert.equal(name(62, 't', chord(72, 67, 60, 48)), '9–8');            // D over C, falling to C
  assert.equal(name(71, 'a', chord(76, 69, 64, 60)), '7–6');          // B over C, falling to A
  assert.equal(name(50, 'b', chord(72, 67, 64, 48)), '2–3');            // D under E, falling to C
});

test('flow held on the tension ladder: a third of the changes suspend, some in two or three voices, none breaks a rule', () => {
  for (const voices of [['a', 't', 'b'], ['t'], ['a', 'b']]) {
    let changes = 0, fitted = 0, several = 0;
    for (let i = 1; i <= 150; i++) {
      const p = playedWithFlow(i, voices);
      assert.deepEqual(p.h.check().V.filter(v => !v.startsWith('s:')), [], `${voices} melody ${i}: chords`);
      assert.deepEqual(p.surface.V, [], `${voices} melody ${i}: suspensions`);
      for (const c of p.h.chords) for (const f of c.figures ?? [])
        assert.ok(voices.includes(f.voice), `${voices} melody ${i}: only lit voices hold (${f.voice})`);
      changes += p.stats.changes; fitted += p.stats.fitted;
      several += (p.together[2] || 0) + (p.together[3] || 0);
    }
    assert.ok(fitted / changes > (voices.length === 3 ? 0.3 : 0.1), `${voices}: held over ${fitted}/${changes}`);
    if (voices.length > 1) assert.ok(several > 0, `${voices}: never two at once`);
  }
});
