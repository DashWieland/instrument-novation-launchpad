// The last thirty seconds, kept as a file. Every pipe the organ opens and
// closes, and the bellows, are logged as they happen (Clip); on request the
// last stretch is written out as a standard MIDI file (toMidi: a track per
// voice, on General MIDI's church organ) or rendered again, offline, through
// the same organ in the same room (toWav), so the WAV is the instrument's own
// sound without a recorder running all the time.

import { Organ } from '../vendor/choral-counterpoint/audio.js';

export const SPAN = 30;            // seconds kept in a clip
const KEEP = 600;                  // seconds of log kept at all
const VOICES = ['s', 'a', 't', 'b'];
const NAMES = { s: 'soprano', a: 'alto', t: 'tenor', b: 'bass' };

export class Clip {
  constructor() { this.events = []; }      // { t, type: 'on' | 'off' | 'wind', v, midi, level }, t in seconds

  on(v, midi, t) { this.#push({ t, type: 'on', v, midi }); }
  off(v, t) { this.#push({ t, type: 'off', v }); }
  wind(level, t) { this.#push({ t, type: 'wind', level }); }
  #push(e) {
    this.events.push(e);
    while (this.events.length && this.events[0].t < e.t - KEEP) this.events.shift();
  }

  get empty() { return !this.events.some(e => e.type === 'on'); }

  // The last `span` seconds before `now` (or less, from the first note), timed
  // from the clip's start: notes that were already sounding start at 0, notes
  // still sounding end at `length`, and the bellows start where they stood.
  window(now, span = SPAN) {
    const first = this.events.find(e => e.type === 'on')?.t ?? now;
    const from = Math.max(now - span, first);
    const open = new Map(), notes = [], wind = [];
    let windAt = 0;
    const close = (v, t) => {
      const o = open.get(v);
      if (!o) return;
      open.delete(v);
      const start = Math.max(0, o.t - from), end = t - from;
      if (end > start + 0.001) notes.push({ v, midi: o.midi, start, end });
    };
    for (const e of this.events) {
      if (e.t > now) break;
      if (e.type === 'on') { close(e.v, e.t); open.set(e.v, e); }
      else if (e.type === 'off') close(e.v, e.t);
      else if (e.t <= from) windAt = e.level;
      else wind.push({ t: e.t - from, level: e.level });
    }
    for (const v of [...open.keys()]) close(v, now);
    notes.sort((x, y) => x.start - y.start);
    return { length: now - from, notes, wind: [{ t: 0, level: windAt }, ...wind] };
  }
}

// ------------------------------------------------------------------ MIDI --

const TPQ = 480, TPS = 2 * TPQ;    // 120 bpm: 960 ticks a second

const vlq = n => { const out = [n & 0x7f]; while ((n >>>= 7)) out.unshift((n & 0x7f) | 0x80); return out; };
const u32 = n => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const chunk = (id, bytes) => [...id].map(c => c.charCodeAt(0)).concat(u32(bytes.length), bytes);
const meta = (type, data) => [0xff, type, ...vlq(data.length), ...data];
const named = s => meta(0x03, [...new TextEncoder().encode(s)]);

function track(events) {                 // [{ tick, bytes }], in order
  const out = [];
  let last = 0;
  for (const e of events) { out.push(...vlq(e.tick - last), ...e.bytes); last = e.tick; }
  out.push(0, ...meta(0x2f, []));
  return chunk('MTrk', out);
}

// A format-1 file: a conductor track (120 bpm, 4/4), then soprano, alto,
// tenor and bass on channels 1–4, each on church organ (GM program 20).
export function toMidi({ notes }) {
  const conductor = track([
    { tick: 0, bytes: named('choir') },
    { tick: 0, bytes: meta(0x51, [0x07, 0xa1, 0x20]) },     // 500,000 µs a quarter
    { tick: 0, bytes: meta(0x58, [4, 2, 24, 8]) },
  ]);
  const voices = VOICES.map((v, ch) => {
    const evs = [];
    for (const n of notes) if (n.v === v) {
      const on = Math.round(n.start * TPS), off = Math.max(on + 1, Math.round(n.end * TPS));
      evs.push({ tick: on, off: 0, bytes: [0x90 | ch, n.midi, 80] }, { tick: off, off: 1, bytes: [0x80 | ch, n.midi, 64] });
    }
    evs.sort((x, y) => x.tick - y.tick || y.off - x.off);   // at the same tick, a note ends before the next begins
    return track([{ tick: 0, bytes: named(NAMES[v]) }, { tick: 0, bytes: [0xc0 | ch, 19] }, ...evs]);
  });
  return new Uint8Array([...chunk('MThd', [0, 1, 0, 1 + VOICES.length, TPQ >> 8, TPQ & 255]), ...conductor, ...voices.flat()]);
}

// ------------------------------------------------------------------- WAV --

// The clip played again on a fresh organ in an OfflineAudioContext, with
// `tail` seconds for the last notes to die away in the room.
export async function toWav(clip, { rate = 44100, tail = 4 } = {}) {
  const ctx = new OfflineAudioContext(2, Math.ceil((clip.length + tail) * rate), rate);
  const organ = new Organ(ctx);
  for (const w of clip.wind) organ.wind(w.level, w.t);
  organ.wind(0, clip.length);
  for (const n of clip.notes) organ.noteOff(organ.noteOn(n.v, n.midi, { at: n.start }), undefined, n.end);
  return encodeWav(await ctx.startRendering());
}

// 16-bit PCM, channels interleaved, turned down if need be so the peak sits
// at -1 dBFS (a dense chord in the room can come close to full scale).
const CEILING = 0.891;
export function encodeWav(buffer) {
  const ch = buffer.numberOfChannels, len = buffer.length, rate = buffer.sampleRate;
  const out = new DataView(new ArrayBuffer(44 + len * ch * 2));
  const str = (at, s) => [...s].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)));
  str(0, 'RIFF'); out.setUint32(4, 36 + len * ch * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
  out.setUint32(24, rate, true); out.setUint32(28, rate * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true);
  str(36, 'data'); out.setUint32(40, len * ch * 2, true);
  const data = Array.from({ length: ch }, (_, c) => buffer.getChannelData(c));
  let peak = 0;
  for (const d of data) for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(d[i]));
  const gain = peak > CEILING ? CEILING / peak : 1;
  for (let i = 0, at = 44; i < len; i++) for (let c = 0; c < ch; c++, at += 2) {
    const x = Math.max(-1, Math.min(1, data[c][i] * gain));
    out.setInt16(at, x < 0 ? x * 0x8000 : x * 0x7fff, true);
  }
  return new Uint8Array(out.buffer);
}
