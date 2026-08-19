'use strict';
const fs = require('fs');
const html = fs.readFileSync('tmp-modal.html', 'utf8');

// Look for radio groups, tortilla, salsa, nested sets, and add-to-cart endpoints.
for (const label of ['Radio', 'Tortilla', 'Salsa', 'Nested', 'AddTo', 'Cart', 'SubItem', 'PriceLevel']) {
  const re = new RegExp(`.{0,60}${label}.{0,120}`, 'gi');
  const hits = [...html.matchAll(re)].slice(0, 4).map((m) => m[0].replace(/\s+/g, ' '));
  if (hits.length) {
    console.log(`\n=== ${label} ===`);
    hits.forEach((h) => console.log(' ', h));
  }
}

// Form action / hidden fields that identify how an item is added.
console.log('\n=== forms / hidden ===');
for (const m of html.matchAll(/<(?:form|input)[^>]{0,200}>/gi)) {
  const tag = m[0];
  if (/hidden|action|MenuButton|POSID|price|tax/i.test(tag)) console.log(' ', tag.slice(0, 220));
}
