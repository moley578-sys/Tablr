#!/usr/bin/env node
'use strict';

/**
 * Source-to-output menu reconciliation.
 *
 * This is deliberately deterministic. The source snapshot in brand_colors.json
 * is normalized through the same menu organizer as the renderer, then compared
 * with the final menu.html. It verifies the things a visual review cannot:
 * every offering is present once, displayed/cart prices are source-backed,
 * categories keep their semantic role, and modifier choices/deltas have not
 * changed between normalization and markup.
 */

const fs = require('fs');
const path = require('path');
const {
  organizeMenuSections,
  parsePriceTokens,
  categoryRole,
  isAddonOrCondiment,
} = require('./menu-organizer');

function decodeHtml(value) {
  return String(value || '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function normalizeText(value) {
  return decodeHtml(value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function moneyKey(value) {
  return Number(value).toFixed(2);
}

function sameMoney(left, right) {
  const a = [...new Set((left || []).map(moneyKey))].sort();
  const b = [...new Set((right || []).map(moneyKey))].sort();
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function attr(tag, name) {
  const match = tag.match(new RegExp(`\\b${name}="([^"]*)"`, 'i'));
  return match ? decodeHtml(match[1]) : '';
}

function normalizeModifiers(modifiers) {
  if (!Array.isArray(modifiers)) return [];
  return modifiers.map((group) => ({
    id: normalizeText(group.id || group.label),
    label: String(group.label || ''),
    type: group.type || '',
    required: Boolean(group.required),
    choices: (Array.isArray(group.choices) ? group.choices : []).map((choice) => ({
      label: String(choice.label || choice.value || ''),
      key: normalizeText(choice.label || choice.value),
      price_delta: Number(choice.price_delta) || 0,
    })),
  }));
}

function parseRenderedMenu(html) {
  const items = [];
  for (const match of String(html || '').matchAll(/<[^>]+\bdata-item-name="[^"]*"[^>]*>/gi)) {
    const tag = match[0];
    const rawModifiers = attr(tag, 'data-item-modifiers');
    let modifiers = [];
    if (rawModifiers) {
      try {
        modifiers = normalizeModifiers(JSON.parse(rawModifiers));
      } catch {
        modifiers = null;
      }
    }
    items.push({
      name: attr(tag, 'data-item-name'),
      key: normalizeText(attr(tag, 'data-item-name')),
      category: attr(tag, 'data-item-category'),
      cartPrice: parsePriceTokens(attr(tag, 'data-item-price')),
      displayPrices: parsePriceTokens(attr(tag, 'data-item-price-display')),
      modifiers,
      modifierSource: attr(tag, 'data-item-modifier-source'),
    });
  }
  return items;
}

function sourceSections(brand) {
  const direct = Array.isArray(brand?.menu) ? brand.menu : [];
  if (direct.some((section) => Array.isArray(section?.items) && section.items.length)) return direct;
  const nested = brand?.brand_entities?.menu;
  return Array.isArray(nested) ? nested : [];
}

function expectedMenu(brand, subtype) {
  const sections = sourceSections(brand);
  const organized = organizeMenuSections(sections, { subtype: subtype || 'default' });
  return {
    sourceRows: sections.reduce((sum, section) => sum + (section.items?.length || 0), 0),
    categories: organized.categories || [],
    confidence: organized.confidence || { level: 'none' },
    items: (organized.allItems || []).map((item) => ({
      ...item,
      key: normalizeText(item.name),
      prices: parsePriceTokens(item.price),
      modifiers: normalizeModifiers(item.modifiers),
      modifierSource: item.modifier_source || (item.modifiers?.length ? 'source' : ''),
    })),
  };
}

function modifierMap(groups) {
  const map = new Map();
  for (const group of groups || []) {
    const choices = new Map();
    for (const choice of group.choices || []) {
      choices.set(choice.key, choice);
    }
    map.set(group.id, { ...group, choices });
  }
  return map;
}

function compareModifiers(expected, rendered, itemName, critical) {
  if (rendered === null) {
    critical.push({
      code: 'invalid_modifier_json',
      item: itemName,
      message: `${itemName}: modifier data is not valid JSON`,
    });
    return;
  }

  const wanted = modifierMap(expected);
  const actual = modifierMap(rendered);
  for (const [id, group] of wanted) {
    if (!actual.has(id)) {
      critical.push({
        code: 'missing_modifier_group',
        item: itemName,
        modifier: group.label || id,
        message: `${itemName}: missing modifier group "${group.label || id}"`,
      });
      continue;
    }
    const got = actual.get(id);
    for (const [key, choice] of group.choices) {
      const renderedChoice = got.choices.get(key);
      if (!renderedChoice) {
        critical.push({
          code: 'missing_modifier_choice',
          item: itemName,
          modifier: choice.label,
          message: `${itemName}: missing modifier choice "${choice.label}"`,
        });
        continue;
      }
      if (moneyKey(renderedChoice.price_delta) !== moneyKey(choice.price_delta)) {
        critical.push({
          code: 'modifier_price_mismatch',
          item: itemName,
          modifier: choice.label,
          source_price: choice.price_delta,
          rendered_price: renderedChoice.price_delta,
          message: `${itemName}: "${choice.label}" is +$${moneyKey(renderedChoice.price_delta)} but source says +$${moneyKey(choice.price_delta)}`,
        });
      }
    }
  }
  for (const [id, group] of actual) {
    if (!wanted.has(id)) {
      critical.push({
        code: 'invented_modifier_group',
        item: itemName,
        modifier: group.label || id,
        message: `${itemName}: invented modifier group "${group.label || id}"`,
      });
      continue;
    }
    const wantedChoices = wanted.get(id).choices;
    for (const choice of group.choices.values()) {
      if (!wantedChoices.has(choice.key)) {
        critical.push({
          code: 'invented_modifier_choice',
          item: itemName,
          modifier: choice.label,
          message: `${itemName}: invented modifier choice "${choice.label}"`,
        });
      }
    }
  }
}

function verifyMenu({ brand = {}, manifest = {}, menuHtml = '' } = {}) {
  const subtype = manifest.brand_subtype || brand.brand_subtype || 'default';
  const expected = expectedMenu(brand, subtype);
  const rendered = parseRenderedMenu(menuHtml);
  const critical = [];
  const warnings = [];
  const matchedRendered = new Set();
  const byName = new Map();

  rendered.forEach((item, index) => {
    if (!byName.has(item.key)) byName.set(item.key, []);
    byName.get(item.key).push({ item, index });
  });

  const sourceVerifiable =
    expected.sourceRows > 0 &&
    expected.items.length > 0 &&
    expected.confidence.level !== 'none';
  if (!sourceVerifiable) {
    critical.push({
      code: 'source_menu_unreliable',
      message:
        expected.sourceRows > 0
          ? `Source extraction is not a verifiable menu (${expected.sourceRows} rows, confidence ${expected.confidence.level}); it is mostly add-ons, chrome, or incomplete menu data`
          : 'Source extraction found no menu rows to verify',
    });
  }

  for (const sourceItem of sourceVerifiable ? expected.items : []) {
    const candidates = (byName.get(sourceItem.key) || []).filter(
      ({ index }) => !matchedRendered.has(index),
    );
    const exactCategory = candidates.find(
      ({ item }) => normalizeText(item.category) === normalizeText(sourceItem.category),
    );
    const match = exactCategory || candidates[0];
    if (!match) {
      critical.push({
        code: 'missing_item',
        item: sourceItem.name,
        source_price: sourceItem.price || '',
        message: `${sourceItem.name}: source item is missing from the modernized menu`,
      });
      continue;
    }

    matchedRendered.add(match.index);
    const output = match.item;
    if (normalizeText(output.category) !== normalizeText(sourceItem.category)) {
      const expectedRole = categoryRole(sourceItem.category, subtype);
      const renderedRole = categoryRole(output.category, subtype);
      const issue = {
        code: expectedRole === renderedRole ? 'category_label_changed' : 'category_role_mismatch',
        item: sourceItem.name,
        source_category: sourceItem.category,
        rendered_category: output.category,
        message: `${sourceItem.name}: source category "${sourceItem.category}" became "${output.category}"`,
      };
      (expectedRole === renderedRole ? warnings : critical).push(issue);
    }

    if (sourceItem.prices.length) {
      const expectedStart = Math.min(...sourceItem.prices);
      const displayedStart = output.displayPrices.length
        ? Math.min(...output.displayPrices)
        : null;
      if (
        displayedStart == null ||
        moneyKey(displayedStart) !== moneyKey(expectedStart)
      ) {
        critical.push({
          code: 'display_price_mismatch',
          item: sourceItem.name,
          source_prices: sourceItem.prices,
          rendered_prices: output.displayPrices,
          message: `${sourceItem.name}: displayed starting price does not match source (${moneyKey(expectedStart)} vs ${output.displayPrices.map(moneyKey).join('–') || 'missing'})`,
        });
      }
      const expectedCart = Math.min(...sourceItem.prices);
      if (
        output.cartPrice.length !== 1 ||
        moneyKey(output.cartPrice[0]) !== moneyKey(expectedCart)
      ) {
        critical.push({
          code: 'cart_price_mismatch',
          item: sourceItem.name,
          source_price: expectedCart,
          rendered_price: output.cartPrice[0] ?? '',
          message: `${sourceItem.name}: cart price does not match the lowest source price`,
        });
      }
    } else if (output.displayPrices.length || output.cartPrice.length) {
      critical.push({
        code: 'invented_price',
        item: sourceItem.name,
        rendered_prices: output.displayPrices,
        message: `${sourceItem.name}: modernized menu invented a price not present in source`,
      });
    }

    compareModifiers(sourceItem.modifiers, output.modifiers, sourceItem.name, critical);

    // ordering_app mods are the venue's own modal choices — charges on those
    // are as source-backed as an explicit scraped price_delta.
    const sourceBacked =
      sourceItem.modifierSource === 'source' ||
      sourceItem.modifierSource === 'ordering_app';
    if (
      !sourceBacked &&
      output.modifiers &&
      output.modifiers.some((group) =>
        group.choices.some((choice) => Number(choice.price_delta) !== 0),
      )
    ) {
      critical.push({
        code: 'unsupported_modifier_charge',
        item: sourceItem.name,
        message: `${sourceItem.name}: inferred add-on has a charge with no source evidence`,
      });
    }
  }

  if (sourceVerifiable) {
    rendered.forEach((item, index) => {
      if (matchedRendered.has(index)) return;
      critical.push({
        code: 'extra_item',
        item: item.name,
        rendered_category: item.category,
        message: `${item.name}: modernized menu contains an item not found in source`,
      });
    });

    for (const [key, entries] of byName) {
      if (entries.length <= 1) continue;
      critical.push({
        code: 'duplicate_item',
        item: entries[0].item.name || key,
        count: entries.length,
        message: `${entries[0].item.name}: rendered ${entries.length} times on menu.html`,
      });
    }
  }

  const isAddOn = (item) =>
    categoryRole(item.category, subtype) === 'side' ||
    (categoryRole(item.category, subtype) !== 'drink' && isAddonOrCondiment(item));
  const sourceAddOns = expected.items.filter(isAddOn).length;
  const renderedAddOns = rendered.filter(isAddOn).length;
  const report = {
    passed: critical.length === 0,
    status: critical.length ? 'failed' : 'passed',
    verified_at: new Date().toISOString(),
    source_url: brand.requested_domain || '',
    subtype,
    summary: {
      source_rows: expected.sourceRows,
      expected_items: expected.items.length,
      rendered_items: rendered.length,
      matched_items: matchedRendered.size,
      source_categories: expected.categories.length,
      source_confidence: expected.confidence.level,
      source_add_ons: sourceAddOns,
      rendered_add_ons: renderedAddOns,
      priced_items: expected.items.filter((item) => item.prices.length).length,
      modifier_groups: expected.items.reduce(
        (sum, item) => sum + item.modifiers.length,
        0,
      ),
      critical_count: critical.length,
      warning_count: warnings.length,
    },
    critical,
    warnings,
  };
  return report;
}

function verifyJob(root = process.cwd(), { write = true } = {}) {
  const brandPath = path.join(root, 'brand_colors.json');
  const dist = path.join(root, 'dist');
  const manifestPath = path.join(dist, 'build-manifest.json');
  const menuPath = path.join(dist, 'menu.html');
  const brand = fs.existsSync(brandPath)
    ? JSON.parse(fs.readFileSync(brandPath, 'utf8'))
    : {};
  const manifest = fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
    : {};
  const menuHtml = fs.existsSync(menuPath) ? fs.readFileSync(menuPath, 'utf8') : '';
  const report = verifyMenu({ brand, manifest, menuHtml });
  if (write && fs.existsSync(dist)) {
    fs.writeFileSync(
      path.join(dist, 'menu-verification.json'),
      JSON.stringify(report, null, 2),
    );
  }
  return report;
}

if (require.main === module) {
  try {
    const report = verifyJob(process.cwd());
    const jsonOnly = process.argv.includes('--json');
    if (!jsonOnly) {
      console.log(
        `[menu-verifier] ${report.summary.matched_items}/${report.summary.expected_items} items reconciled`,
      );
      report.critical.forEach((issue) => console.log(`  ✗ ${issue.message}`));
      report.warnings.forEach((issue) => console.log(`  ⚠ ${issue.message}`));
      console.log(`[menu-verifier] ${report.passed ? 'PASS' : 'FAIL'}`);
    }
    console.log(JSON.stringify(report));
    if (!report.passed) process.exitCode = 1;
  } catch (error) {
    console.error(`[menu-verifier] ${error.stack || error.message}`);
    process.exitCode = 1;
  }
}

module.exports = {
  decodeHtml,
  normalizeText,
  parseRenderedMenu,
  expectedMenu,
  verifyMenu,
  verifyJob,
};
