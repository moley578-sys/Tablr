#!/usr/bin/env node
/**
 * Holds the JavaScript copy sanitiser to the shared corpus.
 *
 * The Python extractor runs the same corpus in test-source-code-copy.py, so a
 * rule added on one side without the other shows up as a failure here or there.
 */

const fs = require('fs');
const path = require('path');
const { isRenderableCopy, looksLikeProse, isSourceCodeCopy } = require('./copy-sanitizer');

const corpus = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'fixtures', 'copy-corpus.json'), 'utf8'),
);

let failures = 0;

console.log('[copy-sanitizer] code must be refused…');
for (const { text, why } of corpus.code) {
  if (isRenderableCopy(text)) {
    console.error(`  ✗ accepted code as copy: ${JSON.stringify(text.slice(0, 70))}`);
    console.error(`    (${why})`);
    failures += 1;
  } else {
    console.log(`  ok  refused: ${text.slice(0, 56)}`);
  }
}

console.log('[copy-sanitizer] prose must be accepted…');
for (const { text, why } of corpus.prose) {
  if (!isRenderableCopy(text)) {
    console.error(`  ✗ refused real copy: ${JSON.stringify(text.slice(0, 70))}`);
    console.error(`    (${why})  code=${isSourceCodeCopy(text)} prose=${looksLikeProse(text)}`);
    failures += 1;
  } else {
    console.log(`  ok  accepted: ${text.slice(0, 56)}`);
  }
}

// The prose test is what generalises to unseen code, so it must reject these
// on its own even with every named signature removed from consideration.
console.log('[copy-sanitizer] prose test alone catches unseen shapes…');
const unseen = [
  "App.config.theme = 'dark';",
  'stats[0].value = compute(a, b);',
  'if (x) { y(); }',
];
for (const text of unseen) {
  if (looksLikeProse(text)) {
    console.error(`  ✗ prose test accepted: ${JSON.stringify(text)}`);
    failures += 1;
  } else {
    console.log(`  ok  structural reject: ${text}`);
  }
}

if (failures) {
  console.error(`\n[copy-sanitizer] ${failures} failure(s)`);
  process.exit(1);
}
console.log('\nALL COPY SANITIZER CORPUS CASES PASSED');
