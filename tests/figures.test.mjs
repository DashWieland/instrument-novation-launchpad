import { test } from 'node:test';
import assert from 'node:assert/strict';
import { surfaceOf, suspensions, suspensionName } from '../choir/figures.js';
import { playedWithFlow } from '../tools/choir-eval.mjs';

const chord = (s, a, t, b, extra = {}) => ({ s, a, t, b, tonicPc: 0, mode: 'major', cadence: false, ...extra });

test('flow: every lit voice that can suspends, together; unlit ones never, nor the melody', () => {
  const prev = chord(72, 67, 64, 48), g7 = chord(71, 65, 62, 43);   // alto G4 → F4, tenor E4 → D4, the held E the clash
  assert.deepEqual(suspensions(prev, g7), [
    { type: 'suspension', voice: 't', pitch: 64 }, { type: 'suspension', voice: 'a', pitch: 67 }]);
  assert.deepEqual(suspensions(prev, g7, ['a']), [{ type: 'suspension', voice: 'a', pitch: 67 }]);
  assert.deepEqual(suspensions(prev, g7, ['b']), []);                  // the bass leapt
  assert.deepEqual(suspensions(prev, g7, []), []);
  assert.deepEqual(suspensions(prev, chord(70, 67, 64, 48)), []);       // only the soprano fell
  assert.deepEqual(suspensions(null, g7), []);
  assert.deepEqual(suspensions({ ...prev, cadence: true }, g7), []);
  // both holds are written into the surface the checker reads
  const { events } = surfaceOf([prev, { ...g7, figures: suspensions(prev, g7) }]);
  assert.deepEqual(events.a, [[67, 2], [67, 1], [65, 1]]);
  assert.deepEqual(events.t, [[64, 2], [64, 1], [62, 1]]);
});

test('flow: suspensions named as figured bass counts them', () => {
  const name = (pitch, voice, c) => suspensionName({ type: 'suspension', voice, pitch }, c);
  assert.equal(name(72, 'a', chord(76, 71, 67, 55)), '4–3');            // C over G, falling to B
  assert.equal(name(69, 'a', chord(76, 67, 64, 48)), '6–5');            // A over C, falling to G
  assert.equal(name(62, 't', chord(72, 67, 60, 48)), '9–8');            // D over C, falling to C
  assert.equal(name(71, 'a', chord(76, 69, 64, 60)), '7–6');          // B over C, falling to A
  assert.equal(name(50, 'b', chord(72, 67, 64, 48)), '2–3');            // D under E, falling to C
});

test('flow held on the tension ladder: half the changes suspend, some in two or three voices, none breaks a rule', () => {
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
    assert.ok(fitted / changes > (voices.length === 3 ? 0.4 : 0.15), `${voices}: held over ${fitted}/${changes}`);
    if (voices.length > 1) assert.ok(several > 0, `${voices}: never two at once`);
  }
});
