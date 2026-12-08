#!/usr/bin/env node
/**
 * Post-build strict CSP generator for static Astro output (apps/web/dist).
 * Computes exact SHA-256 hashes for any Astro-emitted executable inline scripts
 * and inline <style> tags so Content-Security-Policy never needs 'unsafe-inline'.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function sha256Source(content) {
  const digest = crypto.createHash('sha256').update(content, 'utf8').digest('base64');
  return `'sha256-${digest}'`;
}

export function collectInlineHashesFromHtml(html, fileLabel = 'html') {
  const eventMatch = /\son[a-z]+\s*=/i.exec(html);
  if (eventMatch) {
    throw new Error(`Disallowed inline event handler (${eventMatch[0].trim()}) found in ${fileLabel}`);
  }
  const styleAttrMatch = /\sstyle\s*=/i.exec(html);
  if (styleAttrMatch) {
    throw new Error(`Disallowed inline style attribute found in ${fileLabel}`);
  }

  const scriptHashes = new Set();
  const styleHashes = new Set();

  for (const match of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = match[1] ?? '';
    const body = match[2] ?? '';
    if (/\bsrc\s*=/i.test(attrs) || body.trim().length === 0) continue;
    const typeMatch = /\btype\s*=\s*['"]?([^'"\s>]+)['"]?/i.exec(attrs);
    const scriptType = typeMatch?.[1]?.toLowerCase() ?? 'text/javascript';
    if (scriptType === 'application/ld+json') continue;
    scriptHashes.add(sha256Source(body));
  }

  for (const match of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    const body = match[1] ?? '';
    if (body.trim().length === 0) continue;
    styleHashes.add(sha256Source(body));
  }

  return { scriptHashes, styleHashes };
}

function walkHtmlFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkHtmlFiles(fullPath));
    } else if (entry.name.endsWith('.html')) {
      files.push(fullPath);
    }
  }
  return files;
}

export function buildStrictHeaders(templateHeaders, distDir) {
  const scriptHashes = new Set();
  const styleHashes = new Set();

  for (const file of walkHtmlFiles(distDir)) {
    const html = fs.readFileSync(file, 'utf8');
    const rel = path.relative(distDir, file);
    const collected = collectInlineHashesFromHtml(html, rel);
    for (const h of collected.scriptHashes) scriptHashes.add(h);
    for (const h of collected.styleHashes) styleHashes.add(h);
  }

  const sortedScripts = [...scriptHashes].sort();
  const sortedStyles = [...styleHashes].sort();

  const scriptDirective = ['script-src', "'self'", ...sortedScripts].join(' ');
  const styleDirective = ['style-src', "'self'", ...sortedStyles].join(' ');

  if (!/^\s*Content-Security-Policy:/im.test(templateHeaders)) {
    throw new Error('Missing Content-Security-Policy header in template _headers');
  }

  const updated = templateHeaders
    .replace(/script-src\s+'self'(?:\s+'[^']+')*/g, scriptDirective)
    .replace(/style-src\s+'self'(?:\s+'[^']+')*/g, styleDirective);

  if (updated.includes("'unsafe-inline'")) {
    throw new Error("Strict CSP check failed: 'unsafe-inline' must not appear in generated _headers");
  }

  return {
    headersText: updated,
    scriptHashes: sortedScripts,
    styleHashes: sortedStyles,
  };
}

function main() {
  const distDir = path.resolve(process.cwd(), 'dist');
  const headersPath = path.join(distDir, '_headers');
  if (!fs.existsSync(distDir) || !fs.existsSync(headersPath)) {
    throw new Error(`Expected built Astro output at ${headersPath}`);
  }
  const templateHeaders = fs.readFileSync(headersPath, 'utf8');
  const { headersText, scriptHashes, styleHashes } = buildStrictHeaders(templateHeaders, distDir);
  fs.writeFileSync(headersPath, headersText, 'utf8');
  console.log(
    `[strict-csp] Wrote ${headersPath} (${scriptHashes.length} script-src hashes, ${styleHashes.length} style-src hashes, 0 unsafe-inline)`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
