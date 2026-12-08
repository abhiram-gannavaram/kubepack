import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildStrictHeaders, collectInlineHashesFromHtml } from './generate-csp-headers.mjs';

test('hashes executable inline scripts and style tags while ignoring external scripts and JSON-LD', () => {
  const html = `<!doctype html>
    <html>
      <head>
        <script src="/theme.js"></script>
        <script type="application/ld+json">{"@type":"SoftwareApplication"}</script>
        <style>astro-island{display:contents}</style>
      </head>
      <body>
        <script>(function(){window.__ok=1;})();</script>
      </body>
    </html>`;

  const { scriptHashes, styleHashes } = collectInlineHashesFromHtml(html, 'test.html');
  assert.equal(scriptHashes.size, 1);
  assert.equal(styleHashes.size, 1);
  assert.match([...scriptHashes][0], /^'sha256-[A-Za-z0-9+/]+=*'$/);
  assert.match([...styleHashes][0], /^'sha256-[A-Za-z0-9+/]+=*'$/);
});

test('rejects inline event handlers and inline style attributes', () => {
  assert.throws(
    () => collectInlineHashesFromHtml('<button onclick="alert(1)">x</button>', 'bad.html'),
    /inline event handler/i,
  );
  assert.throws(
    () => collectInlineHashesFromHtml('<div style="color:red">x</div>', 'bad.html'),
    /inline style attribute/i,
  );
});

test('rewrites _headers with sorted CSP hashes and rejects any remaining unsafe-inline', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-csp-test-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'index.html'),
      '<style>body{margin:0}</style><script>console.log(1)</script>',
      'utf8',
    );
    const template = [
      '/*',
      "  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none';",
      '  Cross-Origin-Opener-Policy: same-origin',
      '  Cross-Origin-Resource-Policy: same-origin',
    ].join('\n');

    const res = buildStrictHeaders(template, tmpDir);
    assert.equal(res.scriptHashes.length, 1);
    assert.equal(res.styleHashes.length, 1);
    assert.ok(!res.headersText.includes("'unsafe-inline'"));
    assert.ok(res.headersText.includes(`script-src 'self' ${res.scriptHashes[0]}`));
    assert.ok(res.headersText.includes(`style-src 'self' ${res.styleHashes[0]}`));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('collectInlineHashesFromHtml handles whitespace in closing tags and rejects unclosed tags', () => {
  const res = collectInlineHashesFromHtml(
    '<style>body{margin:0}</style >\n<script>console.log(1)</script\t\n>',
    'spaced.html',
  );
  assert.equal(res.scriptHashes.size, 1);
  assert.equal(res.styleHashes.size, 1);

  assert.throws(
    () => collectInlineHashesFromHtml('<script>console.log(1)', 'unclosed.html'),
    /Unclosed <script> tag in unclosed\.html/,
  );
});
