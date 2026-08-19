#!/usr/bin/env node
/**
 * Ships the self-contained design system to dist/styles.css.
 * site.css is the legacy surface; components.css is the token refinement
 * and ui-* layer. They must stay concatenated in that order — the same
 * path generate.js uses.
 */
const fs = require('fs');
const path = require('path');

const ENGINE_ROOT = path.resolve(__dirname, '..');
const siteSrc = path.join(ENGINE_ROOT, 'templates', 'master-site', 'site.css');
const componentsSrc = path.join(ENGINE_ROOT, 'templates', 'master-site', 'components.css');
const distDir = path.join(process.cwd(), 'dist');
const dest = path.join(distDir, 'styles.css');

if (!fs.existsSync(siteSrc)) {
  console.error('[ERROR] Design system source missing:', siteSrc);
  process.exit(1);
}
if (!fs.existsSync(componentsSrc)) {
  console.error('[ERROR] Component layer missing:', componentsSrc);
  process.exit(1);
}
if (!fs.existsSync(distDir)) fs.mkdirSync(distDir, { recursive: true });

fs.writeFileSync(
  dest,
  `${fs.readFileSync(siteSrc, 'utf8')}\n\n${fs.readFileSync(componentsSrc, 'utf8')}`,
);
console.log('[\u2713] Production stylesheet written to dist/styles.css');
