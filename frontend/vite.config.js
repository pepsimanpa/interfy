import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const frontendDir = fileURLToPath(new URL('.', import.meta.url));
const frontendVersion = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
const partnerEditorVersion = JSON.parse(readFileSync(new URL('./partner-editor.version.json', import.meta.url), 'utf8')).version;
const builtAt = new Date().toISOString();

function currentGitCommit() {
  // A Docker context may omit .git. Build systems can supply the checked-out
  // commit explicitly through one of these environment variables.
  const fromEnvironment = process.env.VITE_GIT_COMMIT || process.env.INTERFY_GIT_COMMIT ||
    process.env.GITHUB_SHA || process.env.CI_COMMIT_SHA;
  if (fromEnvironment) return String(fromEnvironment).slice(0, 12);
  try {
    return execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
      cwd: frontendDir, encoding: 'utf8', timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '미확인';
  }
}

const gitCommit = currentGitCommit();
const buildInfo = Object.freeze({
  version: frontendVersion,
  partnerVersion: partnerEditorVersion,
  builtAt,
  gitCommit,
});

function stampedPartnerEditor() {
  const source = readFileSync(new URL('./public/Interfy-Partner-Editor.html', import.meta.url), 'utf8');
  return source
    .replaceAll('__INTERFY_PARTNER_VERSION__', partnerEditorVersion)
    .replaceAll('__INTERFY_BUILD_TIMESTAMP__', builtAt)
    .replaceAll('__INTERFY_BUILD_COMMIT__', gitCommit);
}

function partnerEditorMetadataPlugin() {
  return {
    name: 'interfy-partner-editor-build-info',
    configureServer(server) {
      // Public HTML files normally bypass Vite transformations. Stamp the
      // standalone download before serving, without writing tracked sources.
      server.middlewares.use((req, res, next) => {
        if ((req.url || '').split('?')[0] !== '/Interfy-Partner-Editor.html') return next();
        if (req.method !== 'GET' && req.method !== 'HEAD') return next();
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        if (req.method === 'HEAD') return res.end();
        res.end(stampedPartnerEditor());
      });
    },
    closeBundle() {
      // Production output is a file, not served by the dev middleware.
      const destination = resolve(frontendDir, 'dist/Interfy-Partner-Editor.html');
      if (existsSync(destination)) {
        writeFileSync(destination, stampedPartnerEditor(), 'utf8');
      }
    },
  };
}

export default defineConfig({
  define: {
    __INTERFY_BUILD_INFO__: JSON.stringify(buildInfo),
  },
  plugins: [react(), partnerEditorMetadataPlugin()],
  server: {
    host: '0.0.0.0',
    port: 3000,
    proxy: {
      '/api': {
        target: 'http://backend:8000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
});
