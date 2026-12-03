import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const fromFrontend = relative => readFileSync(new URL(relative, import.meta.url), 'utf8');
const app = fromFrontend('../src/main.jsx');
const styles = fromFrontend('../src/style.css');
const editor = fromFrontend('../public/Interfy-Partner-Editor.html');
const vite = fromFrontend('../vite.config.js');
const backend = fromFrontend('../../backend/app/main.py');
const frontendPackage = JSON.parse(fromFrontend('../package.json'));
const offlineVersion = JSON.parse(fromFrontend('../partner-editor.version.json'));

test('both products maintain separate version declarations', () => {
  assert.match(frontendPackage.version, /^\d+\.\d+\.\d+$/);
  assert.match(offlineVersion.version, /^\d+\.\d+\.\d+$/);
  assert.match(vite, /frontendVersion.*package\.json/);
  assert.match(vite, /partnerEditorVersion.*partner-editor\.version\.json/);
  assert.match(vite, /__INTERFY_BUILD_INFO__/);
});

test('About on project selection is triggered by the Interfy brand only', () => {
  assert.match(app, /function InterfyAboutDialog\(/);
  assert.match(app, /className="landing-title interfy-about-trigger"/);
  assert.match(app, /onClick=\{\(\) => setShowAbout\(true\)\}/);
  assert.match(app, /showAbout && <InterfyAboutDialog/);
  assert.match(app, /role="dialog" aria-modal="true" aria-labelledby="interfy-about-title"/);
  assert.match(app, /event\.key === 'Escape'/);
  assert.match(app, /event\.target === event\.currentTarget/);
  for (const label of ['Interfy 버전', '오프라인 편집기 버전', '빌드 일자', 'Git Commit', '서버 API 버전']) {
    assert.ok(app.includes(label));
  }
  assert.match(styles, /\.interfy-about-backdrop \{/);
  assert.match(styles, /:root\[data-theme="dark"\] \.interfy-about-dialog/);
});

test('offline editor About is fully self-contained and keyboard closable', () => {
  assert.match(editor, /id="about-open"/);
  assert.match(editor, /role="dialog" aria-modal="true" aria-labelledby="about-heading"/);
  assert.match(editor, /__INTERFY_PARTNER_VERSION__/);
  assert.match(editor, /__INTERFY_BUILD_TIMESTAMP__/);
  assert.match(editor, /__INTERFY_BUILD_COMMIT__/);
  assert.match(editor, /id="about-close"/);
  assert.match(editor, /about-backdrop.*hidden/);
  assert.match(editor, /event\.key==='Escape'/);
  assert.match(editor, /function closeAbout\(/);
  assert.match(editor, /\.about-overlay\[hidden\]\{display:none\}/);
  const start = editor.indexOf('<script>') + '<script>'.length;
  const end = editor.indexOf('</script>', start);
  assert.ok(start > 0 && end > start);
  assert.doesNotThrow(() => new Function(editor.slice(start, end)));
});

test('offline HTML download is stamped in Vite development and production builds', () => {
  assert.match(vite, /function stampedPartnerEditor\(/);
  assert.match(vite, /configureServer\(server\)/);
  assert.match(vite, /closeBundle\(\)/);
  assert.match(vite, /dist\/Interfy-Partner-Editor\.html/);
  assert.match(vite, /replaceAll\('__INTERFY_PARTNER_VERSION__'/);
  assert.match(vite, /replaceAll\('__INTERFY_BUILD_TIMESTAMP__'/);
  assert.match(vite, /replaceAll\('__INTERFY_BUILD_COMMIT__'/);
  assert.match(vite, /execFileSync\('git'/);
  assert.match(vite, /VITE_GIT_COMMIT/);
  assert.match(vite, /new Date\(\)\.toISOString\(\)/);
});

test('server version endpoint reflects FastAPI version rather than a hardcoded UI value', () => {
  assert.match(backend, /@app\.get\("\/meta\/version"\)/);
  assert.match(backend, /return \{"version": app\.version\}/);
  assert.match(app, /api\.get\('\/meta\/version'\)/);
});
