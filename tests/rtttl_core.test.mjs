import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const htmlPath = path.resolve(__dirname, '..', 'rtttl_micro_bit.html');
const html = fs.readFileSync(htmlPath, 'utf8');

const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/i);
assert.ok(scriptMatch, 'У rtttl_micro_bit.html не знайдено <script>...</script>');
const fullScript = scriptMatch[1];

const coreMatch = fullScript.match(/\/\* === CORE_LOGIC_START === \*\/([\s\S]*?)\/\* === CORE_LOGIC_END === \*\//);
assert.ok(coreMatch, 'У <script> не знайдено маркерів CORE_LOGIC_START / CORE_LOGIC_END');
const coreScript = coreMatch[1];

function loadCore() {
  const sandbox = {
    Math,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    JSON,
    Date,
    parseInt,
    parseFloat,
    isNaN
  };
  vm.createContext(sandbox);
  vm.runInContext(
    `${coreScript}
    this.__exports = {
      MIN_OCTAVE, MAX_OCTAVE, MAX_TRACKS, VALID_DURATIONS,
      VALID_KB_LAYOUTS, SETTINGS_SCHEMA_FORMAT, SETTINGS_SCHEMA_VERSION, BINDABLE_KEY_LABELS,
      NOTE_DEFS, NOTE_MAP, VOICE_TEMPLATES, PRESETS,
      KB_LAYOUT_SINGLE, KB_LAYOUT_TWO_HANDS,
      clampOctave, clampBpm, getNoteFrequency, getNoteBeats, getNoteDurationMs, getNoteMidi,
      sanitizeRtttlName, formatRtttlTrackTokens, generateRtttlForTrack, parseRtttl, parseMultiRtttl,
      buildTrackTimeline, getAudibleTrackIds, buildPolyphonicSchedule,
      pitchToDiatonicStep, diatonicStepToPitch, getStaffOffset, getLedgerLineOffsets,
      getStemDirection, offsetToPitch, transposeNoteSemitones, buildBeatXMap, hasOctaveNotes,
      isBindableKeyCode, formatKeyCodeLabel, materializeLayoutToCustomMap, sanitizeCustomKeyMap,
      setCustomKeyBinding, removeCustomKeyBindingForNote, findBoundCodeForNote, getCustomKeyMapOctaves,
      getKeyboardLayoutMap, resolveKeyboardNote, buildPianoKeyHints,
      decomposeBeatsToRests, normalizeChordNotes, assignChordToTrackIndices, planChordStep,
      getDefaultAppSettings, sanitizeTrackSettingsList, extractSettingsFromState,
      serializeSettingsExport, parseSettingsImport,
      createLiveChordCapture, pressLiveChordNote, releaseLiveChordNote, releaseAllLiveChordNotes,
      isNoteFlashed, getAutoScrollLeft
    };`,
    sandbox
  );
  return sandbox.__exports;
}

const core = loadCore();
const plain = (v) => JSON.parse(JSON.stringify(v));

test('Синтаксис усього <script> у rtttl_micro_bit.html валідний', () => {
  assert.doesNotThrow(() => new vm.Script(fullScript));
});

test('Усі document.getElementById(...) мають відповідний id="..." у HTML', () => {
  const htmlIds = new Set();
  for (const m of html.matchAll(/\bid\s*=\s*["']([^"']+)["']/g)) {
    htmlIds.add(m[1]);
  }
  const missing = [];
  for (const m of fullScript.matchAll(/document\.getElementById\(\s*["']([^"']+)["']\s*\)/g)) {
    if (!htmlIds.has(m[1])) {
      missing.push(m[1]);
    }
  }
  assert.deepEqual(missing, [], `Відсутні DOM-id у HTML: ${missing.join(', ')}`);
});

test('getNoteFrequency рахує частоти для октав 3–7 і повертає 0 для паузи', () => {
  assert.equal(core.getNoteFrequency('p', 5), 0);
  assert.ok(Math.abs(core.getNoteFrequency('a', 4) - 440) < 1e-6);
  assert.ok(Math.abs(core.getNoteFrequency('c', 3) - 130.81278) < 1e-3);
  assert.ok(Math.abs(core.getNoteFrequency('c', 7) - 2093.0045) < 1e-2);
});

test('getNoteBeats і getNoteDurationMs коректно враховують крапку та BPM', () => {
  assert.equal(core.getNoteBeats(4, false), 1);
  assert.equal(core.getNoteBeats(4, true), 1.5);
  assert.equal(core.getNoteBeats(8, false), 0.5);
  assert.equal(core.getNoteDurationMs(4, false, 120), 500);
  assert.equal(core.getNoteDurationMs(4, true, 120), 750);
  assert.equal(core.getNoteDurationMs(2, false, 60), 2000);
});

test('generateRtttlForTrack виводить крапку перед октавою (сумісність із pelikhan/pxt-rtttl) і підтримує 3-тю октаву', () => {
  const track = {
    id: 'bass_1',
    slug: 'Bass',
    defaultDuration: 4,
    defaultOctave: 3,
    notes: [
      { pitch: 'c', octave: 5, duration: 4, dotted: true },
      { pitch: 'c#', octave: 4, duration: 8, dotted: true },
      { pitch: 'p', octave: 3, duration: 2, dotted: true },
      { pitch: 'g', octave: 3, duration: 4, dotted: false }
    ]
  };
  const single = core.generateRtttlForTrack(track, 120, 'TestTune', false);
  assert.equal(single, 'TestTune:d=4,o=3,b=120:c.5,8c#.4,2p.,g');

  const multi = core.generateRtttlForTrack(track, 120, 'TestTune', true);
  assert.equal(multi, 'TestTune_Bass:d=4,o=3,b=120:c.5,8c#.4,2p.,g');

  // Явна 3-тя октава при defaultOctave = 5
  const explicitOct3 = core.generateRtttlForTrack({
    id: 's_1',
    slug: 'Soprano',
    defaultDuration: 4,
    defaultOctave: 5,
    notes: [{ pitch: 'c#', octave: 3, duration: 8, dotted: true }]
  }, 120, 'T', false);
  assert.equal(explicitOct3, 'T:d=4,o=5,b=120:8c#.3');
});

test('formatRtttlTrackTokens повертає масив токенів 1-до-1 із нотами треку', () => {
  const track = {
    id: 't_1',
    slug: 'Soprano',
    defaultDuration: 4,
    defaultOctave: 5,
    notes: [
      { pitch: 'c', octave: 5, duration: 4, dotted: false },
      { pitch: 'p', octave: 5, duration: 8, dotted: true },
      { pitch: 'a', octave: 3, duration: 2, dotted: true }
    ]
  };
  const res = core.formatRtttlTrackTokens(track, 140, 'Demo', false);
  assert.equal(res.header, 'Demo:d=4,o=5,b=140:');
  assert.deepEqual(plain(res.tokens), ['c', '8p.', '2a.3']);
  assert.equal(res.full, `${res.header}${res.tokens.join(',')}`);
});

test('parseRtttl приймає зовнішні лапки, зайві роздільники в кінці та порожній список нот', () => {
  const quoted = core.parseRtttl('  "Quoted:d=4,o=5,b=120:c,d,e;"  ');
  assert.equal(quoted.name, 'Quoted');
  assert.equal(quoted.notes.length, 3);

  const trailingComma = core.parseRtttl("  'Comma:d=8,o=4,b=110:a,b,;'  ");
  assert.equal(trailingComma.notes.length, 2);

  const empty = core.parseRtttl('Empty:d=4,o=5,b=120:');
  assert.equal(empty.name, 'Empty');
  assert.equal(empty.notes.length, 0);
});

test('parseRtttl приймає крапку до та після октави, 3-тю октаву і нормалізацію enharmonic', () => {
  const parsed = core.parseRtttl('BassTest:d=4,o=3,b=100:4c.5,8c#3.,4.e#3,b#4,p#');
  assert.equal(parsed.name, 'BassTest');
  assert.equal(parsed.defDur, 4);
  assert.equal(parsed.defOct, 3);
  assert.equal(parsed.bpm, 100);
  assert.deepEqual(plain(parsed.notes), [
    { pitch: 'c', octave: 5, duration: 4, dotted: true },
    { pitch: 'c#', octave: 3, duration: 8, dotted: true },
    { pitch: 'f', octave: 3, duration: 4, dotted: true },
    { pitch: 'c', octave: 4, duration: 4, dotted: false },
    { pitch: 'p', octave: 3, duration: 4, dotted: false }
  ]);

  assert.throws(() => core.parseRtttl('broken_without_colons'));
  assert.throws(() => core.parseRtttl('Bad:d=4,o=5,b=120:z5'));
});

test('Усі пресети парсяться без помилок, а 4-голосні пресети мають однакову кількість долей у всіх 4 голосах', () => {
  for (const [key, preset] of Object.entries(core.PRESETS)) {
    if (typeof preset === 'string') {
      const data = core.parseRtttl(preset);
      assert.ok(data.notes.length > 0, `Пресет ${key} не має нот`);
    } else {
      assert.equal(preset.tracks.length, 4, `Пресет ${key} повинен мати 4 треки`);
      const totals = preset.tracks.map(t => {
        const parsed = core.parseRtttl(t.rtttl);
        return core.buildTrackTimeline(parsed.notes).totalBeats;
      });
      const expected = totals[0];
      assert.ok(expected > 0, `Пресет ${key} має нульову тривалість`);
      totals.forEach((b, idx) => {
        assert.ok(
          Math.abs(b - expected) < 1e-6,
          `Пресет ${key}, трек ${idx}: очікувалось ${expected} долей, отримано ${b}`
        );
      });
    }
  }
});

test('parseMultiRtttl обробляє 1..4 рядки та відхиляє порожній ввід або >4 рядків', () => {
  assert.throws(() => core.parseMultiRtttl('   \n  '));
  const one = core.parseMultiRtttl('A:d=4,o=5,b=120:c,d');
  assert.equal(one.length, 1);

  const four = core.parseMultiRtttl([
    'S:d=4,o=5,b=120:c',
    'A:d=4,o=4,b=120:e',
    'T:d=4,o=4,b=120:g',
    'B:d=4,o=3,b=120:c'
  ].join('\n'));
  assert.equal(four.length, 4);

  assert.throws(() => core.parseMultiRtttl([
    '1:d=4,o=5,b=120:c',
    '2:d=4,o=5,b=120:d',
    '3:d=4,o=5,b=120:e',
    '4:d=4,o=5,b=120:f',
    '5:d=4,o=5,b=120:g'
  ].join('\n')));
});

test('getAudibleTrackIds та buildPolyphonicSchedule враховують Mute, Solo і хронологію акордів', () => {
  const tracks = [
    { id: 't1', muted: false, solo: false, waveform: 'square', volume: 0.3, notes: [{ pitch: 'c', octave: 5, duration: 4, dotted: false }] },
    { id: 't2', muted: true,  solo: false, waveform: 'triangle', volume: 0.3, notes: [{ pitch: 'e', octave: 4, duration: 4, dotted: false }] },
    { id: 't3', muted: false, solo: true,  waveform: 'square', volume: 0.3, notes: [{ pitch: 'g', octave: 4, duration: 4, dotted: false }] },
    { id: 't4', muted: true,  solo: true,  waveform: 'triangle', volume: 0.3, notes: [{ pitch: 'c', octave: 3, duration: 4, dotted: false }] }
  ];

  // Коли увімкнений Solo хоча б на одному треку, звучать лише Solo
  assert.deepEqual(plain(core.getAudibleTrackIds(tracks)), ['t3', 't4']);

  tracks[2].solo = false;
  tracks[3].solo = false;
  assert.deepEqual(plain(core.getAudibleTrackIds(tracks)), ['t1', 't3']);

  const sched = core.buildPolyphonicSchedule(tracks, 120, 0, null);
  assert.equal(sched.audibleCount, 2);
  assert.equal(sched.events.length, 2);
  assert.equal(sched.events[0].startSec, 0);
  assert.equal(sched.events[1].startSec, 0);
  assert.equal(sched.totalDurationSec, 0.5);
});

test('Геометрія нотного стану: скрипковий/басовий ключ, додаткові лінійки, штилі, дієзи і транспозиція', () => {
  // Скрипковий ключ: нижня лінійка = E4 (offset 0), C4 = -2 (додаткова лінійка), B4 = 4, C5 = 5
  assert.equal(core.getStaffOffset('e', 4, 'treble'), 0);
  assert.equal(core.getStaffOffset('c', 4, 'treble'), -2);
  assert.deepEqual(plain(core.getLedgerLineOffsets(-2)), [-2]);
  assert.deepEqual(plain(core.getLedgerLineOffsets(12)), [10, 12]);
  assert.equal(core.getStemDirection(3), 'up');
  assert.equal(core.getStemDirection(4), 'down');

  // Басовий ключ: нижня лінійка = G2, F3 = 6, C4 = 10
  assert.equal(core.getStaffOffset('c', 3, 'bass'), 3);
  assert.equal(core.getStaffOffset('c', 4, 'bass'), 10);

  // Зворотне перетворення + безпечний дієз (не створює e# чи b#)
  assert.deepEqual(plain(core.offsetToPitch(0, 'treble', false)), { pitch: 'e', octave: 4 });
  assert.deepEqual(plain(core.offsetToPitch(0, 'treble', true)), { pitch: 'e', octave: 4 });
  assert.deepEqual(plain(core.offsetToPitch(1, 'treble', true)), { pitch: 'f#', octave: 4 });
  assert.deepEqual(plain(core.offsetToPitch(3, 'bass', true)), { pitch: 'c#', octave: 3 });

  // Зсув на півтон
  const up = core.transposeNoteSemitones({ pitch: 'e', octave: 4, duration: 4, dotted: false }, 1);
  assert.equal(up.pitch, 'f');
  assert.equal(up.octave, 4);
  const down = core.transposeNoteSemitones({ pitch: 'c', octave: 4, duration: 4, dotted: false }, -1);
  assert.equal(down.pitch, 'b');
  assert.equal(down.octave, 3);
});

test('buildBeatXMap вирівнює спільні долі різних треків вертикально та дотримується minGap', () => {
  const t1 = {
    id: 'soprano',
    notes: [
      { pitch: 'c', octave: 5, duration: 16, dotted: false },
      { pitch: 'd', octave: 5, duration: 16, dotted: false },
      { pitch: 'e', octave: 5, duration: 8, dotted: false },
      { pitch: 'f', octave: 5, duration: 2, dotted: false }
    ]
  };
  const t2 = {
    id: 'bass',
    notes: [
      { pitch: 'c', octave: 3, duration: 4, dotted: false },
      { pitch: 'g', octave: 3, duration: 2, dotted: false }
    ]
  };
  const map = core.buildBeatXMap([t1, t2], { startX: 100, pxPerBeat: 40, minGap: 34 });
  // Позиція 1-ї долі (beat 1) однакова для обох треків і >= 100 + 3*34 (через 1/16, 1/16, 1/8)
  const x0 = map.getX(0);
  const x025 = map.getX(0.25);
  const x05 = map.getX(0.5);
  const x1 = map.getX(1);
  assert.equal(x0, 100);
  assert.ok(x025 - x0 >= 34);
  assert.ok(x05 - x025 >= 34);
  assert.ok(x1 - x05 >= 34);
});

test('KB_LAYOUT_TWO_HANDS та KB_LAYOUT_SINGLE не мають колізій клавіш і коректно розвʼязують обидві руки', () => {
  const twoHands = core.getKeyboardLayoutMap('two_hands');
  const single = core.getKeyboardLayoutMap('single');

  assert.equal(Object.keys(twoHands).length, 29);
  assert.equal(Object.keys(single).length, 13);

  // Ліва рука (Z, C, B — акорд «через одну клавішу» у базовій октаві 4)
  assert.deepEqual(plain(core.resolveKeyboardNote('KeyZ', 'two_hands', 4)), { pitch: 'c', octave: 4, label: 'Z', hand: 'left' });
  assert.deepEqual(plain(core.resolveKeyboardNote('KeyC', 'two_hands', 4)), { pitch: 'e', octave: 4, label: 'C', hand: 'left' });
  assert.deepEqual(plain(core.resolveKeyboardNote('KeyB', 'two_hands', 4)), { pitch: 'g', octave: 4, label: 'B', hand: 'left' });

  // Права рука (Q, E, T — октава +1, та I, O, P — октава +2)
  assert.deepEqual(plain(core.resolveKeyboardNote('KeyQ', 'two_hands', 4)), { pitch: 'c', octave: 5, label: 'Q', hand: 'right' });
  assert.deepEqual(plain(core.resolveKeyboardNote('KeyE', 'two_hands', 4)), { pitch: 'e', octave: 5, label: 'E', hand: 'right' });
  assert.deepEqual(plain(core.resolveKeyboardNote('KeyT', 'two_hands', 4)), { pitch: 'g', octave: 5, label: 'T', hand: 'right' });
  assert.deepEqual(plain(core.resolveKeyboardNote('KeyI', 'two_hands', 4)), { pitch: 'c', octave: 6, label: 'I', hand: 'right' });
  assert.deepEqual(plain(core.resolveKeyboardNote('KeyP', 'two_hands', 4)), { pitch: 'e', octave: 6, label: 'P', hand: 'right' });

  // Обмеження MAX_OCTAVE = 7
  assert.equal(core.resolveKeyboardNote('KeyI', 'two_hands', 6), null);
  assert.deepEqual(plain(core.resolveKeyboardNote('KeyQ', 'two_hands', 6)), { pitch: 'c', octave: 7, label: 'Q', hand: 'right' });

  // 1-октавна розкладка
  assert.deepEqual(plain(core.resolveKeyboardNote('KeyA', 'single', 5)), { pitch: 'c', octave: 5, label: 'A', hand: 'right' });
  assert.deepEqual(plain(core.resolveKeyboardNote('KeyK', 'single', 5)), { pitch: 'c', octave: 6, label: 'K', hand: 'right' });

  const hints = core.buildPianoKeyHints('two_hands', 4);
  assert.deepEqual(plain(hints['c:4']), { label: 'Z', hand: 'left' });
  assert.deepEqual(plain(hints['c:5']), { label: 'Q', hand: 'right' });
  assert.deepEqual(plain(hints['e:6']), { label: 'P', hand: 'right' });
});

test('decomposeBeatsToRests точно розкладає проміжки долей у стандартні RTTTL-паузи', () => {
  assert.deepEqual(plain(core.decomposeBeatsToRests(0, 5)), []);

  const gaps = [0.125, 0.1875, 0.25, 0.3125, 0.4375, 0.5, 0.75, 1, 1.5, 2.5, 3, 4, 5.5];
  gaps.forEach(gap => {
    const rests = core.decomposeBeatsToRests(gap, 4);
    assert.ok(rests.length > 0, `Очікувались паузи для gap=${gap}`);
    const sum = rests.reduce((s, r) => {
      assert.equal(r.pitch, 'p');
      assert.equal(r.octave, 4);
      return s + core.getNoteBeats(r.duration, r.dotted);
    }, 0);
    assert.ok(Math.abs(sum - gap) < 1e-9, `Для gap=${gap} сума пауз = ${sum}`);
  });
});

test('normalizeChordNotes дедуплікує, ігнорує паузи, сортує зверху вниз і обрізає >4 нот зі збереженням баса', () => {
  const res = core.normalizeChordNotes([
    { pitch: 'p', octave: 5 },
    { pitch: 'c', octave: 4 },
    { pitch: 'g', octave: 5 },
    { pitch: 'c', octave: 4 },
    { pitch: 'c', octave: 3 },
    { pitch: 'e', octave: 5 },
    { pitch: 'c', octave: 5 }
  ], 4);

  assert.equal(res.truncatedCount, 1);
  assert.deepEqual(plain(res.notes), [
    { pitch: 'g', octave: 5 },
    { pitch: 'e', octave: 5 },
    { pitch: 'c', octave: 5 },
    { pitch: 'c', octave: 3 }
  ]);
});

test('planChordStep розкладає тризвуки та дворучні акорди по треках SATB, вирівнює паузами і дає валідний RTTTL', () => {
  // 1) Тризвук «через одну клавішу» (До5 + Мі5 + Соль5) на 1 порожньому треку
  const tracks1 = [{ id: 's1', templateId: 'soprano', clef: 'treble', defaultOctave: 5, notes: [] }];
  const plan1 = core.planChordStep(tracks1, [
    { pitch: 'c', octave: 5 },
    { pitch: 'e', octave: 5 },
    { pitch: 'g', octave: 5 }
  ], 4, false, { activeTrackIndex: 0 });

  assert.deepEqual(plain(plan1.newTrackTemplateIndices), [1, 2]); // Alto, Tenor
  assert.equal(plan1.perTrackAdditions.length, 3);
  assert.deepEqual(plain(plan1.perTrackAdditions.map(a => a.stepNote)), [
    { pitch: 'g', octave: 5, duration: 4, dotted: false },
    { pitch: 'e', octave: 5, duration: 4, dotted: false },
    { pitch: 'c', octave: 5, duration: 4, dotted: false }
  ]);

  // 2) Дворучний 4-нотний акорд після 3 долей у Сопрано -> нові треки отримують 2p. (3 долі)
  const tracks2 = [{
    id: 's1', templateId: 'soprano', clef: 'treble', defaultOctave: 5,
    notes: [
      { pitch: 'c', octave: 5, duration: 2, dotted: false },
      { pitch: 'd', octave: 5, duration: 4, dotted: false }
    ]
  }];
  const plan2 = core.planChordStep(tracks2, [
    { pitch: 'c', octave: 3 },
    { pitch: 'c', octave: 4 },
    { pitch: 'e', octave: 5 },
    { pitch: 'g', octave: 5 }
  ], 4, false, { activeTrackIndex: 0 });

  assert.equal(plan2.targetBeat, 3);
  assert.deepEqual(plain(plan2.newTrackTemplateIndices), [1, 2, 3]);
  assert.equal(plan2.perTrackAdditions[0].paddingRests.length, 0);
  assert.equal(plan2.perTrackAdditions[3].needBassClef, true);
  plan2.perTrackAdditions.slice(1).forEach(add => {
    const padBeats = add.paddingRests.reduce((s, r) => s + core.getNoteBeats(r.duration, r.dotted), 0);
    assert.equal(padBeats, 3);
  });

  // 3) 2-нотний інтервал із басом (c3 + g5) при 4 треках SATB -> g5 у Сопрано, паузи в Альті/Тенорі, c3 у Басі
  const satb = [
    { id: 's', templateId: 'soprano', clef: 'treble', defaultOctave: 5, notes: [] },
    { id: 'a', templateId: 'alto', clef: 'treble', defaultOctave: 4, notes: [] },
    { id: 't', templateId: 'tenor', clef: 'treble', defaultOctave: 4, notes: [] },
    { id: 'b', templateId: 'bass', clef: 'bass', defaultOctave: 3, notes: [] }
  ];
  const planBass = core.planChordStep(satb, [
    { pitch: 'c', octave: 3 },
    { pitch: 'g', octave: 5 }
  ], 4, false, { activeTrackIndex: 0 });
  assert.equal(planBass.perTrackAdditions[0].stepNote.pitch, 'g');
  assert.equal(planBass.perTrackAdditions[1].isRest, true);
  assert.equal(planBass.perTrackAdditions[2].isRest, true);
  assert.equal(planBass.perTrackAdditions[3].stepNote.pitch, 'c');
  assert.equal(planBass.perTrackAdditions[3].stepNote.octave, 3);

  // 4) 2-нотний інтервал у 5-й октаві (c5 + e5) при 4 треках SATB -> e5 в Сопрано, c5 в Альті, паузи в Тенорі/Басі
  const planUpper = core.planChordStep(satb, [
    { pitch: 'c', octave: 5 },
    { pitch: 'e', octave: 5 }
  ], 8, true, { activeTrackIndex: 0 });
  assert.equal(planUpper.perTrackAdditions[0].stepNote.pitch, 'e');
  assert.equal(planUpper.perTrackAdditions[1].stepNote.pitch, 'c');
  assert.equal(planUpper.perTrackAdditions[2].isRest, true);
  assert.equal(planUpper.perTrackAdditions[3].isRest, true);

  // 5) Генерація RTTTL і зворотний парсинг після застосування плану 2
  const applied = satb.map((tr, i) => ({
    ...tr,
    slug: tr.templateId,
    defaultDuration: 4,
    notes: [...(i === 0 ? tracks2[0].notes : []), ...plan2.perTrackAdditions[i].paddingRests, plan2.perTrackAdditions[i].stepNote]
  }));
  applied.forEach(tr => {
    const rtttl = core.generateRtttlForTrack(tr, 120, 'ChordTest', true);
    const parsed = core.parseRtttl(rtttl);
    const total = core.buildTrackTimeline(parsed.notes).totalBeats;
    assert.equal(total, 4);
  });
});

test('Своя розкладка: призначення клавіш 1-до-1, копіювання Старої/Нової та санітизація', () => {
  assert.equal(core.isBindableKeyCode('KeyQ'), true);
  assert.equal(core.isBindableKeyCode('Digit2'), true);
  assert.equal(core.isBindableKeyCode('Comma'), true);
  assert.equal(core.isBindableKeyCode('Numpad1'), true);
  assert.equal(core.isBindableKeyCode('Space'), false);
  assert.equal(core.isBindableKeyCode('Enter'), false);
  assert.equal(core.isBindableKeyCode('Escape'), false);
  assert.equal(core.isBindableKeyCode('ShiftLeft'), false);
  assert.equal(core.isBindableKeyCode('ArrowUp'), false);
  assert.equal(core.isBindableKeyCode('F1'), false);

  // Копіювання Старої (A–K) та Нової (2 руки) у свою карту
  const oldCustom = core.materializeLayoutToCustomMap('single', 4);
  assert.equal(Object.keys(oldCustom).length, 13);
  assert.deepEqual(plain(oldCustom.KeyA), { pitch: 'c', octave: 4, label: 'A', hand: 'right' });
  assert.deepEqual(plain(oldCustom.KeyK), { pitch: 'c', octave: 5, label: 'K', hand: 'right' });

  const newCustom = core.materializeLayoutToCustomMap('two_hands', 6);
  assert.equal(newCustom.KeyI, undefined); // октава 8 відсікається
  assert.deepEqual(plain(newCustom.KeyQ), { pitch: 'c', octave: 7, label: 'Q', hand: 'right' });

  // Призначення, перепризначення без колізій та іммутабельність
  const initial = {};
  const r1 = core.setCustomKeyBinding(initial, 'KeyQ', 'c', 3);
  assert.equal(r1.ok, true);
  assert.deepEqual(plain(initial), {});

  const r2 = core.setCustomKeyBinding(r1.map, 'Numpad5', 'f#', 7);
  assert.equal(r2.ok, true);
  assert.equal(r2.map.Numpad5.label, 'N5');

  // Перепризначення іншої клавіші на c3 замінює стару (KeyQ)
  const r3 = core.setCustomKeyBinding(r2.map, 'Comma', 'c', 3);
  assert.equal(r3.ok, true);
  assert.equal(r3.replacedCode, 'KeyQ');
  assert.equal(r3.map.KeyQ, undefined);
  assert.equal(r3.map.Comma.label, ',');

  // Відхилення зарезервованої клавіші та паузи
  const badKey = core.setCustomKeyBinding(r3.map, 'Space', 'd', 4);
  assert.equal(badKey.ok, false);
  const badPitch = core.setCustomKeyBinding(r3.map, 'KeyZ', 'p', 4);
  assert.equal(badPitch.ok, false);

  // resolveKeyboardNote і buildPianoKeyHints для 'custom' не залежать від baseOctave
  assert.deepEqual(plain(core.resolveKeyboardNote('Comma', 'custom', 6, r3.map)), {
    pitch: 'c', octave: 3, label: ',', hand: 'custom'
  });
  const hints = core.buildPianoKeyHints('custom', 6, r3.map);
  assert.deepEqual(plain(hints['c:3']), { label: ',', hand: 'custom' });
  assert.deepEqual(plain(hints['f#:7']), { label: 'N5', hand: 'custom' });

  const octInfo = core.getCustomKeyMapOctaves(r3.map);
  assert.deepEqual(plain(octInfo), { hasOct3: true, hasOct7: true, count: 2 });

  // Видалення прив'язки
  const found = core.findBoundCodeForNote(r3.map, 'f#', 7);
  assert.equal(found.code, 'Numpad5');
  const removed = core.removeCustomKeyBindingForNote(r3.map, 'f#', 7);
  assert.equal(removed.removedCode, 'Numpad5');
  assert.equal(removed.map.Numpad5, undefined);

  // Санітизація захищає label від XSS та відкидає дублікати нот
  const dirty = core.sanitizeCustomKeyMap({
    KeyA: { pitch: 'e', octave: 5, label: '<script>alert(1)</script>', hand: 'bad' },
    KeyB: { pitch: 'e', octave: 5, label: 'B', hand: 'left' }, // дублікат e:5
    Space: { pitch: 'g', octave: 5, label: 'Space' }
  });
  assert.deepEqual(plain(dirty), {
    KeyA: { pitch: 'e', octave: 5, label: 'A', hand: 'custom' }
  });
});

test('Експорт та імпорт усіх налаштувань (round-trip без витоку нот мелодії)', () => {
  const customMap = core.setCustomKeyBinding(
    core.setCustomKeyBinding({}, 'KeyQ', 'c', 3, 'left').map,
    'Numpad9', 'a#', 7, 'custom'
  ).map;

  const fullState = {
    name: 'SecretSongTitle',
    viewMode: 'staff',
    bpm: 148,
    currentDuration: 8,
    currentDotted: true,
    currentSharp: true,
    mode: 'practice',
    chordInputMode: true,
    showLatin: false,
    kbLayout: 'custom',
    kbOctave: 3,
    showOctave3: true,
    showOctave7: true,
    customKeyMap: customMap,
    staffViewMode: 'score',
    highlightActiveTrack: false,
    dimOtherTracks: false,
    showStaffLabels: false,
    tracks: [
      {
        id: 's_1',
        templateId: 'soprano',
        name: 'Голос1',
        slug: 'Lead',
        clef: 'treble',
        defaultDuration: 8,
        defaultOctave: 5,
        waveform: 'triangle',
        volume: 0.72,
        muted: false,
        solo: true,
        notes: [{ pitch: 'c', octave: 5, duration: 4, dotted: false }]
      },
      {
        id: 'b_2',
        templateId: 'bass',
        name: 'БасПро',
        slug: 'BassPro',
        clef: 'bass',
        defaultDuration: 2,
        defaultOctave: 3,
        waveform: 'square',
        volume: 0.55,
        muted: true,
        solo: false,
        notes: [{ pitch: 'c', octave: 3, duration: 2, dotted: false }]
      }
    ]
  };

  const json = core.serializeSettingsExport(fullState, '2026-12-08T10:00:00.000Z');
  const rawObj = JSON.parse(json);

  assert.equal(rawObj.format, core.SETTINGS_SCHEMA_FORMAT);
  assert.equal(rawObj.version, core.SETTINGS_SCHEMA_VERSION);
  assert.equal(rawObj.exportedAt, '2026-12-08T10:00:00.000Z');
  assert.equal(rawObj.settings.name, undefined);
  assert.equal(rawObj.settings.tracks, undefined);
  assert.equal(json.includes('SecretSongTitle'), false);

  const imported = core.parseSettingsImport(json);
  assert.deepEqual(plain(imported.settings), plain(rawObj.settings));
  assert.equal(imported.settings.kbLayout, 'custom');
  assert.equal(imported.settings.customKeyMap.Numpad9.label, 'N9');
  assert.equal(imported.settings.trackSettings.length, 2);
  assert.equal(imported.settings.trackSettings[1].clef, 'bass');
  assert.equal(imported.settings.trackSettings[1].muted, true);
});

test('parseSettingsImport підтримує частковий JSON, клампить значення та відхиляє некоректний ввід', () => {
  const partial = core.parseSettingsImport(JSON.stringify({
    bpm: 999,
    kbOctave: 1,
    kbLayout: 'single',
    trackSettings: [{ volume: 2.5, defaultOctave: 9, defaultDuration: 16 }]
  }));

  assert.equal(partial.settings.bpm, 300);
  assert.equal(partial.settings.kbOctave, 3);
  assert.equal(partial.settings.kbLayout, 'single');
  assert.equal(partial.settings.trackSettings[0].volume, 1);
  assert.equal(partial.settings.trackSettings[0].defaultOctave, 7);
  assert.equal(partial.settings.trackSettings[0].defaultDuration, 16);
  assert.equal(partial.settings.showLatin, undefined);

  assert.throws(() => core.parseSettingsImport(''));
  assert.throws(() => core.parseSettingsImport('{broken'));
  assert.throws(() => core.parseSettingsImport('[]'));
  assert.throws(() => core.parseSettingsImport(JSON.stringify({ format: 'other-app', settings: { bpm: 120 } })));
  assert.throws(() => core.parseSettingsImport(JSON.stringify({ unknownField: 123 })));
});

test('живий ввід: акорди без обмеження кількості клавіш, а звичайний набір мелодії не склеюється', () => {
  const press = (cap, id, pitch, oct, t) => core.pressLiveChordNote(cap, id, pitch, oct, t);
  const rel = (cap, id, t) => plain(core.releaseLiveChordNote(cap, id, t));

  // X і S утримуються, D натиснуто через 600 мс — один акорд, хоч би яку клавішу відпустили першою
  for (const order of [['KeyD', 'KeyX', 'KeyS'], ['KeyX', 'KeyS', 'KeyD'], ['KeyS', 'KeyD', 'KeyX']]) {
    const cap = core.createLiveChordCapture();
    press(cap, 'key:KeyX', 'd', 4, 0);
    press(cap, 'key:KeyS', 'c#', 4, 20);
    assert.equal(press(cap, 'key:KeyD', 'd#', 4, 600), 3);
    assert.deepEqual(rel(cap, `key:${order[0]}`, 900), []);
    assert.deepEqual(rel(cap, `key:${order[1]}`, 910), []);
    const out = rel(cap, `key:${order[2]}`, 920);
    assert.equal(out.length, 1);
    assert.deepEqual(out[0].map(n => n.pitch).sort(), ['c#', 'd', 'd#']);
  }

  // Коротко натиснута D, поки X і S утримуються, теж входить в акорд
  const tap = core.createLiveChordCapture();
  press(tap, 'key:KeyX', 'd', 4, 0);
  press(tap, 'key:KeyS', 'c#', 4, 10);
  press(tap, 'key:KeyD', 'd#', 4, 500);
  assert.deepEqual(rel(tap, 'key:KeyD', 560), []);
  rel(tap, 'key:KeyX', 900);
  assert.equal(rel(tap, 'key:KeyS', 905)[0].length, 3);

  // 7 клавіш + 2 пальці одночасно — жодна нота не губиться (та сама нота двома пальцями не дублюється)
  const many = core.createLiveChordCapture();
  const codes = ['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM'];
  codes.forEach((c, i) => press(many, `key:${c}`, ['c', 'd', 'e', 'f', 'g', 'a', 'b'][i], 4, i * 10));
  press(many, 'ptr:7', 'c', 5, 70);
  assert.equal(press(many, 'ptr:8', 'c', 5, 75), 9);
  codes.forEach(c => assert.deepEqual(rel(many, `key:${c}`, 500), []));
  assert.deepEqual(rel(many, 'ptr:7', 510), []);
  const big = rel(many, 'ptr:8', 520);
  assert.equal(big.length, 1);
  assert.equal(big[0].length, 8);

  // Набір мелодії «внахлест»: наступна клавіша натиснута за 40 мс до відпускання попередньої — окремі ноти по порядку
  const legato = core.createLiveChordCapture();
  const melody = [['KeyZ', 'c'], ['KeyX', 'd'], ['KeyC', 'e'], ['KeyV', 'f'], ['KeyB', 'g']];
  const got = [];
  melody.forEach(([code, pitch], i) => {
    press(legato, `key:${code}`, pitch, 4, i * 160);
    if (i > 0) rel(legato, `key:${melody[i - 1][0]}`, i * 160 + 40).forEach(b => got.push(b));
  });
  rel(legato, 'key:KeyB', 4 * 160 + 120).forEach(b => got.push(b));
  assert.deepEqual(got.map(b => b.map(n => n.pitch)), [['c'], ['d'], ['e'], ['f'], ['g']]);

  // Звичайні окремі натискання — окремі ноти
  const solo = core.createLiveChordCapture();
  press(solo, 'key:KeyZ', 'c', 4, 0);
  assert.deepEqual(rel(solo, 'key:KeyZ', 100), [[{ pitch: 'c', octave: 4 }]]);

  // Втрата фокусу відпускає все й віддає зібране
  const blur = core.createLiveChordCapture();
  press(blur, 'key:KeyZ', 'c', 4, 0);
  press(blur, 'key:KeyC', 'e', 4, 10);
  assert.equal(plain(core.releaseAllLiveChordNotes(blur, 50))[0].length, 2);
  assert.deepEqual(plain(blur.held), {});
  assert.deepEqual(plain(blur.entries), []);
});

test('isNoteFlashed підсвічує лише щойно додану ноту, а не старі ноти тієї ж висоти', () => {
  const notes = ['c', 'c', 'e', 'c'];
  const flashed = notes.map((_, i) => core.isNoteFlashed({ t1: 3 }, 't1', i));
  assert.deepEqual(flashed, [false, false, false, true]);
  assert.equal(core.isNoteFlashed({ t1: 3 }, 't2', 3), false);
  assert.equal(core.isNoteFlashed({}, 't1', 0), false);
  assert.equal(core.isNoteFlashed({ t1: 0, t2: 1 }, 't2', 1), true);
});

test('getAutoScrollLeft прокручує нотний стан до нової ноти лише коли вона поза видимою зоною', () => {
  assert.equal(core.getAutoScrollLeft(300, 0, 760, 80), 0);
  assert.equal(core.getAutoScrollLeft(1500, 0, 760, 80), 820);
  assert.equal(core.getAutoScrollLeft(100, 900, 760, 80), 20);
  assert.equal(core.getAutoScrollLeft(50, 900, 760, 80), 0);
  assert.equal(core.getAutoScrollLeft(1500, 0, 0, 80), 0);
});
