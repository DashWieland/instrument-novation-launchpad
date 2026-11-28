import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Clip, toMidi, encodeWav } from '../choir/clip.js';

test('clip: the last 30 seconds, notes cut at its edges, the bellows where they stood', () => {
  const c = new Clip();
  c.wind(1, 0);
  c.on('s', 72, 1); c.off('s', 2);              // over before the window: dropped
  c.on('b', 43, 5); c.off('b', 35);             // already sounding at the window's start
  c.on('a', 67, 38);                            // still sounding at the end
  c.wind(0, 39);
  const w = c.window(40);
  assert.equal(w.length, 30);
  assert.deepEqual(w.notes, [{ v: 'b', midi: 43, start: 0, end: 25 }, { v: 'a', midi: 67, start: 28, end: 30 }]);
  assert.deepEqual(w.wind, [{ t: 0, level: 1 }, { t: 29, level: 0 }]);
  // a short session starts at its first note
  const d = new Clip();
  d.on('s', 60, 100); d.off('s', 101); d.on('s', 62, 101);
  const v = d.window(110);
  assert.equal(v.length, 10);
  assert.deepEqual(v.notes.map(n => [n.midi, n.start, n.end]), [[60, 0, 1], [62, 1, 10]]);
  assert.ok(new Clip().empty && !d.empty);
});

test('clip: a format-1 MIDI file, a track per voice on church organ', () => {
  const bytes = toMidi({ notes: [{ v: 's', midi: 72, start: 0.5, end: 1 }, { v: 'b', midi: 43, start: 0, end: 1 }] });
  const ascii = (at, n) => String.fromCharCode(...bytes.slice(at, at + n));
  assert.equal(ascii(0, 4), 'MThd');
  assert.deepEqual([...bytes.slice(8, 14)], [0, 1, 0, 5, 1, 224]);          // format 1, five tracks, 480 a quarter
  let at = 14, tracks = 0;
  while (at < bytes.length) {
    assert.equal(ascii(at, 4), 'MTrk');
    const len = (bytes[at + 4] << 24) | (bytes[at + 5] << 16) | (bytes[at + 6] << 8) | bytes[at + 7];
    at += 8 + len; tracks++;
  }
  assert.equal(at, bytes.length);
  assert.equal(tracks, 5);
  const hex = Buffer.from(bytes).toString('hex');
  assert.ok(hex.includes('c013'), 'soprano on church organ (program 20)');
  assert.ok(hex.includes('83609048'), 'soprano enters 480 ticks in: 0.5 s at 120 bpm');
  assert.ok(hex.includes('00932b50'), 'bass (channel 4) enters at once');
});

test('clip: WAV, 16-bit PCM, channels interleaved, peaking no higher than -1 dBFS', () => {
  const wav = (a, b) => {
    const data = [new Float32Array(a), new Float32Array(b)];
    const bytes = encodeWav({ numberOfChannels: 2, length: a.length, sampleRate: 44100, getChannelData: c => data[c] });
    return { bytes, view: new DataView(bytes.buffer) };
  };
  const { bytes, view } = wav([0, 0.5, -0.5], [0.25, -0.25, 0.1]);       // quiet enough: as it is
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...bytes.slice(8, 12)), 'WAVE');
  assert.equal(view.getUint32(24, true), 44100);
  assert.equal(view.getUint32(40, true), 12);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(i => view.getInt16(44 + 2 * i, true)), [0, 8191, 16383, -8192, -16384, 3276]);
  const hot = wav([0.5, 2], [-1, 0]).view;                              // turned down: the peak at 0.891
  assert.deepEqual([0, 1, 2, 3].map(i => hot.getInt16(44 + 2 * i, true)), [7298, -14598, 29195, 0]);
});
