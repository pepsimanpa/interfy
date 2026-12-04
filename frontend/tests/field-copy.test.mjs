import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  filterCopyMessages, filterCopyFields, isUncopyableFieldReference,
  uniqueCopiedFieldName, copyFieldsIntoDraft,
} from '../src/fieldCopy.js';

const samples = [
  { id: 1, definition_type: 'STRUCT', struct_name: 'T_STATUS', name: '장비 상태정보', fields: [
    { id: 11, name: 'status', type: 'uint8', type_kind: 'BASIC', purpose: '상태', value_range: '0: 정상\n1: 경고', unit: '', note: '검증', is_array: false, order_index: 1 },
    { id: 12, name: 'timestamp', type: 'uint32', type_kind: 'BASIC', purpose: '시각', value_range: '', unit: 'ms', note: '', order_index: 2 },
  ] },
  { id: 2, definition_type: 'STRUCT', struct_name: 'T_POSITION', name: '위치 정보', fields: [
    { id: 21, name: 'latitude', type: 'double', type_kind: 'BASIC', purpose: '위도', value_range: '-90~90', unit: 'deg', note: '', array_dimensions: '2,3', order_index: 1 },
  ] },
  { id: 3, definition_type: 'STRUCT', struct_name: 'T_DEST', name: '대상', fields: [] },
  { id: 4, definition_type: 'ENUM', struct_name: 'E_STATUS', name: 'Enum', fields: [] },
];

test('message picker filters case-insensitively on structure name and Korean purpose', () => {
  assert.deepEqual(filterCopyMessages(samples, 'position', 3).map(m => m.id), [2]);
  assert.deepEqual(filterCopyMessages(samples, '상태정보', 3).map(m => m.id), [1]);
  assert.deepEqual(filterCopyMessages(samples, '', 3).map(m => m.id), [1, 2]);
  assert.equal(filterCopyMessages(samples, 'T_DEST', 3).length, 0);
});

test('field picker filters name, type, purpose, range and units', () => {
  const fields = [...samples[0].fields, ...samples[1].fields];
  assert.deepEqual(filterCopyFields(fields, 'TIMESTAMP').map(f => f.name), ['timestamp']);
  assert.deepEqual(filterCopyFields(fields, 'uint8').map(f => f.name), ['status']);
  assert.deepEqual(filterCopyFields(fields, '위도').map(f => f.name), ['latitude']);
  assert.deepEqual(filterCopyFields(fields, '경고').map(f => f.name), ['status']);
  assert.deepEqual(filterCopyFields(fields, 'deg').map(f => f.name), ['latitude']);
});

test('bulk copy creates independent draft rows, preserves metadata, and handles duplicate names', () => {
  let n = 0;
  const existing = [{ id: 501, name: 'status', order_index: 1 }];
  const next = copyFieldsIntoDraft({
    sourceFields: [samples[0].fields[0], samples[0].fields[1], samples[0].fields[0]],
    currentFields: existing, destinationMessageId: 3, messages: samples,
    normalizeField: field => ({ ...field }),
    createClientId: () => `temp-${++n}`,
  });
  assert.deepEqual(next.map(f => f.name), ['status', 'status_1', 'timestamp', 'status_2']);
  assert.deepEqual(next.map(f => f.order_index), [1, 2, 3, 4]);
  assert.deepEqual(next.slice(1).map(f => f.client_id), ['temp-1', 'temp-2', 'temp-3']);
  assert.equal(next[1].id, undefined);
  assert.equal(next[1].value_range, '0: 정상\n1: 경고');
  assert.equal(next[1].purpose, '상태');
  assert.equal(next[1].note, '검증');
  assert.equal(samples[0].fields[0].client_id, undefined);
  assert.equal(samples[0].fields[0].name, 'status');
  assert.strictEqual(next[0].id, 501);
});

test('existing copy order and multi-dimensional array values are preserved', () => {
  const next = copyFieldsIntoDraft({
    sourceFields: samples[1].fields, currentFields: [], destinationMessageId: 3,
    messages: samples, normalizeField: field => ({ ...field }),
    createClientId: () => 'tmp-new',
  });
  assert.equal(next[0].array_dimensions, '2,3');
  assert.equal(next[0].unit, 'deg');
  assert.equal(next[0].id, undefined);
});

test('copy names are case-insensitive and trimmed to 120 characters', () => {
  const used = new Set(['status', 'status_1']);
  assert.equal(uniqueCopiedFieldName('STATUS', used), 'STATUS_2');
  const base = 'a'.repeat(120);
  assert.equal(uniqueCopiedFieldName(base, new Set([base])), 'a'.repeat(118) + '_1');
});

test('reference preservation rejects self and transitive message cycles but permits valid Enum refs', () => {
  const graph = [
    { id: 3, fields: [] },
    { id: 5, fields: [{ type_kind: 'MESSAGE', ref_message_id: 6 }] },
    { id: 6, fields: [{ type_kind: 'MESSAGE', ref_message_id: 3 }] },
    { id: 7, fields: [] },
    { id: 8, definition_type: 'ENUM', fields: [] },
  ];
  assert.equal(isUncopyableFieldReference({ type_kind: 'MESSAGE', ref_message_id: 3 }, 3, graph), true);
  assert.equal(isUncopyableFieldReference({ type_kind: 'MESSAGE', ref_message_id: 5 }, 3, graph), true);
  assert.equal(isUncopyableFieldReference({ type_kind: 'MESSAGE', ref_message_id: 7 }, 3, graph), false);
  assert.equal(isUncopyableFieldReference({ type_kind: 'ENUM', ref_message_id: 8 }, 3, graph), false);
  assert.equal(isUncopyableFieldReference({ type_kind: 'MESSAGE', ref_message_id: 999 }, 3, graph), true);
  assert.throws(() => copyFieldsIntoDraft({
    sourceFields: [{ name: 'circular', type_kind: 'MESSAGE', ref_message_id: 5 }],
    currentFields: [], destinationMessageId: 3, messages: graph,
    normalizeField: field => field, createClientId: () => 't',
  }), /복사할 수 없는/);
});

test('popover is anchored beside +, keeps selections while filtering, and stages changes before save', () => {
  const main = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');
  const picker = readFileSync(new URL('../src/FieldCopyPicker.jsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/fieldCopy.css', import.meta.url), 'utf8');
  assert.match(main, /className="field-copy-launch"/);
  assert.match(main, /<Copy size=\{14\}/);
  assert.match(main, /copyFieldsIntoDraft\(/);
  assert.match(main, /setDraftFields\(nextFields\)/);
  assert.match(main, /validateFieldDraftList\(nextFields\)/);
  assert.match(picker, /filterCopyMessages\(/);
  assert.match(picker, /filterCopyFields\(/);
  assert.match(picker, /availableVisible\.map\(row => row\.key\)/);
  assert.match(picker, /\[\.\.\.new Set\(\[\.\.\.current, \.\.\.visibleKeys\]\)\]/);
  assert.match(picker, /selectedKeys\.includes\(row\.key\)/);
  assert.match(picker, /createPortal\(/);
  assert.match(css, /position: fixed/);
});
