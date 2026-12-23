import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const main = readFileSync(new URL('../src/main.jsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');

test('interface-design message names and purposes expose full text via title', () => {
  assert.match(main, /<td><strong className="message-list-ellipsis" title=\{generatedNameOf\(message\)\}>\{generatedNameOf\(message\)\}<\/strong><\/td>/);
  assert.match(main, /<td><span className="message-list-ellipsis" title=\{message\.name \|\| ''\}>\{message\.name \|\| '-'\}<\/span><\/td>/);
  assert.match(main, /<table className="design-message-table">/);
});

test('other message list uses same single-line truncation without modifying its actions', () => {
  assert.match(main, /<table className="message-crud-table">/);
  assert.match(main, /<strong className="message-list-ellipsis" title=\{generatedNameOf\(message\)\}><code>/);
  assert.match(main, /<td><span className="message-list-ellipsis" title=\{message\.name \|\| ''\}>/);
  assert.match(main, /title="메시지 복사"/);
  assert.match(main, /title="메시지 삭제"/);
});

test('text is clipped inside its column and never wraps into a taller row', () => {
  assert.match(css, /\.design-message-table td:nth-child\(3\),[\s\S]*?\.message-crud-table td:nth-child\(4\) \{\s*overflow: hidden;/);
  assert.match(css, /\.message-list-ellipsis \{[^}]*display: block;[^}]*overflow: hidden;[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap;/);
  assert.match(css, /\.message-crud-table td:nth-child\(3\),\s*\.message-crud-table td:nth-child\(4\) \{\s*max-width: 190px;/);
});
