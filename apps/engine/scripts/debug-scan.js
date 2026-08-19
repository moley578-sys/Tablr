#!/usr/bin/env node
'use strict';

/**
 * Fast repository-wide static diagnostics.
 * Validates every source JS/Python/JSON file plus basic HTML/CSS integrity
 * without touching generated jobs or installed dependencies.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SKIP_DIRS = new Set(['.git', 'node_modules', 'jobs', 'dist']);
const failures = [];
const counts = { js: 0, py: 0, json: 0, html: 0, css: 0 };

function walk(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

function fail(file, message) {
  failures.push(`${path.relative(ROOT, file)}: ${message}`);
}

for (const file of walk(ROOT)) {
  const ext = path.extname(file).toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(counts, ext.slice(1))) continue;
  counts[ext.slice(1)] += 1;

  if (ext === '.js') {
    const source = fs.readFileSync(file, 'utf8');
    if (file !== __filename && /(?:system would mount here|onclick=(["'])alert\()/i.test(source)) {
      fail(file, 'unfinished demo interaction');
    }
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (result.status !== 0) fail(file, (result.stderr || result.stdout).trim());
  } else if (ext === '.py') {
    const result = spawnSync('python', ['-m', 'py_compile', file], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (result.status !== 0) fail(file, (result.stderr || result.stdout).trim());
  } else if (ext === '.json') {
    try {
      JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    } catch (error) {
      fail(file, `invalid JSON (${error.message})`);
    }
  } else if (ext === '.html') {
    const html = fs.readFileSync(file, 'utf8');
    if (/system would mount here|onclick=(["'])alert\(/i.test(html)) {
      fail(file, 'unfinished demo interaction');
    }
    const emptySrcTags = [...html.matchAll(/<(?:img|script)[^>]+src=(["'])\s*\1[^>]*>/gi)]
      .map((match) => match[0])
      .filter((tag) => !/\bhidden\b/i.test(tag) && !/\bdata-modal-image\b/i.test(tag));
    if (emptySrcTags.length) fail(file, 'visible empty src attribute');
    if (/(?:src|href)=(["'])[^"']*(?:undefined|\[object Object\])[^"']*\1/i.test(html)) {
      fail(file, 'invalid value in src/href');
    }
  } else if (ext === '.css') {
    const css = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    let depth = 0;
    for (const char of css) {
      if (char === '{') depth += 1;
      if (char === '}') depth -= 1;
      if (depth < 0) break;
    }
    if (depth !== 0) fail(file, `unbalanced braces (${depth})`);
  }
}

console.log(
  `Debug scan: ${counts.js} JS, ${counts.py} Python, ${counts.json} JSON, ${counts.html} HTML, ${counts.css} CSS files`,
);
if (failures.length) {
  failures.forEach((failure) => console.error(`  ✗ ${failure}`));
  process.exit(1);
}
console.log('  ✓ Source syntax and structural checks passed');
