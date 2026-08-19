'use strict';

/**
 * Illustrative food photos by menu category — used only when no verified venue photos exist.
 * Pexels URLs are license-free for commercial use (pexels.com/license).
 */

const { execFileSync } = require('child_process');
const path = require('path');

const CATEGORY_FALLBACK_URLS = {
  tacos: 'https://images.pexels.com/photos/461198/pexels-photo-461198.jpeg?auto=compress&cs=tinysrgb&w=800',
  taco: 'https://images.pexels.com/photos/461198/pexels-photo-461198.jpeg?auto=compress&cs=tinysrgb&w=800',
  burritos: 'https://images.pexels.com/photos/1624487/pexels-photo-1624487.jpeg?auto=compress&cs=tinysrgb&w=800',
  burrito: 'https://images.pexels.com/photos/1624487/pexels-photo-1624487.jpeg?auto=compress&cs=tinysrgb&w=800',
  quesadillas: 'https://images.pexels.com/photos/4958792/pexels-photo-4958792.jpeg?auto=compress&cs=tinysrgb&w=800',
  quesadilla: 'https://images.pexels.com/photos/4958792/pexels-photo-4958792.jpeg?auto=compress&cs=tinysrgb&w=800',
  nachos: 'https://images.pexels.com/photos/1012792/pexels-photo-1012792.jpeg?auto=compress&cs=tinysrgb&w=800',
  tortas: 'https://images.pexels.com/photos/1639557/pexels-photo-1639557.jpeg?auto=compress&cs=tinysrgb&w=800',
  torta: 'https://images.pexels.com/photos/1639557/pexels-photo-1639557.jpeg?auto=compress&cs=tinysrgb&w=800',
  starters: 'https://images.pexels.com/photos/1012792/pexels-photo-1012792.jpeg?auto=compress&cs=tinysrgb&w=800',
  starter: 'https://images.pexels.com/photos/1012792/pexels-photo-1012792.jpeg?auto=compress&cs=tinysrgb&w=800',
  sides: 'https://images.pexels.com/photos/2338407/pexels-photo-2338407.jpeg?auto=compress&cs=tinysrgb&w=800',
  rice: 'https://images.pexels.com/photos/2338407/pexels-photo-2338407.jpeg?auto=compress&cs=tinysrgb&w=800',
  beans: 'https://images.pexels.com/photos/2338407/pexels-photo-2338407.jpeg?auto=compress&cs=tinysrgb&w=800',
  drinks: 'https://images.pexels.com/photos/50593/coca-cola-cold-drink-soft-drink-coke-50593.jpeg?auto=compress&cs=tinysrgb&w=800',
  beverages: 'https://images.pexels.com/photos/50593/coca-cola-cold-drink-soft-drink-coke-50593.jpeg?auto=compress&cs=tinysrgb&w=800',
  desserts: 'https://images.pexels.com/photos/291528/pexels-photo-291528.jpeg?auto=compress&cs=tinysrgb&w=800',
  plates: 'https://images.pexels.com/photos/1647163/pexels-photo-1647163.jpeg?auto=compress&cs=tinysrgb&w=800',
  combos: 'https://images.pexels.com/photos/1647163/pexels-photo-1647163.jpeg?auto=compress&cs=tinysrgb&w=800',
  breakfast: 'https://images.pexels.com/photos/566566/pexels-photo-566566.jpeg?auto=compress&cs=tinysrgb&w=800',
  coffee: 'https://images.pexels.com/photos/302899/pexels-photo-302899.jpeg?auto=compress&cs=tinysrgb&w=800',
  bakery: 'https://images.pexels.com/photos/1775043/pexels-photo-1775043.jpeg?auto=compress&cs=tinysrgb&w=800',
  bbq: 'https://images.pexels.com/photos/2233729/pexels-photo-2233729.jpeg?auto=compress&cs=tinysrgb&w=800',
  sandwiches: 'https://images.pexels.com/photos/1639557/pexels-photo-1639557.jpeg?auto=compress&cs=tinysrgb&w=800',
  venue: 'https://images.pexels.com/photos/260922/pexels-photo-260922.jpeg?auto=compress&cs=tinysrgb&w=1200',
  default: 'https://images.pexels.com/photos/2087748/pexels-photo-2087748.jpeg?auto=compress&cs=tinysrgb&w=800',
};

const CATEGORY_LABELS = {
  tacos: 'Tacos',
  taco: 'Tacos',
  burritos: 'Burritos',
  burrito: 'Burritos',
  quesadillas: 'Quesadillas',
  quesadilla: 'Quesadillas',
  nachos: 'Nachos',
  tortas: 'Tortas',
  torta: 'Tortas',
  starters: 'Starters',
  starter: 'Starters',
  sides: 'Sides',
  drinks: 'Drinks',
  beverages: 'Drinks',
  desserts: 'Desserts',
  plates: 'Plates',
  combos: 'Combos',
  breakfast: 'Breakfast',
  sandwiches: 'Sandwiches',
  default: 'House Favorite',
};

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function resolveCategoryKey(item) {
  const category = String(item.category || '').toLowerCase();
  const name = String(item.name || '').toLowerCase();
  const blob = `${category} ${name}`;
  // Prefer the section label so Tortas and Starters never collapse into one
  // shared "default" bucket that can cross-contaminate imagery.
  const catSlug = slugify(item.category || '');
  if (catSlug && CATEGORY_FALLBACK_URLS[catSlug] && catSlug !== 'default') return catSlug;
  if (/taco|taquito|dorado/i.test(blob)) return 'tacos';
  if (/burrito/i.test(blob)) return 'burritos';
  if (/quesadilla/i.test(blob)) return 'quesadillas';
  if (/torta/i.test(blob)) return 'tortas';
  if (/nacho/i.test(blob)) return 'nachos';
  if (/\b(?:starter|appetizer|antojito|chip|salsa|elote)\b/i.test(blob)) return 'starters';
  if (/\b(?:rice|beans|refried|sides?)\b/i.test(blob)) return 'sides';
  if (/agua|horchata|soda|drink|beverage|jarritos/i.test(blob)) return 'drinks';
  if (/dessert|churro|flan/i.test(blob)) return 'desserts';
  if (/sandwich|cubana/i.test(blob)) return 'sandwiches';
  if (/combo|plate|platter/i.test(blob)) return 'plates';
  if (/breakfast/i.test(blob)) return 'breakfast';
  if (catSlug) return catSlug;
  return `item-${slugify(item.name || 'dish') || 'default'}`;
}

function pexelsQueryForCategory(key) {
  const map = {
    tacos: 'street tacos mexican food',
    burritos: 'burrito mexican food',
    quesadillas: 'quesadilla mexican food',
    nachos: 'nachos mexican food',
    sides: 'mexican rice beans side dish',
    drinks: 'horchata mexican drink',
    desserts: 'churros mexican dessert',
    plates: 'mexican food plate restaurant',
    breakfast: 'breakfast burrito mexican',
    default: 'mexican restaurant food',
  };
  return map[key] || map.default;
}

function fetchPexelsForCategories(categoryKeys) {
  const apiKey = (process.env.PEXELS_API_KEY || '').trim();
  if (!apiKey || !categoryKeys.length) return {};
  try {
    const queries = categoryKeys.map(pexelsQueryForCategory);
    const out = execFileSync('node', [path.join(__dirname, 'pexels-food-images.js'), ...queries], {
      encoding: 'utf8',
      timeout: 40000,
      env: process.env,
    });
    const urls = JSON.parse(out || '[]');
    const map = {};
    categoryKeys.forEach((key, i) => {
      if (urls[i]) map[key] = urls[i];
    });
    return map;
  } catch {
    return {};
  }
}

function buildCategoryStockMap(menuItems, subtype = 'default') {
  const keys = [...new Set((menuItems || []).map(resolveCategoryKey))];
  const map = {};
  const pexels = fetchPexelsForCategories(keys);
  for (const key of keys) {
    map[key] = pexels[key] || CATEGORY_FALLBACK_URLS[key] || CATEGORY_FALLBACK_URLS.default;
  }
  if (subtype === 'coffee' && !map.default) {
    map.default = CATEGORY_FALLBACK_URLS.coffee;
  }
  return map;
}

function categoryLabel(item) {
  const key = resolveCategoryKey(item);
  return CATEGORY_LABELS[key] || (item.category || 'Menu').replace(/^\w/, (c) => c.toUpperCase());
}

function categoryStockUrl(item, stockMap) {
  const key = resolveCategoryKey(item);
  return (stockMap && stockMap[key]) || CATEGORY_FALLBACK_URLS[key] || CATEGORY_FALLBACK_URLS.default;
}

module.exports = {
  buildCategoryStockMap,
  resolveCategoryKey,
  categoryLabel,
  categoryStockUrl,
  CATEGORY_FALLBACK_URLS,
};
