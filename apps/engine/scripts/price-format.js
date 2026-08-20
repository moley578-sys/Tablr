'use strict';

/**
 * Price display, kept separate from the generator so it can be tested directly.
 *
 * Menu cards show the starting (lowest) price the source actually stated.
 * Size/protein options add on in the cart — a "$8.91–$13.30" span on a burrito
 * with a single protein listed is not how restaurants price a dish.
 */
const { parsePriceTokens } = require('./menu-organizer');

function renderPrice(value, withCents = !Number.isInteger(value)) {
  return withCents ? `$${value.toFixed(2)}` : `$${value}`;
}

function formatPrice(raw, opts = {}) {
  if (opts && opts.marketPrice) return 'Market';
  const values = parsePriceTokens(raw);
  if (!values.length) return '';
  const low = Math.min(...values);
  return renderPrice(low);
}

/** The single number the cart charges: the lowest stated price, never a guess. */
function cartPriceValue(raw) {
  const values = parsePriceTokens(raw);
  return values.length ? Math.min(...values) : '';
}

module.exports = { formatPrice, renderPrice, cartPriceValue };
