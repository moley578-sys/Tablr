#!/usr/bin/env node
'use strict';

const assert = require('assert');
const { expectedMenu, verifyMenu } = require('./menu-verifier');
const { formatPrice, cartPriceValue } = require('./price-format');

const manifest = { brand_subtype: 'mexican' };
const brand = {
  requested_domain: 'source.example',
  menu: [
    {
      category: 'Tacos',
      items: [
        { name: 'Tacos Dorados (Single)', price: '2.89', desc: 'Lettuce, crema, queso fresco.' },
        {
          name: 'Build Your Own Taco',
          price: '3.50',
          desc: 'Choice of asada or pollo, topped with onions and cilantro.',
        },
      ],
    },
    {
      category: 'Sides & Extras',
      items: [
        { name: 'Extra Onions', price: '0.50' },
        { name: 'Add Guacamole', price: '1.75' },
      ],
    },
    {
      category: 'Drinks',
      items: [{ name: 'Horchata', price: '2.50 / 4.00' }],
    },
  ],
};

function esc(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function cleanHtml() {
  const expected = expectedMenu(brand, manifest.brand_subtype);
  return expected.items
    .map(
      (item) => `<article
        data-item-name="${esc(item.name)}"
        data-item-price="${cartPriceValue(item.price)}"
        data-item-price-display="${esc(formatPrice(item.price))}"
        data-item-category="${esc(item.category)}"
        data-item-modifier-source="${esc(item.modifierSource)}"
        data-item-modifiers="${esc(JSON.stringify(item.modifiers))}"></article>`,
    )
    .join('\n');
}

function check(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}: ${error.message}`);
    process.exitCode = 1;
  }
}

function codes(report) {
  return report.critical.map((issue) => issue.code);
}

console.log('Menu source-to-output verifier\n');

check('clean modernized menu reconciles with source', () => {
  const report = verifyMenu({ brand, manifest, menuHtml: cleanHtml() });
  assert.strictEqual(report.passed, true, JSON.stringify(report.critical));
  assert.strictEqual(report.summary.matched_items, 5);
  assert.strictEqual(report.summary.source_add_ons, 2);
  assert.strictEqual(report.summary.rendered_add_ons, 2);
});

check('display price drift blocks delivery', () => {
  const html = cleanHtml().replace('data-item-price-display="$2.89"', 'data-item-price-display="$3.89"');
  const report = verifyMenu({ brand, manifest, menuHtml: html });
  assert.ok(codes(report).includes('display_price_mismatch'));
  assert.strictEqual(report.passed, false);
});

check('cart price drift blocks delivery even when card looks right', () => {
  const html = cleanHtml().replace('data-item-price="2.89"', 'data-item-price="4.89"');
  const report = verifyMenu({ brand, manifest, menuHtml: html });
  assert.ok(codes(report).includes('cart_price_mismatch'));
});

check('a displayed starting price must be the lowest source amount', () => {
  const html = cleanHtml().replace(
    'data-item-price-display="$2.50"',
    'data-item-price-display="$4.00"',
  );
  const report = verifyMenu({ brand, manifest, menuHtml: html });
  assert.ok(codes(report).includes('display_price_mismatch'));
});

check('missing dish blocks delivery', () => {
  const html = cleanHtml().replace(
    /<article\s+data-item-name="Tacos Dorados \(Single\)"[\s\S]*?<\/article>/,
    '',
  );
  const report = verifyMenu({ brand, manifest, menuHtml: html });
  assert.ok(codes(report).includes('missing_item'));
});

check('invented dish blocks delivery', () => {
  const html = `${cleanHtml()}<article data-item-name="Mystery Taco" data-item-price="9" data-item-price-display="$9" data-item-category="Tacos" data-item-modifier-source="" data-item-modifiers="[]"></article>`;
  const report = verifyMenu({ brand, manifest, menuHtml: html });
  assert.ok(codes(report).includes('extra_item'));
});

check('missing onion add-on is detected as a menu omission', () => {
  const html = cleanHtml().replace(
    /<article\s+data-item-name="Extra Onions"[\s\S]*?<\/article>/,
    '',
  );
  const report = verifyMenu({ brand, manifest, menuHtml: html });
  const issue = report.critical.find(
    (entry) => entry.code === 'missing_item' && entry.item === 'Extra Onions',
  );
  assert.ok(issue, JSON.stringify(report.critical));
});

check('modifier charge tampering blocks delivery', () => {
  const html = cleanHtml().replace(
    /(&quot;label&quot;:&quot;No Onions&quot;,&quot;key&quot;:&quot;no onions&quot;,&quot;price_delta&quot;:)0/,
    '$11.25',
  );
  const report = verifyMenu({ brand, manifest, menuHtml: html });
  assert.ok(codes(report).includes('modifier_price_mismatch'));
  assert.ok(codes(report).includes('unsupported_modifier_charge'));
});

check('invented modifier choice blocks delivery', () => {
  const html = cleanHtml().replace(
    /(&quot;choices&quot;:\[)/,
    '$1{&quot;label&quot;:&quot;Add Truffle&quot;,&quot;key&quot;:&quot;add truffle&quot;,&quot;price_delta&quot;:9},',
  );
  const report = verifyMenu({ brand, manifest, menuHtml: html });
  assert.ok(codes(report).includes('invented_modifier_choice'));
});

check('putting a drink in a food category is a structural failure', () => {
  const html = cleanHtml().replace(
    /(data-item-name="Horchata"[\s\S]*?data-item-category=")Drinks(")/,
    '$1Tacos$2',
  );
  const report = verifyMenu({ brand, manifest, menuHtml: html });
  assert.ok(codes(report).includes('category_role_mismatch'));
});

check('duplicate rows are rejected', () => {
  const first = cleanHtml().match(
    /<article\s+data-item-name="Tacos Dorados \(Single\)"[\s\S]*?<\/article>/,
  )[0];
  const report = verifyMenu({ brand, manifest, menuHtml: `${cleanHtml()}${first}` });
  assert.ok(codes(report).includes('duplicate_item'));
});

check('an add-on-only scrape fails as unverifiable, not as a fake full menu', () => {
  const addOnOnly = {
    menu: [
      {
        category: 'Sides & Extras',
        items: [
          { name: 'Extra Onions', price: '0.50' },
          { name: 'Extra Cilantro', price: '0.50' },
          { name: 'Add Guacamole', price: '1.75' },
        ],
      },
    ],
  };
  const report = verifyMenu({ brand: addOnOnly, manifest, menuHtml: '' });
  assert.ok(codes(report).includes('source_menu_unreliable'));
  assert.strictEqual(report.critical.filter((issue) => issue.code === 'missing_item').length, 0);
});

if (!process.exitCode) console.log('\nALL MENU VERIFIER CASES PASSED');
