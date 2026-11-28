// choir: you play the soprano, on screen or on a Launchpad Mini (2013); Bach's
// rules harmonize every note in four parts the moment you press it, on the
// Choral Hurdy-Gurdy's organ.
//
//   const { dispose, retheme } = mountChoir(container, { recording })
//
// Framework-free, so the site can mount it from a thin React shell (as the
// Hurdy-Gurdy is mounted) and this repo's standalone page can too. It builds
// its own DOM inside `container`, reads every colour and type size from the
// host page's design tokens (choir.css), and dispose() takes everything down
// again: the sound, MIDI, the Launchpad's lights, timers and listeners.
//
// The grid: a two-octave keyboard (layout.js). The columns are do re mi fa sol
// la ti do; the bottom half is the lower octave, the top half the upper. Each
// key is a bar of four pads, a tension ladder (Harmonizer.ladder): four chords
// for the same note from most settled (bottom) to most tense (top), each lit
// in the colour of what it does: home, away or tension. Where the last chord
// wants to go (wants()), those pads pulse. The right column: eight keys to
// take the phrase to (keys.js, trip.js). The top row: the home key down or up
// a fifth, major/minor, hush, then flow beside the three voices it moves:
// alto, tenor, bass. Each chord rings until the next note, or hush.
//
// Flow is held, not toggled: hold its pad (or F) with one hand while the
// other plays the melody, and each note you press while holding it is
// decorated. A mouse can't hold one pad and press another, so a mouse click
// on the screen's flow pad switches it on until the next click. Every lit voice (alto, tenor, bass on the top row) that can hold
// its note over the change of chord and fall a step into the new one does, a
// suspension, two or three at once if they can (figures.js suspensions). The
// melody and the rest of the chord answer the press at once; the held voices
// fall on their own half a beat later, the beat being the lower median of your
// last four gaps between notes (so a long note doesn't push the fall onto the
// next chord), between 0.2 and 0.6 s: your pace, without a clock. All four voices
// always sing.
//
// Nothing beside the grid explains it as you play (the colours and the how-to
// do that); under it, the last thirty seconds can be kept as a MIDI file or a
// WAV (clip.js). Screen readers hear each chord's name as it is sung.

import { Grid } from '../kit/grid.js';
import { C } from '../kit/launchpad.js';
import { Organ } from '../vendor/choral-counterpoint/audio.js';
import { Harmonizer, functionOf, DOMINANT, wants } from './harmonizer.js';
import { SOLFEGE, keyAt, pitchOf, playable, noteName, pcName, syllable, lowerDo, MINOR } from './layout.js';
import { destinations, distance, closeness, sameKey, keyName, keyLongName } from './keys.js';
import { phase, tripView } from './trip.js';
import { suspensions, suspensionName } from './figures.js';
import { Clip, SPAN, toMidi, toWav } from './clip.js';
import { Outputs } from './output.js';

const TOP = ['key ♭', 'key ♯', 'mode', 'hush', 'flow', 'alto', 'tenor', 'bass'];
const TOP_LABEL = ['♭', '♯', 'mode', 'hush', 'flow', 'alto', 'tenor', 'bass'];
const VOICES = ['s', 'a', 't', 'b'];
const VOICE_NAMES = { s: 'soprano', a: 'alto', t: 'tenor', b: 'bass' };
const COLOUR = { home: C.GREEN, away: C.RED, tension: C.AMBER };
const NEAR = { near: C.GREEN, middle: C.AMBER, far: C.RED };
const mod12 = x => ((x % 12) + 12) % 12;
const rungAt = y => 3 - (y % 4);               // a bar's pads: 0 at the bottom (settled) … 3 at the top (tense)

// The Launchpad's red/green LED codes, as the page's tokens: what the code
// means here, not what the diode looks like. Green is home (verdigris), red is
// away (Pompeian red), amber is tension (ochre); the dim codes are the same
// colours let down into the sunken ground (green a little less, or verdigris
// let down reads as grey). Never a literal colour.
const TOKEN = {
  [C.GREEN]: 'var(--color-accent-3)',
  [C.RED]: 'var(--color-accent-1)',
  [C.AMBER]: 'var(--color-signal)',
  [C.GREEN_DIM]: 'color-mix(in srgb, var(--color-accent-3) 55%, var(--color-surface-sunken))',
  [C.RED_DIM]: 'color-mix(in srgb, var(--color-accent-1) 35%, var(--color-surface-sunken))',
  [C.AMBER_DIM]: 'color-mix(in srgb, var(--color-signal) 35%, var(--color-surface-sunken))',
  [C.YELLOW]: 'var(--color-signal)',
};
const colourOf = code => TOKEN[code] ?? null;

const HTML = recording => `
  <div class="choir-bar">
    <button type="button" class="choir-btn choir-connect" data-part="connect">connect a Launchpad</button>
    <button type="button" class="choir-btn" data-part="new">new piece</button>
    <p class="choir-status" data-part="status" role="status">Press any lit pad.</p>
  </div>
  <div class="choir-board"><div class="choir-grid" data-part="grid"></div></div>
  <p class="choir-sr" data-part="said" aria-live="polite"></p>
  <div class="choir-keep">
    <span>the last ${SPAN} seconds</span>
    <button type="button" class="choir-btn" data-part="midi" disabled>midi</button>
    <button type="button" class="choir-btn" data-part="wav" disabled>wav</button>
  </div>
  <details class="choir-how">
    <summary>how to play</summary>
    <div class="choir-how-body">
      <p>Columns run do to do, bottom half low, top half high. Each key's four pads are four chords for its note, settled at the bottom, tense at the top: <i class="choir-swatch" data-fn="home"></i> green rests, <i class="choir-swatch" data-fn="away"></i> red leaves, <i class="choir-swatch" data-fn="tension"></i> amber wants to resolve. Pulsing pads are where the last chord wants to go.</p>
      <p>The right column changes key. Green is close, red is far. Pick one, play amber, then green.</p>
      <p>Top row: key down or up a fifth, major/minor, hush. Hold flow while you play (F on a keyboard; with a mouse, click it on and off) and the lit voices linger into the next chord.</p>
    </div>
  </details>
  ${recording ? `
  <details class="choir-how choir-record">
    <summary>record into a DAW</summary>
    <div class="choir-how-body">
      <div class="choir-outs">
        <label>hear it on <select data-part="hear" disabled><option>play a note first</option></select></label>
        <label>also send to <select data-part="send" disabled><option value="">nothing</option></select></label>
      </div>
      <p data-part="outnote">Send a copy to BlackHole 2ch, then record that input in your DAW.</p>
      <button type="button" class="choir-btn" data-part="names" hidden>show device names</button>
    </div>
  </details>` : ''}
`;

export function mountChoir(container, { recording = false } = {}) {
  const root = document.createElement('div');
  root.className = 'choir';
  root.innerHTML = HTML(recording);
  container.append(root);
  const $ = part => root.querySelector(`[data-part="${part}"]`);

  const grid = new Grid({ twin: $('grid'), colour: colourOf });
  const harm = new Harmonizer(7, 'major');
  const state = {
    home: { tonicPc: 7, mode: 'major' },   // the piece's key; the right column is built on it
    trip: null,                   // { to: key } while a phrase is on its way somewhere
    held: new Map(),              // pad index → key ({ col, octave }) of melody pads held now
    chord: null,                  // the chord last sung
    soundingKey: null,            // 'col:octave' of the key that sang it, while it sounds
    soundingRung: 0,              // and which of its four pads
    sounding: false,
    flowKey: false,               // F held (the flow pad's hold is grid.held)
    flowOn: false,                // switched on by a mouse click on the screen's flow pad
    lastPress: null,              // when the last melody note was pressed (ms), for flow's pace
    gaps: [],                     // the last four gaps between presses (ms); a pause of 3 s or more isn't one
    deco: { a: true, t: true, b: true },   // the voices flow moves
    preview: new Map(),           // 'col:octave' → { m, rungs, lit, hint } for every playable key
  };
  let ctx = null, organ = null, outputs = null, gone = false;
  const pipes = new Map();        // voice → { midi, handle }
  let falling = null;             // the timer that lets a suspended voice fall
  const clip = new Clip();        // every pipe opened and closed, for the last 30 seconds
  let keeping = false;            // a clip is being written
  const here = () => ({ tonicPc: harm.tonicPc, mode: harm.mode });
  const dests = () => destinations(state.home);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');

  // -------------------------------------------------------------- sound --

  // The organ starts on the first note you play on screen (your gesture, not
  // autoplay) or when you connect a Launchpad.
  async function wake() {
    if (gone) return;
    if (!ctx) {
      ctx = new AudioContext({ latencyHint: 'interactive' });
      if (recording && Outputs.supported()) {
        outputs = new Outputs(ctx);
        organ = new Organ(outputs.context);
        fillOutputs(true);
      } else {
        organ = new Organ(ctx);
      }
    }
    if (ctx.state !== 'running') await ctx.resume();
  }

  // Move one voice to a pitch (null: silent). A voice already on that pitch
  // holds it, as a choir holds a common tone, unless `again` re-sounds it.
  function voiceTo(v, midi, { again = false } = {}) {
    if (!organ) return;
    const cur = pipes.get(v);
    if (cur && cur.midi === midi && !again) return;
    if (cur) { organ.noteOff(cur.handle); pipes.delete(v); clip.off(v, ctx.currentTime); }
    if (midi !== null) { pipes.set(v, { midi, handle: organ.noteOn(v, midi) }); clip.on(v, midi, ctx.currentTime); }
  }

  // The soprano speaks again on every press. Each of `holds` (suspensions)
  // keeps its voice on its old note, and they fall to their own `after` ms
  // later, together.
  function sing(chord, { holds = [], after = 0 } = {}) {
    clearTimeout(falling);
    falling = null;
    state.sounding = true;
    if (!organ) return;
    organ.wind(1);
    clip.wind(1, ctx.currentTime);
    for (const v of VOICES) voiceTo(v, holds.find(f => f.voice === v)?.pitch ?? chord[v], { again: v === 's' });
    if (holds.length) falling = setTimeout(() => {
      falling = null;
      if (state.sounding) for (const f of holds) voiceTo(f.voice, chord[f.voice]);
    }, after);
  }
  const flowHeld = () => state.flowKey || state.flowOn || grid.held.has(72 + TOP.indexOf('flow'));

  function silence() {
    clearTimeout(falling);
    falling = null;
    if (organ) {
      for (const [v, { handle }] of pipes) { organ.noteOff(handle); clip.off(v, ctx.currentTime); }
      organ.wind(0);
      clip.wind(0, ctx.currentTime);
    }
    pipes.clear();
    state.sounding = false;
    state.soundingKey = null;
  }

  // ------------------------------------------------------------ preview --

  // Every key: the pitch it would sing now and its ladder of four chords. Off
  // a trip, every rung is lit and the rungs the last chord wants pulse. On a
  // trip, only the rungs that move it on: the new key's dominant (the way in),
  // then its tonic on the bottom rung (arrival).
  function updatePreview() {
    state.preview.clear();
    const prev = harm.chords.at(-1)?.s ?? null;
    const want = state.trip ? null : wants(harm.chords.at(-1));
    for (const octave of [0, 1]) for (let col = 0; col < 8; col++) {
      const m = pitchOf(harm.tonicPc, harm.mode, col, octave, prev);
      if (!playable(m)) continue;
      const rungs = harm.ladder(m);
      let lit = [true, true, true, true];
      let hint = rungs.map(c => !!want && want(c));
      if (state.trip) {
        const v = tripView(harm, state.trip.to, m);
        if (phase(harm, state.trip.to) === 'arrive') {
          if (v.lit) rungs[0] = v.chord;
          lit = [v.lit, false, false, false];
        } else {
          if (v.lit && !rungs.some(c => DOMINANT.has(c.name))) rungs[2] = v.chord;
          lit = rungs.map(c => DOMINANT.has(c.name));
        }
        hint = [false, false, false, false];
      }
      state.preview.set(`${col}:${octave}`, { m, rungs, lit, hint });
    }
  }

  function play(p, r) {
    let chord = p.rungs[r];
    const arriving = state.trip && phase(harm, state.trip.to) === 'arrive';
    const now = performance.now();
    if (state.lastPress !== null && now - state.lastPress < 3000) state.gaps = [...state.gaps.slice(-3), now - state.lastPress];
    state.lastPress = now;
    const holds = flowHeld() ? suspensions(harm.chords.at(-1), chord, ['a', 't', 'b'].filter(v => state.deco[v])) : [];
    if (holds.length) chord = { ...chord, figures: holds };
    state.chord = harm.commit(chord);
    if (arriving && chord.cadence) state.trip = null;
    sing(chord, { holds, after: Math.min(600, Math.max(200, beat() / 2)) });
  }

  // The player's beat: the lower median of the last four gaps between notes,
  // so a hymn's long-short counts the short (a half note isn't the beat). Until
  // two gaps are known, the one there is, but no longer than 700 ms: a piece
  // that opens on a long note hasn't shown its beat yet.
  function beat() {
    const g = [...state.gaps].sort((x, y) => x - y);
    return g.length < 2 ? Math.min(700, g[0] ?? 700) : g[(g.length - 1) >> 1];
  }

  // -------------------------------------------------------------- input --

  grid.on('press', e => {
    if (e.source === 'twin') wake();
    if (e.kind === 'grid') {
      const key = keyAt(e.x, e.y);
      const p = state.preview.get(`${key.col}:${key.octave}`);
      if (!p) return;                                   // above E6: dark and silent
      state.held.set(e.index, key);
      play(p, rungAt(e.y));
      state.soundingKey = `${key.col}:${key.octave}`;
      state.soundingRung = rungAt(e.y);
    } else if (e.kind === 'right') {
      go(dests()[e.y]);
    } else {
      if (TOP[e.x] === 'flow' && e.source === 'twin' && e.pointer === 'mouse') state.flowOn = !state.flowOn;
      command(TOP[e.x]);
      return;
    }
    refresh();
  });

  grid.on('release', e => {
    if (e.kind === 'grid') state.held.delete(e.index);
    draw();
  });

  // Set off for key d (or, pressed again on the way, stay where you are).
  function go(d) {
    if (state.trip && sameKey(state.trip.to, d)) { state.trip = null; return; }
    if (!sameKey(d, here())) {
      harm.modulate(d.tonicPc, d.mode);
      label();
    }
    state.trip = { to: d };
  }

  function command(name) {
    switch (name) {
      case 'key ♭': setHome(mod12(state.home.tonicPc - 7), state.home.mode); break;
      case 'key ♯': setHome(mod12(state.home.tonicPc + 7), state.home.mode); break;
      case 'mode': setHome(state.home.tonicPc, state.home.mode === 'major' ? 'minor' : 'major'); break;
      case 'new': setHome(state.home.tonicPc, state.home.mode); break;
      case 'flow': break;                        // held, not toggled: see flowHeld()
      case 'hush': silence(); break;
      case 'alto': case 'tenor': case 'bass': state.deco[name[0]] = !state.deco[name[0]]; break;
    }
    refresh();
  }

  function setHome(tonicPc, mode) {
    silence();
    state.home = { tonicPc, mode };
    harm.setKey(tonicPc, mode);
    state.chord = null;
    state.trip = null;
    state.lastPress = null;
    state.gaps = [];
    state.held.clear();
    label();
  }

  const onKey = e => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest?.('input, select, textarea, [contenteditable]')) return;
    if (e.code === 'KeyF') { state.flowKey = true; draw(); return; }
    if (e.code === 'KeyN') command('new');
  };
  const onKeyUp = e => { if (e.code === 'KeyF') { state.flowKey = false; draw(); } };
  const onBlur = () => { state.flowKey = false; };          // F let go in another window
  addEventListener('keydown', onKey);
  addEventListener('keyup', onKeyUp);
  addEventListener('blur', onBlur);

  $('connect').onclick = async () => {
    $('connect').disabled = true;
    await wake();
    const status = await grid.connect();
    if (status !== 'connected') $('connect').disabled = false;
  };
  $('new').onclick = () => command('new');
  $('midi').onclick = () => keep('midi');
  $('wav').onclick = () => keep('wav');

  // The last thirty seconds as a file, saved by the browser.
  async function keep(kind) {
    if (!ctx || clip.empty || keeping) return;
    keeping = true;
    const button = $(kind), was = button.textContent;
    updateKeep();
    try {
      const win = clip.window(ctx.currentTime);
      if (kind === 'wav') button.textContent = 'rendering';
      const bytes = kind === 'midi' ? toMidi(win) : await toWav(win);
      if (!gone) save(new Blob([bytes], { type: kind === 'midi' ? 'audio/midi' : 'audio/wav' }), `${stamp()}.${kind === 'midi' ? 'mid' : 'wav'}`);
    } finally {
      keeping = false;
      button.textContent = was;
      if (!gone) updateKeep();
    }
  }
  function save(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.hidden = true;
    root.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  function stamp() {
    const d = new Date(), p = n => String(n).padStart(2, '0');
    return `choir-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  }
  function updateKeep() { $('midi').disabled = $('wav').disabled = keeping || !ctx || clip.empty; }

  grid.on('status', ({ status }) => {
    $('status').textContent = {
      connected: 'Launchpad connected.',
      searching: 'No Launchpad found. The screen still plays.',
      standby: 'Another tab has the Launchpad. Click here to take it back.',
      denied: 'No MIDI permission. The screen still plays.',
      unsupported: 'No Web MIDI in this browser. The screen still plays.',
    }[status] ?? '';
    root.dataset.midi = status;
  });

  function refresh() { updatePreview(); updateText(); draw(); }

  // ------------------------------------------------------------- render --

  function draw() {
    if (gone) return;
    const t = performance.now();
    const pulse = t % 1200 < 800, fast = Math.floor(t / 160) % 2 === 0;
    const still = reduce.matches;            // the screen holds still; the Launchpad still blinks
    const f = grid.frame(), tf = grid.frame();
    const mark = new Set();
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const { col, octave } = keyAt(x, y);
      const id = `${col}:${octave}`;
      const p = state.preview.get(id), r = rungAt(y);
      let c = C.OFF, steady = C.OFF;
      if (p && state.sounding && state.soundingKey === id) c = steady = r === state.soundingRung ? COLOUR[functionOf(state.chord.name)] : C.OFF;
      else if (p?.lit[r]) {
        steady = COLOUR[functionOf(p.rungs[r].name)];
        c = p.hint[r] && !pulse ? C.OFF : steady;
        if (p.hint[r]) mark.add(y * 8 + x);
      }
      f.grid(x, y, c); tf.grid(x, y, still ? steady : c);
    }
    const held = x => grid.held.has(72 + x);
    const top = [
      held(0) ? C.AMBER : C.AMBER_DIM, held(1) ? C.AMBER : C.AMBER_DIM,
      state.home.mode === 'major' ? C.AMBER : C.AMBER_DIM, held(3) ? C.RED : C.RED_DIM,
      flowHeld() ? C.GREEN : C.GREEN_DIM, ...['a', 't', 'b'].map(v => state.deco[v] ? C.GREEN : C.RED_DIM),
    ];
    top.forEach((c, x) => { f.top(x, c); tf.top(x, c); });
    // the destinations: the trip's blinks fast (amber, then green once it can
    // land), the key you're in pulses, the rest show how far away they are
    dests().forEach((d, y) => {
      let c, steady;
      if (state.trip && sameKey(state.trip.to, d)) {
        steady = phase(harm, d) === 'arrive' ? C.GREEN : C.AMBER;
        c = fast ? steady : C.OFF;
        mark.add(64 + y);
      } else if (sameKey(d, here())) {
        steady = C.GREEN; c = pulse ? C.GREEN : C.OFF;
        mark.add(64 + y);
      } else c = steady = NEAR[closeness(distance(here(), d))];
      f.right(y, c); tf.right(y, still ? steady : c);
    });
    grid.show(f, tf);
    for (let i = 0; i < 72; i++) grid.twin.flag(i, 'choir-mark', still && mark.has(i));
  }
  const timer = setInterval(draw, 80);       // the pulse and the blink
  const onMotion = () => draw();
  reduce.addEventListener('change', onMotion);

  // --------------------------------------------------------------- page --

  // Under each column its syllable and note (minor's 6th and 7th show both);
  // above the top row what each button does; beside the right column each
  // destination's key. Pads are named for screen readers in updateText().
  function label() {
    const base = lowerDo(harm.tonicPc), names = SOLFEGE[harm.mode];
    const bottom = names.map((syl, col) => {
      if (harm.mode === 'minor' && (col === 5 || col === 6)) {
        const nat = base + MINOR[col];
        return `${syl}/${col === 5 ? 'la' : 'ti'}\n${pcName(nat)}/${pcName(nat + 1)}`;
      }
      return `${syl}\n${pcName(pitchOf(harm.tonicPc, harm.mode, col, 0))}`;
    });
    grid.twin.setLabels({ top: TOP_LABEL, right: dests().map(keyName), bottom });
    grid.twin.labelEls.top.forEach((el, x) => el.classList.toggle('choir-glyph', TOP_LABEL[x].length === 1));
    dests().forEach((d, y) => grid.twin.cells[64 + y].setAttribute('aria-label', `go to ${keyLongName(d)} (${d.role})`));
    const ARIA = { flow: 'flow (hold while playing)', alto: 'flow moves the alto', tenor: 'flow moves the tenor', bass: 'flow moves the bass' };
    TOP.forEach((name, x) => grid.twin.cells[72 + x].setAttribute('aria-label', ARIA[name] ?? name));
  }

  function updateText() {
    // screen readers hear the chord just sung, its function and any suspension
    const c = state.chord;
    $('said').textContent = c ? [`${c.name.replace('o', '°')}${c.cadence ? ', cadence' : ''}`, functionOf(c.name),
      ...(c.figures ?? []).map(f => `${suspensionName(f, c) || 'suspension'} in the ${VOICE_NAMES[f.voice]}`)].join(', ') : '';
    updateKeep();
    // and each pad says its note and chord
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const { col, octave } = keyAt(x, y), p = state.preview.get(`${col}:${octave}`);
      const el = grid.twin.cells[y * 8 + x];
      if (!p) { el.setAttribute('aria-label', 'silent'); continue; }
      const ch = p.rungs[rungAt(y)];
      el.setAttribute('aria-label', `${syllable(harm.tonicPc, harm.mode, p.m)} ${noteName(p.m)}, ${ch.name}, ${functionOf(ch.name)}${p.lit[rungAt(y)] ? '' : ' (dark)'}`);
    }
  }

  // ------------------------------------------------- recording (optional) --

  const remember = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* storage off */ } };
  const recall = k => { try { return localStorage.getItem(k); } catch { return null; } };
  async function fillOutputs(restore = false) {
    if (!recording || !outputs || gone) return;
    const devices = await Outputs.list();
    const named = devices.some(d => d.label);
    const option = (d, i) => `<option value="${d.deviceId}">${d.label || (d.deviceId === 'default' ? 'system default' : `output ${i + 1}`)}</option>`;
    $('hear').innerHTML = devices.map(option).join('');
    $('send').innerHTML = '<option value="">nothing</option>' + devices.filter(d => d.deviceId !== 'default').map(option).join('');
    $('hear').disabled = $('send').disabled = false;
    $('names').hidden = named;
    if (restore) {
      const h = recall('choir.hear'), s = recall('choir.send');
      if (h && devices.some(d => d.deviceId === h)) { $('hear').value = h; await outputs.hearOn(h).catch(() => {}); }
      if (s && devices.some(d => d.deviceId === s)) { $('send').value = s; await outputs.alsoSendTo(s).catch(() => {}); }
    }
  }
  const onDevices = () => fillOutputs();
  if (recording) {
    $('hear').onchange = async e => {
      if (e.target.value === $('send').value) { $('send').value = ''; await outputs.alsoSendTo(null); remember('choir.send', null); }
      await outputs.hearOn(e.target.value);
      remember('choir.hear', e.target.value);
    };
    $('send').onchange = async e => {
      if (e.target.value && e.target.value === $('hear').value) { e.target.value = ''; return; }
      await outputs.alsoSendTo(e.target.value || null);
      remember('choir.send', e.target.value || null);
    };
    $('names').onclick = async () => {
      try { await Outputs.showNames(); } catch { $('outnote').textContent = 'Microphone permission was refused, so the devices stay unnamed.'; return; }
      await fillOutputs();
    };
    navigator.mediaDevices?.addEventListener?.('devicechange', onDevices);
  }

  label();
  refresh();

  return {
    // Everything down: the choir silent, the organ's AudioContext closed, the
    // Launchpad dark and released, timers and listeners off, the DOM gone.
    dispose() {
      gone = true;
      clearInterval(timer);
      reduce.removeEventListener('change', onMotion);
      removeEventListener('keydown', onKey);
      removeEventListener('keyup', onKeyUp);
      removeEventListener('blur', onBlur);
      navigator.mediaDevices?.removeEventListener?.('devicechange', onDevices);
      silence();
      outputs?.alsoSendTo(null).catch(() => {});
      ctx?.close().catch(() => {});
      grid.dispose();
      root.remove();
    },
    // Colours are CSS custom properties, so a theme change needs nothing
    // redrawn; this is here for the site shell's onTurn hook.
    retheme() { draw(); },
    debug: { harm, state, grid, command, go, dests, draw, get organ() { return organ; }, get outputs() { return outputs; } },
  };
}
