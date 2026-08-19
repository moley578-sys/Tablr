/**
 * Regression fixtures for featureable ranking + content planner.
 * Run: node scripts/test-featureable.js
 */
const assert = require('assert');
const { selectFeaturedItems, scoreFeatureableItem, isAddonOrCondiment } = require('./menu-organizer');
const { planContent, isWeakCopy } = require('./content-planner');

const menu = [
  { name: 'Only 1 Jalapeno', price: '0.75', category: 'Breakfast' },
  { name: '1 Jalapeno & Grilled Onions', price: '0.99', category: 'Breakfast' },
  { name: 'Chips & Salsa', price: '1.99', category: 'Sides' },
  { name: '4oz Cup of Salsa', price: '0.99', category: 'Sides' },
  { name: 'Asada Taco', price: '3.50', category: 'Tacos', desc: 'Grilled steak, onion, cilantro' },
  { name: 'Pastor Burrito', price: '11.00', category: 'Burritos', desc: 'Al pastor, rice, beans, cheese' },
  { name: 'Chicken Quesadilla', price: '10.50', category: 'Quesadillas' },
  { name: 'Alambre Plate', price: '14.00', category: 'Plates' },
];

console.log('[test-featureable] ranking…');
for (const bad of ['Only 1 Jalapeno', '1 Jalapeno & Grilled Onions', 'Chips & Salsa', '4oz Cup of Salsa']) {
  const item = menu.find((m) => m.name === bad);
  assert.ok(isAddonOrCondiment(item) || scoreFeatureableItem(item) === -Infinity, `should exclude ${bad}`);
}

const featured = selectFeaturedItems(menu, 4);
assert.ok(featured.length >= 2, 'should pick at least 2 featureable items');
assert.ok(
  featured.every((i) => !/jalape|chips|salsa cup|only 1/i.test(i.name)),
  `featured must be dish-like, got ${featured.map((i) => i.name).join(', ')}`,
);
assert.ok(
  featured.some((i) => /taco|burrito|quesadilla|plate/i.test(i.name)),
  'featured should include a primary dish',
);
console.log('  featured:', featured.map((i) => i.name).join(', '));

console.log('[test-featureable] weak copy…');
assert.ok(isWeakCopy('Authentic Mexican'));
assert.ok(isWeakCopy('Authentic Mexican Tacos & Burritos'));
assert.ok(isWeakCopy('Exploring Authentic Mexican Cooking Classes'));
assert.ok(isWeakCopy('Donkey Taqueria | Toast'));
assert.ok(isWeakCopy('Home - Terra GR'));
assert.ok(isWeakCopy('Donkey Taqueria Location and Ordering Hours'));
assert.ok(!isWeakCopy('Taqueria San Jose brings tacos and plates to Burton Street with house salsas.'));

console.log('[test-featureable] content plan…');
const plan = planContent({
  businessName: 'Taqueria San Jose',
  subtype: 'mexican',
  address: '1453 Burton Street SW, Wyoming, MI 49509',
  usp: 'Donkey Taqueria | Toast',
  categories: ['Tacos', 'Burritos', 'Plates', 'Sides'],
  signatureItems: featured,
});
assert.ok(!/^authentic\s/i.test(plan.heroEyebrow), `eyebrow stale: ${plan.heroEyebrow}`);
assert.ok(!/authentic mexican flavor/i.test(plan.heroLead), `heroLead stale: ${plan.heroLead}`);
assert.ok(!/authentic flavor in/i.test(plan.aboutHeading), `aboutHeading stale: ${plan.aboutHeading}`);
assert.notStrictEqual(
  plan.heroLead.toLowerCase(),
  plan.aboutLead.toLowerCase(),
  'hero and about leads must differ',
);
assert.ok(/burton|wyoming|taco|burrito|plate/i.test(`${plan.heroLead} ${plan.aboutLead} ${plan.heroEyebrow}`));
console.log('  eyebrow:', plan.heroEyebrow);
console.log('  hero:', plan.heroLead.slice(0, 100));
console.log('  about:', plan.aboutHeading);

console.log('[test-featureable] menu taxonomy ordering…');
const {
  organizeMenuSections,
  categoryRole,
  inferModifiers,
  assessMenuConfidence,
  splitLongItemName,
  isNonDishRow,
} = require('./menu-organizer');

const messy = organizeMenuSections(
  [
    { category: 'Sides', items: [{ name: 'Chips & Salsa', price: '1.99' }, { name: '4 Corn Tortillas', price: '1.29' }] },
    { category: 'Drinks', items: [{ name: 'Horchata', price: '3.00' }] },
    { category: 'Mains', items: [{ name: 'Asada Plate', price: '14.00' }, { name: 'Pollo Plate', price: '13.00' }] },
    { category: 'Nachos', items: [{ name: 'Nachos Supreme', price: '10.99' }] },
    { category: 'Merchandise', items: [{ name: 'Logo Hoodie', price: '45.00' }] },
    { category: 'Desserts', items: [{ name: 'Churros', price: '4.00' }] },
  ],
  { subtype: 'mexican' },
);
const orderedCats = messy.categories.map((c) => c.category);
const idx = (name) => orderedCats.findIndex((c) => new RegExp(name, 'i').test(c));
assert.ok(idx('nachos') < idx('sides'), `starters before sides, got ${orderedCats.join(' > ')}`);
assert.ok(idx('plates|mains') < idx('sides'), `mains before sides, got ${orderedCats.join(' > ')}`);
assert.ok(idx('sides') < idx('dessert'), `sides before desserts, got ${orderedCats.join(' > ')}`);
assert.ok(idx('dessert') < idx('drink'), `desserts before drinks, got ${orderedCats.join(' > ')}`);
assert.ok(idx('drink') < idx('merch'), `drinks before retail, got ${orderedCats.join(' > ')}`);
console.log('  order:', orderedCats.join(' > '));

// Coffee is the product for a roaster, a beverage everywhere else.
assert.strictEqual(categoryRole('Coffee', 'coffee'), 'main');
assert.strictEqual(categoryRole('Coffee', 'mexican'), 'drink');
assert.strictEqual(categoryRole('Thanksgiving Dinners', 'mexican'), 'seasonal');
assert.strictEqual(categoryRole('Kids Menu', 'default'), 'kids');
assert.strictEqual(categoryRole('Vessels', 'coffee'), 'retail');

console.log('[test-featureable] combo compatibility…');
const noMods = [
  { name: 'Water Bottle', category: 'Drinks' },
  { name: 'Horchata', category: 'Drinks' },
  { name: 'Churros', category: 'Desserts' },
  { name: 'Chips & Salsa', category: 'Sides' },
  { name: 'Turkey Dinner (Pavo)', category: 'Thanksgiving Dinners' },
];
for (const item of noMods) {
  assert.strictEqual(
    inferModifiers(item, 'mexican').length,
    0,
    `${item.name} must offer no modifiers, got ${JSON.stringify(inferModifiers(item, 'mexican'))}`,
  );
}
// A generic vessel takes a protein choice; a named one already has its protein.
const generic = inferModifiers({ name: 'Taco', category: 'Tacos', desc: 'Choice of meat' }, 'mexican');
assert.ok(generic.some((m) => m.id === 'protein'), 'generic taco should offer protein choice');
const fixed = inferModifiers({ name: 'Taco Pastor', category: 'Tacos' }, 'mexican');
assert.ok(!fixed.some((m) => m.id === 'protein'), 'named protein taco must not re-ask for protein');

console.log('[test-featureable] scrape hygiene…');
assert.ok(isNonDishRow('Deposit ($50)'));
assert.ok(isNonDishRow('Turkey with $50 deposit'));
assert.ok(isNonDishRow('Brownie Bites OUT OF STOCK'));
assert.ok(isNonDishRow('Order Online'));
assert.ok(!isNonDishRow('Sliced Brisket'));
assert.strictEqual(
  splitLongItemName('Nachos Meat, Guacamole, Cheese, Sour Cream, Pico de Gallo, Jalapenos & Refried Beans').name,
  'Nachos Meat',
);
assert.strictEqual(splitLongItemName('Sweet Tea (20oz) Tea steeped in-house.').desc, 'Tea steeped in-house.');

// A scrape of nothing but add-on rows is not a menu.
const addonsOnly = assessMenuConfidence([
  { name: 'Side Cilantro', price: '1.00', category: 'Mains' },
  { name: 'Side Bacon', price: '2.00', category: 'Mains' },
  { name: 'Side Crema', price: '1.00', category: 'Mains' },
  { name: 'RAM Guacamole', price: '2.00', category: 'Mains' },
]);
assert.ok(['low', 'none'].includes(addonsOnly.level), `addon-only scrape should be low/none, got ${addonsOnly.level}`);
const realMenu = assessMenuConfidence(menu.concat([{ name: 'Asada Plate', price: '14.00', category: 'Plates' }]));
assert.ok(['medium', 'high'].includes(realMenu.level), `real menu should be medium/high, got ${realMenu.level}`);

// A taproom beer list is a real menu even though every row fails the dish heuristic.
const brewery = assessMenuConfidence([
  { name: 'Odd Brothers - Sunday Sour 16oz Can', price: '8.00', category: 'Beer To Go' },
  { name: 'Odd Brothers - The Spruce is Loose 16oz Can', price: '8.00', category: 'Beer To Go' },
  { name: 'Radeberger Pilsner 16.9oz Can', price: '7.00', category: 'Beer To Go' },
  { name: 'Blake\'s - El Chavo Mango Habanero 12oz Can', price: '6.00', category: 'Cider To Go' },
  { name: 'Florida Seltzer - Mango Dragonfruit 12oz Can', price: '6.00', category: 'Hard Seltzers To Go' },
  { name: 'Kids Mac & Cheese', price: '6.00', category: 'Kids Menu' },
]);
assert.ok(brewery.beverageLed, 'brewery scrape should be beverage-led');
assert.ok(['medium', 'high'].includes(brewery.level), `beverage-led menu should ship, got ${brewery.level}`);
const breweryFeatured = selectFeaturedItems(
  [
    { name: 'Odd Brothers - Sunday Sour 16oz Can', price: '8.00', category: 'Drinks' },
    { name: 'Odd Brothers - The Spruce is Loose 16oz Can', price: '8.00', category: 'Drinks' },
    { name: 'Radeberger Pilsner 16.9oz Can', price: '7.00', category: 'Drinks' },
    { name: 'Kids Mac & Cheese', price: '6.00', category: 'Kids Menu' },
  ],
  3,
  { ctx: { beverageLed: true, subtype: 'default' } },
);
assert.ok(breweryFeatured.length >= 2, 'beverage-led venues should feature their drinks');
assert.ok(
  breweryFeatured.every((i) => /sour|spruce|pilsner|mac/i.test(i.name)),
  `featured drinks must be sellable, got ${breweryFeatured.map((i) => i.name).join(', ')}`,
);

console.log('\nALL FEATUREABLE / COPY / TAXONOMY FIXTURES PASSED');
