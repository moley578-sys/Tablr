'use strict';
// Read-only: fetch one item modal and dump the modifier markup shape.
const BASE = 'https://tacocaporal.ordering.ordercounter.com';
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36';

const jar = new Map();
const cookies = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
function absorb(res) {
  for (const line of res.headers.getSetCookie?.() || []) {
    const [pair] = line.split(';');
    const i = pair.indexOf('=');
    if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
  }
}
async function get(url, xhr = false) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': UA,
      Cookie: cookies(),
      ...(xhr ? { 'X-Requested-With': 'XMLHttpRequest', Referer: `${BASE}/Menu` } : {}),
    },
  });
  absorb(res);
  return res.text();
}
async function post(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'User-Agent': UA,
      Cookie: cookies(),
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
      Referer: `${BASE}/Menu`,
    },
    body,
  });
  absorb(res);
  return res.text();
}

(async () => {
  await get(`${BASE}/Menu`);
  console.log('setLocation', await post(`${BASE}/API/SetLocation`, 'LocationID=285'));
  const menu = await get(`${BASE}/Menu/AjaxMenu?cart=0&method=0&time=0`, true);

  // Pick the Asada taco card and open its modal.
  let href = '';
  let name = '';
  for (const block of menu.split(/(?=<div class="ModalLink MenuButtonModal)/g).slice(1)) {
    const n = (block.match(/class="oo-card-header[^"]*"[^>]*>\s*([^<]+)/) || [])[1] || '';
    if (!/Asada\/Steak/i.test(n) || /Flour/i.test(n)) continue;
    const m = block.match(/data-href="([^"]+)"/);
    if (m) {
      href = m[1].replace(/^\.\.\//, '/');
      name = n.trim();
      break;
    }
  }
  console.log('card', name, 'href', href);
  if (!href) return;

  const modal = await get(`${BASE}${href.startsWith('/') ? href : '/' + href}`, true);
  require('fs').writeFileSync('tmp-modal.html', modal);
  console.log('modal chars', modal.length);

  // Dump structural markers: form groups, option labels, price deltas.
  for (const label of [
    'modifier',
    'Modifier-group',
    'option',
    'subitem',
    'SubItem',
    'radio',
    'checkbox',
    'Tortilla',
    'Onion',
    'Cilantro',
    'Salsa',
    'price',
    'Tax',
    'tax',
  ]) {
    const count = (modal.match(new RegExp(label, 'gi')) || []).length;
    if (count) console.log(`  hits "${label}": ${count}`);
  }

  // Show the first ~80 lines around the first "Tortilla" or "Onion".
  const idx = Math.max(modal.search(/Tortilla/i), modal.search(/Onion/i), modal.search(/SubItem/i));
  console.log('\n--- markup around first modifier signal ---');
  console.log(modal.slice(Math.max(0, idx - 400), idx + 2500));
})();
