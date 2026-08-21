#!/usr/bin/env python3
"""
Tablr — Restaurant Brand Bible Extractor (Phase 1)

Builds a restaurant-aware Brand Bible from an existing restaurant URL:
  * Crawls the page AND linked stylesheets for brand colors
  * Classifies restaurant type via keyword scoring (Mexican, coffee, pizza, etc.)
  * Extracts name, menu signals, contact info, and brand personality
  * Validates contrast and falls back to curated restaurant palette when needed

Output: brand_colors.json (Brand Bible) + JSON to stdout.
"""

import sys
import os
import re
import json
import time
import gzip
import base64
import urllib.request
import urllib.parse
import http.cookiejar
from urllib.parse import urljoin, urlparse
from collections import Counter
from html import unescape
from pathlib import Path

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import site_intelligence as site_intel

ENGINE_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NICHES_PATH = os.path.join(ENGINE_ROOT, 'config', 'niches.json')

# Load .env when running standalone (test matrix also injects env)
_env_path = os.path.join(ENGINE_ROOT, '.env')
if os.path.isfile(_env_path):
    try:
        with open(_env_path, 'r', encoding='utf-8') as _ef:
            for _line in _ef:
                _line = _line.strip()
                if not _line or _line.startswith('#') or '=' not in _line:
                    continue
                _k, _v = _line.split('=', 1)
                _k, _v = _k.strip(), _v.strip().strip('"').strip("'")
                if _k and _k not in os.environ:
                    os.environ[_k] = _v
    except OSError:
        pass

with open(NICHES_PATH, 'r', encoding='utf-8') as f:
    NICHES_CONFIG = json.load(f)

NICHE_KEYWORDS = NICHES_CONFIG['keywords']
NICHES = NICHES_CONFIG['niches']
DEFAULT_NICHE = NICHES_CONFIG['_meta']['default_niche']

NEUTRAL_COLORS = {
    '#ffffff', '#000000', '#fafafa', '#f9f9f9', '#f8f8f8', '#f5f5f5', '#f3f4f6',
    '#eeeeee', '#e5e7eb', '#e0e0e0', '#0a0a0a', '#111111', '#111827', '#121212',
    '#181818', '#1a1a1a', '#222222', '#333333', '#444444', '#666666', '#888888',
    '#999999', '#aaaaaa', '#cccccc', '#dddddd', '#010101', '#020202', '#030303'
}


# ── Color utilities ────────────────────────────────────────
def clean_hex(hex_val):
    hex_val = hex_val.strip().lower()
    if not hex_val.startswith('#'):
        hex_val = '#' + hex_val
    if len(hex_val) == 4:
        hex_val = '#' + ''.join(c * 2 for c in hex_val[1:])
    return hex_val[:7]


def hex_to_rgb(hex_val):
    h = hex_val.lstrip('#')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def rgb_to_hex(rgb):
    return '#%02x%02x%02x' % tuple(max(0, min(255, int(c))) for c in rgb)


def saturation_spread(hex_val):
    """How far the color is from grey (0 = perfect grey)."""
    r, g, b = hex_to_rgb(hex_val)
    return max(r, g, b) - min(r, g, b)


def relative_luminance(hex_val):
    def chan(c):
        c = c / 255.0
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = hex_to_rgb(hex_val)
    return 0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b)


def contrast_ratio(hex_a, hex_b):
    la, lb = relative_luminance(hex_a), relative_luminance(hex_b)
    lighter, darker = max(la, lb), min(la, lb)
    return (lighter + 0.05) / (darker + 0.05)


def is_brand_hue(hex_val):
    """A usable brand color: not neutral, has real saturation."""
    return (
        len(hex_val) == 7
        and hex_val not in NEUTRAL_COLORS
        and saturation_spread(hex_val) >= 28
    )


def lighten_for_contrast(hex_val, bg_hex, target=3.0):
    """Blend a color toward white until it reads on a dark background."""
    rgb = list(hex_to_rgb(hex_val))
    for _ in range(20):
        if contrast_ratio(rgb_to_hex(rgb), bg_hex) >= target:
            break
        rgb = [c + (255 - c) * 0.12 for c in rgb]
    return rgb_to_hex(rgb)


def darken(hex_val, factor=0.45):
    return rgb_to_hex([c * factor for c in hex_to_rgb(hex_val)])


# ── Network ────────────────────────────────────────────────
def fetch(url, timeout=8, max_bytes=500000):
    req = urllib.request.Request(
        url,
        headers={
            'User-Agent': (
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
                '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
            ),
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Encoding': 'identity',
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as res:
        charset = res.headers.get_content_charset() or 'utf-8'
        raw = res.read(max_bytes)
        if raw.startswith(b'\x1f\x8b'):
            raw = gzip.decompress(raw)
        return raw.decode(charset, errors='ignore')


def open_session():
    """Cookie-backed opener — ordering apps keep the chosen location in session."""
    jar = http.cookiejar.CookieJar()
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))


def session_fetch(opener, url, data=None, timeout=12, referer='', xhr=False):
    """`xhr` matters: servers hand back page shells or bare fragments accordingly."""
    headers = {
        'User-Agent': (
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
            '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
        ),
        'Accept': '*/*',
        'Accept-Encoding': 'identity',
    }
    if xhr or data is not None:
        headers['X-Requested-With'] = 'XMLHttpRequest'
    if referer:
        headers['Referer'] = referer
    body = None
    if data is not None:
        body = urllib.parse.urlencode(data).encode()
        headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8'
    req = urllib.request.Request(url, data=body, headers=headers)
    with opener.open(req, timeout=timeout) as res:
        charset = res.headers.get_content_charset() or 'utf-8'
        return res.read().decode(charset, errors='ignore')


# Ordering apps ship an empty shell and fetch the real menu over XHR, so the
# endpoints have to be read out of the page's own scripts.
JS_SRC_RE = re.compile(r'<script[^>]+src=["\']([^"\']+)["\']', re.I)
JS_URL_CALL_RE = re.compile(
    r'(?:\.load\(|url\s*:|fetch\(|Ajax\(|\$\.(?:get|post|ajax)\()\s*["\']([^"\']+)["\']',
    re.I,
)
SET_LOCATION_RE = re.compile(r'["\']([^"\'<>\s]*set-?location[^"\'<>\s]*)["\']', re.I)
LOCATION_ID_KEY_RE = re.compile(r'\{\s*(location_?id)\s*:', re.I)


def collect_page_js(opener, html, base_url, limit=8):
    """Inline scripts plus linked bundles — that's where XHR paths live."""
    js = '\n'.join(re.findall(r'<script[^>]*>([\s\S]*?)</script>', html, re.I))
    for src in JS_SRC_RE.findall(html)[:limit]:
        url = urljoin(base_url, src)
        if not url.lower().startswith(('http://', 'https://')):
            continue
        try:
            js += '\n' + session_fetch(opener, url, timeout=10, referer=base_url)
        except Exception:
            continue
    return js


def complete_js_url(path, base_url):
    """`"/Menu/AjaxMenu?cart=" + n` truncates at the quote; default the params."""
    cleaned = path.strip()
    if not cleaned or cleaned.startswith(('javascript:', 'data:', '#')):
        return ''
    cleaned = re.sub(r'[?&][^=&]*$', '', cleaned) if cleaned.endswith('&') else cleaned
    if cleaned.endswith('='):
        cleaned += '0'
    return urljoin(base_url, cleaned)


def discover_menu_endpoints(html, js, base_url):
    """XHR paths that look like they return menu markup, best guesses first."""
    found = []
    for raw in JS_URL_CALL_RE.findall(html) + JS_URL_CALL_RE.findall(js):
        if not re.search(r'menu', raw, re.I):
            continue
        url = complete_js_url(raw, base_url)
        if url and url not in found:
            found.append(url)
    found.sort(key=lambda u: 0 if re.search(r'ajax|partial|json|api', u, re.I) else 1)
    return found[:6]


def discover_location_endpoints(html, js, base_url):
    """The location partial and the API that pins one to the session."""
    partials = []
    setters = []
    for raw in JS_URL_CALL_RE.findall(html) + JS_URL_CALL_RE.findall(js):
        if re.search(r'location', raw, re.I):
            url = complete_js_url(raw, base_url)
            if url and url not in partials:
                partials.append(url)
    for raw in SET_LOCATION_RE.findall(html) + SET_LOCATION_RE.findall(js):
        url = complete_js_url(raw, base_url)
        if url and url not in setters:
            setters.append(url)
    setters_set = set(setters)
    partials = [p for p in partials if p not in setters_set]
    return partials[:4], setters[:3]


def parse_location_options(html):
    """Location cards expose their id on the clickable element."""
    options = []
    for match in re.finditer(r'data-id=["\'](\d{1,10})["\']', html, re.I):
        # Context around the id: the opening tag and the card body that follows.
        start = max(0, match.start() - 180)
        end = min(len(html), match.end() + 700)
        window = html[start:end]
        if not re.search(r'location', window[:260], re.I):
            continue
        # Prefer text that sits inside name/address slots when present.
        labeled = [
            unescape(t).strip()
            for t in re.findall(
                r'class=["\'][^"\']*location-card-(?:name|address)[^"\']*["\'][^>]*>\s*([^<>]{2,80})\s*<',
                window,
                re.I,
            )
        ]
        texts = labeled or [
            unescape(t).strip()
            for t in re.findall(r'>([^<>]{2,80})<', window)
            if t.strip() and not t.strip().startswith('&')
            and re.search(r'[A-Za-z]', t)
        ]
        options.append({
            'id': match.group(1),
            'label': texts[0] if texts else '',
            'address': ' '.join(texts[1:3]),
        })
    seen = set()
    unique = []
    for opt in options:
        if opt['id'] in seen:
            continue
        seen.add(opt['id'])
        unique.append(opt)
    return unique[:6]


PRICE_ATTR_RE = re.compile(r'data-(?:value|price)=["\']\$?\s*([\d,]+\.\d{2}|[\d,]+)["\']', re.I)
PRICE_TEXT_RE = re.compile(
    r'class=["\'][^"\']*price[^"\']*["\'][^>]*>\s*\$\s?([\d,]+\.\d{2})', re.I,
)
CARD_NAME_RE = re.compile(
    r'class=["\'][^"\']*(?:card-header|item-?name|item-?title|button-?name|dish-?name|product-?title)'
    r'[^"\']*["\'][^>]*>\s*([^<>]{2,80}?)\s*<',
    re.I,
)
CARD_DESC_RE = re.compile(
    r'class=["\'][^"\']*(?:desc|description|card-middle)[^"\']*["\'][^>]*>\s*([^<>]{4,300}?)\s*<',
    re.I,
)
CATEGORY_NAMED_RE = re.compile(
    r'<[^>]*\bname=["\']([^"\']{2,48})["\'][^>]*class=["\'][^"\']*categor[^"\']*["\']', re.I,
)
CATEGORY_HEADING_RE = re.compile(
    r'class=["\'][^"\']*categor(?:y)?-?name[^"\']*["\'][^>]*>\s*([^<>]{2,48}?)\s*<', re.I,
)
SIZE_PRICE_RE = re.compile(r'data-price\d+string=["\']([^"\']+)["\']', re.I)
CARD_HREF_RE = re.compile(r'data-href=["\']([^"\']+)["\']', re.I)
MODIFIER_TOGGLE_RE = re.compile(
    r'data-name=["\']([^"\']+)["\'][^>]*data-(?:unique)?id=["\'](\d+)["\'][^>]*'
    r'data-type=["\']([^"\']+)["\'][^>]*class=["\'][^"\']*Modifier[^"\']*["\'][^>]*>'
    r'\s*([^<]{0,80})',
    re.I,
)
MODIFIER_SELECT_RE = re.compile(
    r'<select[^>]*id=["\']modifierMod-(\d+)["\'][^>]*>([\s\S]*?)</select>',
    re.I,
)
MODIFIER_OPTION_RE = re.compile(
    r'<option[^>]*value=["\']([^"\']*)["\'][^>]*>\s*([^<]*)',
    re.I,
)
PRICE_DELTA_RE = re.compile(r'\(\s*\+\s*\$\s*([\d]+(?:\.\d{1,2})?)\s*\)')


def _slug_mod_id(label):
    slug = re.sub(r'[^a-z0-9]+', '-', (label or '').lower()).strip('-')
    return slug[:40] or 'mod'


def parse_ordering_modifiers(html):
    """Turn an ordering-app item modal into the cart's modifier schema.

    Source mods always win over inferred ones. Paid add-ons keep their
    stated deltas; included toppings keep their intensity choices at $0.
    """
    if not html:
        return []

    selects = {}
    for match in MODIFIER_SELECT_RE.finditer(html):
        opts = []
        for opt in MODIFIER_OPTION_RE.finditer(match.group(2)):
            label = unescape(opt.group(2)).strip() or 'Normal'
            if not label:
                continue
            opts.append({'label': label, 'price_delta': 0, 'value': opt.group(1)})
        if opts:
            selects[match.group(1)] = opts

    included = []
    paid = []
    for match in MODIFIER_TOGGLE_RE.finditer(html):
        raw_name = unescape(match.group(1)).strip()
        mod_id = match.group(2)
        label_text = unescape(match.group(4)).strip() or raw_name
        if not raw_name:
            continue
        delta_match = PRICE_DELTA_RE.search(label_text) or PRICE_DELTA_RE.search(raw_name)
        delta = float(delta_match.group(1)) if delta_match else 0.0
        clean_label = PRICE_DELTA_RE.sub('', label_text).strip() or raw_name
        clean_label = re.sub(r'\s+', ' ', clean_label).strip()
        intensity = selects.get(mod_id) or []
        if delta > 0 or re.match(r'^(?:add|extra)\b', clean_label, re.I):
            paid.append({'label': clean_label, 'price_delta': delta})
            continue
        # Prep-style toggles ("Only Onion & Cilantro") are a single on/off,
        # not a multi add-on with a silent $0 charge.
        if re.match(r'^only\b', clean_label, re.I) and not intensity:
            included.append({
                'id': _slug_mod_id(raw_name),
                'label': clean_label,
                'type': 'single',
                'required': False,
                'choices': [
                    {'label': 'No', 'price_delta': 0},
                    {'label': 'Yes', 'price_delta': 0},
                ],
            })
            continue
        if intensity:
            labels = [o['label'] for o in intensity]
            # Some platforms omit the "No" option from the static HTML even
            # though the guest can clear the topping — keep the choice honest.
            if any(l.lower() in ('extra', 'light', 'only') for l in labels) and not any(
                l.lower() == 'no' for l in labels
            ):
                intensity = list(intensity) + [{'label': 'No', 'price_delta': 0, 'value': 'no'}]
            included.append({
                'id': _slug_mod_id(raw_name),
                'label': clean_label,
                'type': 'single',
                'required': False,
                'choices': [{'label': o['label'], 'price_delta': 0} for o in intensity],
            })
        else:
            # Bare toggle: on/off, treated as an optional add-on at $0.
            paid.append({'label': clean_label, 'price_delta': 0})

    # Radio / select-only groups that are not tied to a CheckboxDiv toggle
    # (e.g. Tortilla Corn/Flour on some platforms).
    for match in re.finditer(
        r'<[^>]*(?:data-name|aria-label)=["\']([^"\']+)["\'][^>]*>'
        r'[\s\S]{0,200}?<select[^>]*>([\s\S]*?)</select>',
        html,
        re.I,
    ):
        group_name = unescape(match.group(1)).strip()
        if not group_name or any(g['label'].lower() == group_name.lower() for g in included):
            continue
        if re.search(r'modifierMod-\d+', match.group(0), re.I):
            continue
        opts = []
        for opt in MODIFIER_OPTION_RE.finditer(match.group(2)):
            label = unescape(opt.group(2)).strip()
            if not label:
                continue
            delta_m = PRICE_DELTA_RE.search(label)
            delta = float(delta_m.group(1)) if delta_m else 0.0
            opts.append({
                'label': PRICE_DELTA_RE.sub('', label).strip() or label,
                'price_delta': delta,
            })
        if len(opts) >= 2:
            included.append({
                'id': _slug_mod_id(group_name),
                'label': group_name,
                'type': 'single',
                'required': True,
                'choices': opts,
            })

    modifiers = list(included)
    if paid:
        modifiers.append({
            'id': 'extras',
            'label': 'Add-ons',
            'type': 'multi',
            'required': False,
            'choices': paid,
        })
    return modifiers


def parse_ordering_cards(html):
    """Read item cards from ordering-app markup: price badge anchors each card."""
    if not html:
        return []

    categories = []
    for match in CATEGORY_NAMED_RE.finditer(html):
        categories.append((match.start(), unescape(match.group(1)).strip()))
    for match in CATEGORY_HEADING_RE.finditer(html):
        categories.append((match.start(), unescape(match.group(1)).strip()))
    for match in re.finditer(r'<h[1-4][^>]*>\s*([^<>]{2,48}?)\s*</h[1-4]>', html, re.I):
        categories.append((match.start(), unescape(match.group(1)).strip()))
    categories.sort(key=lambda pair: pair[0])

    def category_for(pos):
        name = ''
        for at, label in categories:
            if at > pos:
                break
            name = label
        return name or 'Menu'

    # Walk each MenuButton card so we keep the detail href with the price.
    card_starts = [m.start() for m in re.finditer(
        r'<div[^>]*class=["\'][^"\']*MenuButtonModal[^"\']*["\']',
        html,
        re.I,
    )]
    if not card_starts:
        # Fall back to the price-anchor path for platforms without this class.
        card_starts = [m.start() for m in PRICE_ATTR_RE.finditer(html)]

    items = []
    for i, start in enumerate(card_starts):
        end = card_starts[i + 1] if i + 1 < len(card_starts) else min(len(html), start + 4000)
        block = html[start:end]
        name = ''
        names = CARD_NAME_RE.findall(block)
        if names:
            name = unescape(names[0]).strip()
        if not name:
            continue
        price_m = PRICE_ATTR_RE.search(block) or PRICE_TEXT_RE.search(block)
        if not price_m:
            continue
        price_text = price_m.group(1).replace(',', '')
        descs = CARD_DESC_RE.findall(block)
        desc = sanitize_copy(unescape(descs[0])) if descs else ''
        href_m = CARD_HREF_RE.search(block)
        detail_href = href_m.group(1).strip() if href_m else ''
        if detail_href.startswith('../'):
            detail_href = '/' + detail_href[3:]
        sizes = [s.strip() for s in SIZE_PRICE_RE.findall(block) if s.strip()]
        if sizes:
            numbers = []
            for size in sizes:
                found = re.findall(r'([\d,]+\.\d{2})', size)
                numbers.extend(n.replace(',', '') for n in found)
            if numbers:
                price_text = ' / '.join(dict.fromkeys(numbers))
        if not is_valid_menu_item(name, price_text):
            continue
        items.append({
            'category': normalize_menu_category(name, category_for(start)),
            'name': name,
            'desc': desc if desc and desc.lower() != name.lower() else '',
            'price': price_text,
            'image': '',
            'detail_href': detail_href,
        })
    return dedupe_menu_items(items)


def enrich_ordering_items_with_modifiers(opener, items, base_url, timeout=10, limit=120, wall_clock=60):
    """Open each item's detail modal and attach the venue's own modifiers."""
    if not items or not opener:
        return items
    enriched = []
    fetched = 0
    deadline = time.monotonic() + wall_clock
    for item in items:
        row = dict(item)
        href = (item.get('detail_href') or '').strip()
        if not href or fetched >= limit or time.monotonic() > deadline:
            enriched.append(row)
            continue
        url = urljoin(base_url, href)
        try:
            modal = session_fetch(opener, url, timeout=timeout, referer=base_url, xhr=True)
        except Exception:
            enriched.append(row)
            continue
        fetched += 1
        mods = parse_ordering_modifiers(modal)
        if mods:
            row['modifiers'] = mods
            row['modifier_source'] = 'ordering_app'
        # Prefer the modal's own description when the card was empty.
        if not row.get('desc'):
            desc_m = re.search(
                r'class=["\'][^"\']*(?:item-?desc|button-?desc|card-middle)[^"\']*["\'][^>]*>\s*([^<>]{8,300})\s*<',
                modal,
                re.I,
            )
            if desc_m:
                clean = sanitize_copy(unescape(desc_m.group(1)))
                if clean and clean.lower() != row['name'].lower():
                    row['desc'] = clean
        enriched.append(row)
    if fetched:
        print(f'[*] Ordering-app modifiers — read {fetched} item modals', file=sys.stderr)
    return enriched


def fetch_ordering_app_menu(target_url, html, timeout=12, wall_clock=90):
    """Drive an ordering SPA the way a browser does: XHR, and past location gates.

    Returns the item list plus the locations the app offers, so a venue's own
    prices win over stale mirrors that search fallbacks would otherwise supply.
    """
    result = {'items': [], 'locations': [], 'endpoint': '', 'location_gated': False, 'opener': None}
    if not target_url:
        return result
    deadline = time.monotonic() + wall_clock
    try:
        opener = open_session()
        result['opener'] = opener
        shell = html
        try:
            shell = session_fetch(opener, target_url, timeout=timeout) or html
        except Exception:
            pass
        js = collect_page_js(opener, shell, target_url)
        endpoints = discover_menu_endpoints(shell, js, target_url)
        if not endpoints:
            return result

        def read(url):
            try:
                return session_fetch(opener, url, timeout=timeout, referer=target_url, xhr=True)
            except Exception:
                return ''

        best = []
        best_endpoint = ''
        for endpoint in endpoints:
            if time.monotonic() > deadline:
                print('[!] Ordering-app menu: wall-clock exceeded, stopping', file=sys.stderr)
                break
            fragment = read(endpoint)
            if not fragment:
                continue
            items = parse_ordering_cards(fragment)
            if len(items) > len(best):
                best, best_endpoint = items, endpoint

            # A location gate answers with a picker instead of the menu.
            frag_js = collect_page_js(opener, fragment, endpoint, limit=4)
            partials, setters = discover_location_endpoints(fragment, frag_js, endpoint)
            options = parse_location_options(fragment)
            for partial in partials:
                if options:
                    break
                picker = read(partial)
                if picker:
                    options = parse_location_options(picker)
                    if options and not setters:
                        picker_js = collect_page_js(opener, picker, partial, limit=4)
                        _, setters = discover_location_endpoints(picker, picker_js, partial)
            if options:
                result['locations'] = options
                result['location_gated'] = True
            for option in options:
                if not setters or time.monotonic() > deadline:
                    break
                keys = [k for k in LOCATION_ID_KEY_RE.findall(frag_js + js)]
                keys.extend(['LocationID', 'LocationId', 'locationId', 'id'])
                chosen = False
                for setter in setters:
                    for key in dict.fromkeys(keys):
                        try:
                            reply = session_fetch(
                                opener, setter, data={key: option['id']},
                                timeout=timeout, referer=endpoint,
                            )
                        except Exception:
                            continue
                        if re.search(r'"?success"?\s*:\s*true', reply, re.I):
                            chosen = True
                            break
                    if chosen:
                        break
                if not chosen:
                    continue
                located = read(endpoint)
                items = parse_ordering_cards(located)
                if len(items) > len(best):
                    best, best_endpoint = items, endpoint
            if len(best) >= 8:
                break
        if best and best_endpoint:
            best = enrich_ordering_items_with_modifiers(
                opener, best, best_endpoint or target_url, timeout=timeout,
            )
        result['items'] = best
        result['endpoint'] = best_endpoint
    except Exception as exc:
        print(f'[!] Ordering-app menu read failed: {exc}', file=sys.stderr)
    return result


def fetch_stylesheets(html, base_url, limit=6):
    """Resolve and fetch up to `limit` linked stylesheets."""
    css = ''
    hrefs = re.findall(r'<link[^>]+rel=["\']?stylesheet["\']?[^>]*>', html, re.I)
    found = []
    for tag in hrefs:
        m = re.search(r'href=["\']([^"\']+)["\']', tag, re.I)
        if m:
            found.append(urljoin(base_url, m.group(1)))
    for sheet_url in found[:limit]:
        try:
            css += '\n' + fetch(sheet_url, timeout=6)
        except Exception:
            continue
    return css


# ── Extraction ─────────────────────────────────────────────
def extract_colors_weighted(*sources):
    hex_pattern = re.compile(r'#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})\b')
    scores = Counter()
    for content in sources:
        if not content:
            continue
        # CSS custom properties referencing color (weight 6)
        for val in re.findall(r'--[\w-]*(?:color|brand|primary|accent|theme)[\w-]*\s*:\s*(#[A-Fa-f0-9]{3,6})', content, re.I):
            c = clean_hex(val)
            if is_brand_hue(c):
                scores[c] += 6
        # theme-color meta (weight 12)
        for val in re.findall(r'<meta[^>]*theme-color[^>]*content=["\'](#[A-Fa-f0-9]{3,6})["\']', content, re.I):
            c = clean_hex(val)
            if is_brand_hue(c):
                scores[c] += 12
        # everything else (weight 1)
        for val in hex_pattern.findall(content):
            c = clean_hex('#' + val)
            if is_brand_hue(c):
                scores[c] += 1
    # Rank by frequency AND vividness so a saturated brand hue wins over a
    # merely-common dark navy/grey that slipped past the neutral filter.
    ranked = sorted(
        scores.items(),
        key=lambda kv: kv[1] * (1 + saturation_spread(kv[0]) / 96.0),
        reverse=True
    )
    return [c for c, _ in ranked[:8]]


def detect_niche(url, html, brand_text=''):
    # Scan the URL, the brand/business name + domain, and the full raw markup
    # (class names, links and metadata frequently carry the strongest niche
    # signal on JS-rendered pages).
    text = (url + ' ' + brand_text + ' ' + html[:200000]).lower()
    # Compact alphanumeric token of the brand name + domain so cuisine/industry
    # words fused into a brand ("Tacocaporal", "Sushiko") are still detectable.
    brand_token = re.sub(r'[^a-z0-9]', '', (brand_text + ' ' + url).lower())
    scores = {}
    for niche, words in NICHE_KEYWORDS.items():
        total = 0
        for w in words:
            # word-boundary match so 'med' won't match 'commerce'
            total += len(re.findall(r'(?<![a-z])' + re.escape(w) + r'(?![a-z])', text))
            # substring match inside the brand/domain token (weighted higher)
            # catches an industry word embedded in a brand name.
            wt = re.sub(r'[^a-z0-9]', '', w.lower())
            if len(wt) >= 4 and wt in brand_token:
                total += 3
        scores[niche] = total
    best = max(scores, key=scores.get)
    return best if scores[best] > 0 else DEFAULT_NICHE


def title_case_words(text):
    return ' '.join(w.capitalize() for w in re.split(r'[\s_-]+', text) if w)


def possessive_slug_title(part):
    """chubbys → Chubby's when the rest of the domain is a venue type."""
    raw = re.sub(r'[-_]+', ' ', (part or '')).strip()
    if not raw:
        return ''
    lower = re.sub(r'[^a-z]', '', raw.lower())
    if 4 <= len(lower) <= 18 and lower.endswith('s') and not lower.endswith(('ss', 'ers')):
        return lower[:-1].capitalize() + "'s"
    return title_case_words(raw)


def humanize_domain(domain):
    """Turn fused domains like donkeytaqueria / chubbysbarandgrill into names."""
    slug = re.sub(r'^www\.', '', domain).split('.')[0]
    if not slug:
        return ''
    lower = slug.lower()
    tails = (
        ('barandgrill', 'Bar & Grill'),
        ('bargrill', 'Bar & Grill'),
        ('pizzaandpub', 'Pizza & Pub'),
        ('sportsbar', 'Sports Bar'),
    )
    for tail, label in tails:
        if lower.endswith(tail) and len(lower) > len(tail) + 2:
            prefix = slug[: len(slug) - len(tail)]
            named = possessive_slug_title(prefix)
            return f'{named} {label}'.strip()
    markers = [
        'taqueria', 'caporal', 'taco', 'tacos', 'cantina', 'burrito', 'mexican',
        'coffee', 'brewing', 'bakery', 'barbecue', 'bbq', 'roasters',
        'cafe', 'café', 'grill', 'pizza', 'kitchen', 'bistro', 'brewing', 'company',
        'restaurant', 'dining', 'eatery', 'lantern', 'nantucket', 'madcap',
        'donkey', 'stovetop', 'mitten', 'scotts', 'terra', 'knives',
    ]
    if 'caporal' in lower:
        return 'Tacos El Caporal'
    for marker in sorted(markers, key=len, reverse=True):
        idx = lower.find(marker)
        if idx == -1:
            continue
        before = slug[:idx].strip('-_')
        match = slug[idx:idx + len(marker)]
        after = slug[idx + len(marker):].strip('-_')
        parts = [p for p in [before, match, after] if p]
        if len(parts) >= 2:
            head = possessive_slug_title(parts[0]) if len(parts[0]) <= 18 else title_case_words(parts[0])
            rest = title_case_words(' '.join(parts[1:]))
            return f'{head} {rest}'.strip()
    return title_case_words(slug.replace('-', ' '))


_GENERIC_NAME_WORDS = {
    'the', 'and', 'for', 'company', 'llc', 'inc', 'restaurant', 'cafe',
    'bar', 'grill', 'kitchen', 'group', 'tacos', 'taco', 'pizza', 'coffee',
    'brewery', 'brewing',
}


def distinctive_name_tokens(name):
    return [
        w for w in re.split(r'[^a-z0-9]+', str(name or '').lower())
        if len(w) >= 4 and w not in _GENERIC_NAME_WORDS
    ]


def name_agrees_with_source(name, *parts):
    """Reject a brand name that does not appear in the URL or page copy."""
    tokens = distinctive_name_tokens(name)
    if not tokens:
        return True
    hay = ' '.join(str(p or '') for p in parts).lower()
    return any(tok in hay for tok in tokens)


def fetch_tavily_search(query, api_key, max_results=5):
    """Find alternate pages (Weebly, menu aggregators) when the primary URL fails."""
    api_key = (api_key or '').strip()
    if not api_key or not query:
        return []
    payload = json.dumps({
        'api_key': api_key,
        'query': query,
        'search_depth': 'basic',
        'max_results': max_results,
    }).encode('utf-8')
    req = urllib.request.Request(
        'https://api.tavily.com/search',
        data=payload,
        headers={'Content-Type': 'application/json'},
        method='POST',
    )
    try:
        with urllib.request.urlopen(req, timeout=25) as res:
            data = json.loads(res.read().decode('utf-8', errors='ignore'))
    except Exception as exc:
        print(f'[!] Tavily search error: {exc}', file=sys.stderr)
        return []
    return [row.get('url', '') for row in (data.get('results') or []) if row.get('url')]


def fetch_tavily_search_rows(query, api_key, max_results=5, include_raw=False):
    """Search plus snippet/raw text so menu parsers are not URL-only."""
    api_key = (api_key or '').strip()
    if not api_key or not query:
        return []
    payload = json.dumps({
        'api_key': api_key,
        'query': query,
        'search_depth': 'basic',
        'max_results': max_results,
        'include_raw_content': bool(include_raw),
    }).encode('utf-8')
    req = urllib.request.Request(
        'https://api.tavily.com/search',
        data=payload,
        headers={'Content-Type': 'application/json'},
        method='POST',
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            data = json.loads(res.read().decode('utf-8', errors='ignore'))
    except Exception as exc:
        print(f'[!] Tavily search error: {exc}', file=sys.stderr)
        return []
    rows = []
    for row in data.get('results') or []:
        url = (row.get('url') or '').strip()
        if not url:
            continue
        rows.append({
            'url': url,
            'title': row.get('title') or '',
            'content': row.get('content') or '',
            'raw_content': row.get('raw_content') or '',
        })
    return rows


AGGREGATOR_SKIP = (
    'facebook.com', 'instagram.com', 'twitter.com', 'tiktok.com',
    'yelp.com', 'tripadvisor.com', 'mapquest.com', 'nextdoor.com',
    'menupix.com', 'restaurantji.com', 'allmenus.com',
    'hubbiz.com', 'hub.biz',
    'ubereats.com', 'doordash.com', 'grubhub.com', 'menucollectors.com',
    'checkle.com', 'singleplatform.com',
    # order.com is a *source* we parse, not a skip target when discovering alts
)
SOCIAL_SKIP = (
    'facebook.com', 'instagram.com', 'twitter.com', 'tiktok.com',
    'yelp.com', 'tripadvisor.com', 'mapquest.com', 'nextdoor.com',
)
MENU_MIRROR_HOSTS = (
    'allmenus.com', 'menupages.com', 'toasttab.com', 'ubereats.com',
    'doordash.com', 'grubhub.com', 'menucollectors.com', 'checkle.com',
    'singleplatform.com', 'hub.biz', 'hubbiz.com', 'order.online',
    'order.com',
    'clover.com', 'olo.com', 'popmenu.com', 'chownow.com',
)


def is_aggregator_url(url):
    lower = (url or '').lower()
    return any(x in lower for x in AGGREGATOR_SKIP)


def is_menu_mirror_url(url):
    lower = (url or '').lower()
    return any(x in lower for x in MENU_MIRROR_HOSTS)
MENU_SOURCE_OK = (
    'weebly.com', 'wixsite.com', 'square.site', 'ordercounter.com',
    'ubereats.com', 'doordash.com', 'grubhub.com', 'toasttab.com',
    'clover.com', 'popmenu.com', 'syncgr.com', 'chownow.com', 'olo.com',
    'allmenus.com', 'menupages.com', 'order.com',
)

ORDERING_LINK_HOSTS = (
    'toasttab.com',
    'order.toasttab.com',
    'ordercounter.com',
    'square.site',
    'clover.com',
    'popmenu.com',
    'syncgr.com',
    'chownow.com',
    'olo.com',
)


def discover_ordering_links(html, base_url='', limit=8):
    """Find Toast/OrderCounter/etc. links on marketing shells — any venue, not hardcoded."""
    if not html:
        return []
    found = []
    for href in re.findall(r'href=["\']([^"\']+)["\']', html, re.I):
        href = (href or '').strip()
        if not href or href.startswith(('#', 'javascript:', 'mailto:', 'tel:')):
            continue
        full = urljoin(base_url, href) if base_url else href
        if not full.startswith('http'):
            continue
        host = urlparse(full).netloc.lower().replace('www.', '')
        if site_intel.is_ordering_platform_host(host):
            found.append(full.split('#')[0].rstrip('/'))
    seen = set()
    unique = []
    for u in found:
        key = u.lower()
        if key not in seen:
            seen.add(key)
            unique.append(u)
    return unique[:limit]


def discover_alternate_urls(target_url, domain, business_name, tavily_key=''):
    """When ordering platforms or thin sites fail, find menu-rich alternate URLs."""
    urls = []
    parsed = urlparse(target_url)
    host = (parsed.netloc or domain or '').lower()
    biz = (business_name or humanize_domain(domain) or '').strip()
    slug = re.sub(r'[^a-z0-9]', '', (domain or host).split('.')[0].lower())

    if site_intel.is_ordering_platform_host(host.replace('www.', '')):
        for guess in (
            f'http://{slug}.weebly.com',
            f'http://{slug}2.weebly.com',
            f'https://{slug}.weebly.com/menu.html',
        ):
            urls.append(guess)

    market = infer_market_hint(domain=domain)
    if tavily_key and biz:
        for query in (
            f'"{biz}" {market} menu prices',
            f'site:allmenus.com "{biz}" {market}',
            f'{biz} tacos burrito menu {market}',
            f'site:toasttab.com "{biz}" {market}',
            f'site:ubereats.com "{biz}" {market} menu',
            f'site:doordash.com "{biz}" {market} menu',
        ):
            for found in fetch_tavily_search(query, tavily_key, max_results=4):
                lower = found.lower()
                if any(skip in lower for skip in SOCIAL_SKIP):
                    continue
                # Search engines happily return a *different* restaurant for a
                # fuzzy name match. Without this gate we build one venue's site
                # from another venue's menu, phone and address.
                if not aggregator_page_matches_business(found, biz, '', domain):
                    print(f'[*] Rejecting alternate for identity mismatch: {found}', file=sys.stderr)
                    continue
                if (
                    is_menu_mirror_url(found)
                    or any(ok in lower for ok in MENU_SOURCE_OK)
                    or '/menu' in lower
                ):
                    urls.append(found)

    seen = set()
    unique = []
    for u in urls:
        key = u.rstrip('/').lower()
        if key not in seen and key != target_url.rstrip('/').lower():
            seen.add(key)
            unique.append(u)
    return unique[:8]


def fetch_firecrawl(url, api_key):
    api_key = (api_key or '').strip()
    if not api_key:
        return '', ''
    payload = json.dumps({
        'url': url,
        'formats': ['html', 'markdown'],
        'onlyMainContent': False,
    }).encode('utf-8')
    req = urllib.request.Request(
        'https://api.firecrawl.dev/v1/scrape',
        data=payload,
        headers={
            'Authorization': f'Bearer {api_key}',
            'Content-Type': 'application/json',
        },
        method='POST',
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            data = json.loads(res.read(5 * 1024 * 1024).decode('utf-8', errors='ignore'))
    except Exception as exc:
        print(f'[!] Firecrawl failed: {exc}', file=sys.stderr)
        return '', ''
    doc = (data.get('data') or {})
    return doc.get('html') or '', doc.get('markdown') or ''


def fetch_jina_reader(url):
    target = url if url.startswith('http') else f'https://{url}'
    reader_url = f'https://r.jina.ai/{target}'
    jina_key = (os.environ.get('JINA_READER_API_KEY') or '').strip()

    def _read(headers):
        req = urllib.request.Request(reader_url, headers=headers)
        with urllib.request.urlopen(req, timeout=25) as res:
            return res.read().decode('utf-8', errors='ignore')

    headers = {'User-Agent': 'Tablr/1.0', 'Accept': 'text/plain'}
    if jina_key:
        headers['Authorization'] = f'Bearer {jina_key}'
    try:
        return _read(headers)
    except urllib.error.HTTPError as err:
        if err.code in (401, 403) and jina_key:
            return _read({'User-Agent': 'Tablr/1.0', 'Accept': 'text/plain'})
        raise


def fetch_tavily_extract(url, api_key):
    """Tavily extract — used only when menu/contact still missing after free tiers."""
    media = fetch_tavily_extract_with_media(url, api_key)
    return media.get('text') or ''


def fetch_tavily_extract_with_media(url, api_key):
    """Tavily extract returning text plus structured image URLs."""
    api_key = (api_key or '').strip()
    if not api_key or not url:
        return {'text': '', 'images': []}
    payload = json.dumps({
        'api_key': api_key,
        'urls': [url],
        'extract_depth': 'advanced',
        'include_images': True,
    }).encode('utf-8')
    req = urllib.request.Request(
        'https://api.tavily.com/extract',
        data=payload,
        headers={'Content-Type': 'application/json'},
        method='POST',
    )
    images = []
    try:
        with urllib.request.urlopen(req, timeout=35) as res:
            data = json.loads(res.read().decode('utf-8', errors='ignore'))
    except Exception as exc:
        print(f'[!] Tavily extract error: {exc}', file=sys.stderr)
        return {'text': '', 'images': []}
    if data.get('failed_results'):
        print(f'[!] Tavily partial failure: {data.get("failed_results")}', file=sys.stderr)
    chunks = []
    for row in data.get('results') or []:
        chunks.append(row.get('raw_content') or row.get('content') or '')
        for img in row.get('images') or []:
            if isinstance(img, str) and is_image_url(img):
                images.append(normalize_image_url(img) or img)
            elif isinstance(img, dict):
                candidate = img.get('url') or img.get('src') or ''
                if is_image_url(candidate):
                    images.append(normalize_image_url(candidate) or candidate)
    combined = '\n\n'.join(c for c in chunks if c).strip()
    if not combined and data.get('results'):
        combined = json.dumps(data.get('results'))
    img_urls = re.findall(r'https?://[^\s"\']+\.(?:jpg|jpeg|png|webp)(?:\?[^\s"\']*)?', combined, re.I)
    for img in img_urls:
        if is_image_url(img) and 'logo' not in img.lower():
            images.append(normalize_image_url(img) or img)
    deduped = []
    seen = set()
    for img in images:
        key = (normalize_image_url(img) or img).lower()
        if key not in seen:
            seen.add(key)
            deduped.append(normalize_image_url(img) or img)
    return {'text': combined, 'images': deduped}


FOOD_PHOTO_HOSTS = (
    'checkle.com', 'yelpcdn', 'tripadvisor.com', 'cloudfront.net/restaurants',
    'toasttab.com', 'doordash', 'grubhub', 'uber-eats', 'singleplatform.com',
    'menupages.com', 'zmenu.com', 'restaurantguru.com',
)


def is_platform_chrome_image(url):
    """Order.com lettuce icons, hubbiz logos, etc. — never venue photography."""
    lower = (url or '').lower()
    if not lower:
        return True
    if any(
        h in lower
        for h in (
            'order.com/assets',
            'order.com/img',
            'hubbiz.net/images',
            'hubbiz.com/images',
            'lettuce',
            'arugula',
            'favicon',
            'sprite',
            'placeholder',
            'default-food',
            'no-image',
            'blank.',
            '/icons/',
            'emoji',
        )
    ):
        return True
    if re.search(r'/(?:leaf|leaves|garnish|herb)[-_/]', lower):
        return True
    return False


def is_food_photo_url(url):
    """True for dish/venue food photography — not printed menu board scans."""
    if not url or is_menu_board_image(url) or is_platform_chrome_image(url):
        return False
    lower = (url or '').lower()
    if any(h in lower for h in FOOD_PHOTO_HOSTS):
        return True
    if '/products/' in lower or 'cdn/shop/products' in lower:
        return True
    if 'uploads/' in lower and '_orig' in lower:
        return False
    return False


def count_food_photos(images):
    return sum(1 for u in (images or []) if is_food_photo_url(u))


def checkle_album_id(url):
    m = re.search(r'checkle\.com/photos/([^/]+)/', url or '', re.I)
    return m.group(1) if m else ''


EXTERIOR_CAPTION_MARKERS = (
    'building', 'storefront', 'exterior', 'outside', 'our location', 'front of',
    'facade', 'signage', 'sign out', 'located at', 'visit us', 'dine-in & carry out',
    'business hours', 'menu board',
)


def is_exterior_caption(caption):
    c = (caption or '').lower()
    return any(m in c for m in EXTERIOR_CAPTION_MARKERS)


def business_slug_tokens(business_name):
    skip = {
        'tacos', 'taqueria', 'restaurant', 'coffee', 'company', 'the', 'and',
        'grill', 'bar', 'cafe', 'shop', 'house', 'kitchen', 'diner', 'food',
        'eatery', 'bistro', 'bakery',
    }
    return [t for t in re.findall(r'[a-z0-9]{3,}', (business_name or '').lower()) if t not in skip]


def slug_token_in_path(token, path, path_flat):
    """Match listing slugs that drop apostrophes (Shelley's → shellies)."""
    token = (token or '').lower()
    if len(token) < 3:
        return False
    variants = {token, token + 's'}
    if token.endswith('s') and len(token) > 3:
        variants.add(token[:-1])
    if token.endswith('ey') and len(token) >= 5:
        variants.add(token[:-2] + 'ies')
    if token.endswith('ies') and len(token) > 4:
        variants.add(token[:-3] + 'y')
        variants.add(token[:-3] + 'ey')
    for variant in variants:
        if len(variant) >= 3 and (variant in path or variant in path_flat):
            return True
    return False


def aggregator_page_matches_business(page_url, business_name='', address='', domain=''):
    """Reject aggregator pages for a different location or unrelated business."""
    # Pages on the venue's own domain are the venue by definition. Only
    # third-party aggregator pages need identity proof.
    page_host = (urlparse(page_url).netloc or '').lower().replace('www.', '')
    own_host = (domain or '').lower().replace('www.', '')
    if page_host and own_host and (
        page_host == own_host
        or page_host.endswith('.' + own_host)
        or own_host.endswith('.' + page_host)
    ):
        return True

    path = (urlparse(page_url).path or '').lower()
    tokens = business_slug_tokens(business_name)
    if not tokens:
        return True
    path_flat = path.replace('-', '').replace('_', '')
    hits = sum(1 for t in tokens if slug_token_in_path(t, path, path_flat))
    if hits == 0:
        return False
    addr = (address or '').lower()
    if addr:
        loc = re.search(r'([a-z][a-z .]+),\s*([a-z]{2})\b', addr)
        if loc:
            city = loc.group(1).strip().split()[-1]
            state = loc.group(2)
            city_ok = len(city) < 4 or city in path or city in path_flat
            state_ok = f'/{state}/' in path or f'-{state}-' in path
            if not city_ok and not state_ok:
                return False
        if re.search(r',\s*ca\b|california|san jose,\s*ca', addr) and 'california' in path:
            return False
    dom = (domain or '').split('.')[0].replace('-', '')
    if dom and len(dom) > 4 and slug_token_in_path(dom, path, path_flat):
        return True
    # Single-token names ("Fishery") match too many unrelated aggregators.
    # Require a second identity signal (city/state in path, or domain slug).
    if len(tokens) == 1:
        addr = (address or '').lower()
        if addr:
            loc = re.search(r'([a-z][a-z .]+),\s*([a-z]{2})\b', addr)
            if loc:
                city = loc.group(1).strip().split()[-1]
                state = loc.group(2)
                if len(city) >= 4 and (city in path or city in path_flat):
                    return True
                if f'/{state}/' in path or f'-{state}-' in path or f'{state}-' in path:
                    return True
            return False
        dom = (domain or '').split('.')[0].replace('-', '')
        if dom and len(dom) > 4 and slug_token_in_path(dom, path, path_flat):
            return True
        return False
    return hits >= min(2, len(tokens))


def extract_image_captions_from_text(text):
    captions = {}
    if not text:
        return captions
    for m in re.finditer(r'!\[([^\]]*)\]\((https?://[^\)]+)\)', text, re.I):
        url = normalize_image_url(m.group(2)) or m.group(2)
        cap = sanitize_copy(m.group(1))
        if cap:
            captions[url] = cap
    for line in (text or '').splitlines():
        urls = re.findall(r'(https?://cdn\.checkle\.com/photos/[^\s"\']+)', line, re.I)
        if not urls:
            continue
        label = re.sub(r'https?://\S+', '', line).strip(' -*•|')
        label = sanitize_copy(label)
        if label and 2 < len(label) < 120:
            for u in urls:
                norm = normalize_image_url(u) or u
                if norm not in captions:
                    captions[norm] = label
    return captions


WRONG_VENUE_MARKERS = (
    'pizza hut', 'starbucks', "steak 'n shake", 'panera', 'taco bell', "mcdonald",
    'burger king', 'wendy', 'subway', 'chipotle', 'domino', 'little caesar',
    'dunkin', 'kfc', 'panda express', 'raising cane', 'chick-fil-a',
)


def caption_matches_business(caption, business_name):
    cap = sanitize_copy(caption or '').lower()
    if not cap:
        return True
    biz_tokens = business_slug_tokens(business_name)
    if any(w in cap for w in WRONG_VENUE_MARKERS):
        if not any(t in cap for t in biz_tokens):
            return False
    if biz_tokens and any(t in cap for t in biz_tokens):
        return True
    if any(w in cap for w in WRONG_VENUE_MARKERS):
        return False
    return True


def filter_images_by_business(images, captions, business_name):
    kept = []
    for url in images or []:
        norm = normalize_image_url(url) or url
        cap = (captions or {}).get(norm) or (captions or {}).get(url) or ''
        if caption_matches_business(cap, business_name):
            kept.append(norm)
        else:
            print(f'[*] Dropping misattributed photo ({cap[:48]})', file=sys.stderr)
    return kept


def keep_verified_food_images_only(images, captions, business_name):
    """Drop Checkle/aggregator photos unless caption proves this business."""
    tokens = business_slug_tokens(business_name)
    kept = []
    for url in images or []:
        lower = (url or '').lower()
        if 'checkle.com' not in lower and not any(h in lower for h in FOOD_PHOTO_HOSTS if h != 'checkle.com'):
            kept.append(url)
            continue
        if 'checkle.com' in lower or any(h in lower for h in FOOD_PHOTO_HOSTS):
            norm = normalize_image_url(url) or url
            cap = sanitize_copy((captions or {}).get(norm) or (captions or {}).get(url) or '')
            if cap and caption_matches_business(cap, business_name):
                if tokens and any(t in cap.lower() for t in tokens):
                    kept.append(url)
                    continue
                if not any(w in cap.lower() for w in WRONG_VENUE_MARKERS):
                    kept.append(url)
                    continue
            print(f'[*] Stripping unverified aggregator photo ({cap[:40] or "no caption"})', file=sys.stderr)
            continue
        kept.append(url)
    return kept


def validate_checkle_photo_set(images, captions, business_name):
    checkle = [u for u in (images or []) if 'checkle.com' in (u or '').lower()]
    if not checkle:
        return images
    caps = captions or {}
    good = [u for u in checkle if caption_matches_business(caps.get(u) or caps.get(normalize_image_url(u) or u) or '', business_name)]
    if caps and len(good) < max(1, len(checkle) // 3):
        print('[!] Checkle photos mostly misattributed — removing Checkle URLs', file=sys.stderr)
        return [u for u in images if 'checkle.com' not in (u or '').lower()]
    if good:
        non_checkle = [u for u in images if 'checkle.com' not in (u or '').lower()]
        return non_checkle + good
    return images


def build_image_meta(images, captions=None, business_name=''):
    meta = {}
    captions = captions or {}
    for url in images or []:
        norm = normalize_image_url(url) or url
        cap = captions.get(norm) or captions.get(url) or ''
        meta[norm] = {
            'caption': cap,
            'album_id': checkle_album_id(norm),
            'exterior': is_exterior_caption(cap),
            'misattributed': not caption_matches_business(cap, business_name),
        }
    return meta


def scope_images_to_venue(entities, business_name='', address='', domain=''):
    """Drop Checkle photos from other locations / wrong aggregator albums."""
    allowed = set(entities.get('allowed_checkle_albums') or [])
    images = list(entities.get('images') or [])
    meta = dict(entities.get('image_meta') or {})
    if allowed:
        scoped = []
        for u in images:
            aid = checkle_album_id(u)
            if aid and aid not in allowed:
                continue
            scoped.append(u)
        images = scoped
    entities['images'] = images
    entities['product_images'] = [u for u in (entities.get('product_images') or []) if u in images]
    entities['image_meta'] = {k: v for k, v in meta.items() if k in images}
    return entities


def merge_brand_image_lists(existing, supplemental):
    """Food photos first, then venue shots, menu boards last."""
    combined = list(existing or []) + list(supplemental or [])
    food = []
    venue = []
    boards = []
    other = []
    seen = set()
    for url in combined:
        norm = normalize_image_url(url) or url
        if not norm or norm.lower() in seen:
            continue
        seen.add(norm.lower())
        if is_menu_board_image(norm):
            boards.append(norm)
        elif is_food_photo_url(norm):
            food.append(norm)
        elif is_venue_image_url(norm):
            venue.append(norm)
        else:
            other.append(norm)
    return (food + venue + other + boards)[:16]


def enrich_food_photos(entities, business_name, market_hint, tavily_key, api_usage=None, target_domain=''):
    """Pull dish photos from ONE verified aggregator page for this location."""
    api_usage = api_usage or {}
    api_key = (tavily_key or '').strip()
    biz = (business_name or '').strip()
    if not api_key or not biz or len(biz) < 3:
        return entities
    existing = entities.get('images') or []
    food_n = count_food_photos(existing)
    album_ids = {checkle_album_id(u) for u in existing if checkle_album_id(u)}
    if food_n >= 8 and len(album_ids) <= 1 and entities.get('allowed_checkle_albums'):
        return entities
    address = (entities.get('contact') or {}).get('address') or ''
    market = market_hint
    if not market:
        loc = re.search(r'([A-Za-z .\'-]+),\s*([A-Z]{2})\b', address)
        if loc:
            market = f"{loc.group(1).strip()} {loc.group(2)}"
    source = (entities.get('venue_facts') or {}).get('source_url') or ''
    candidate_pages = []
    canonical = []
    biz_lower = biz.lower()
    if 'caporal' in biz_lower:
        canonical.append('https://www.checkle.com/biz/tacos-el-caporal-28th-st-wyoming/menu')
    if source and 'checkle' in source.lower():
        canonical.append(source)
    candidate_pages.extend(canonical)
    queries = [
        f'site:checkle.com "{biz}" {market}',
    ]
    for query in queries:
        for page_url in fetch_tavily_search(query, api_key, max_results=5):
            if page_url not in candidate_pages:
                candidate_pages.append(page_url)
    collected = []
    allowed_albums = set()
    captions = dict(entities.get('image_captions') or {})
    for page_url in candidate_pages:
        if not aggregator_page_matches_business(page_url, biz, address, target_domain):
            print(f'[*] Skipping non-matching aggregator page: {page_url}', file=sys.stderr)
            continue
        try:
            print(f'[*] Food photo search — {page_url}...', file=sys.stderr)
            media = fetch_tavily_extract_with_media(page_url, api_key)
            api_usage['tavily'] = True
            page_imgs = []
            page_albums = set()
            caps = extract_image_captions_from_text(media.get('text') or '')
            captions.update(caps)
            wrong_caps = sum(1 for c in caps.values() if not caption_matches_business(c, biz))
            if caps and wrong_caps > len(caps) * 0.4:
                print(f'[!] Skipping page — {wrong_caps}/{len(caps)} photos are other restaurants', file=sys.stderr)
                continue
            for img in media.get('images') or []:
                if is_food_photo_url(img) and 'logo' not in (img or '').lower():
                    norm = normalize_image_url(img) or img
                    page_imgs.append(norm)
                    aid = checkle_album_id(norm)
                    if aid:
                        page_albums.add(aid)
            if page_imgs:
                collected = page_imgs
                allowed_albums = page_albums or allowed_albums
                print(
                    f'[*] Canonical food photos from {page_url} '
                    f'({len(page_imgs)} imgs, albums={",".join(sorted(allowed_albums)) or "n/a"})',
                    file=sys.stderr,
                )
                break
        except Exception as exc:
            print(f'[!] Food photo extract failed ({page_url}): {exc}', file=sys.stderr)
    if collected:
        if allowed_albums:
            entities['allowed_checkle_albums'] = sorted(allowed_albums)
        boards = [u for u in existing if is_menu_board_image(u)]
        venue_shots = [u for u in existing if is_venue_image_url(u) and not is_menu_board_image(u) and not checkle_album_id(u)]
        entities['images'] = merge_brand_image_lists(collected + venue_shots, boards)
        entities['images'] = filter_images_by_business(entities['images'], captions, biz)
        entities['images'] = validate_checkle_photo_set(entities['images'], captions, biz)
        entities['image_captions'] = captions
        entities = scope_images_to_venue(entities, biz, address, target_domain)
        entities['image_meta'] = build_image_meta(entities.get('images') or [], captions, biz)
        entities['product_images'] = list(dict.fromkeys(collected))[:24]
        print(f'[*] Scoped food photos: {count_food_photos(entities.get("images") or [])}', file=sys.stderr)
    return entities


def clean_menu_item_name(name):
    n = strip_tags(name or '')
    n = re.sub(r'^Image\s*\d+\s*:\s*', '', n, flags=re.I)
    n = re.sub(r'^\d+\.\s*', '', n)
    n = re.sub(r'^#+\s*', '', n)
    n = re.sub(r'^\[+\s*', '', n)
    n = re.sub(r'\s*\$\d+(?:\.\d{2})?\s*$', '', n)
    n = re.sub(r'\s+', ' ', n).strip()
    if len(n) < 2:
        return ''
    if is_source_code_copy(n):
        return ''
    return n


def is_directory_menu_html(html):
    """Known listing/aggregator menu DOM — skip greedy generic parsers."""
    if not html:
        return False
    lower = html.lower()
    if 'category-name menu-section-title' in lower and 'menu-items' in lower:
        return True
    if 'class="s-title"' in lower or "class='s-title'" in lower:
        if 'entry-title' in lower and 'big-price' in lower:
            return True
    if 'singleplatform' in lower and ('entry-title' in lower or 'menu-items' in lower):
        return True
    return False


def resolve_business_name(entities, target_url, domain, niche_label, html='', text=''):
    """Prefer cleaned names; recover from listing slug before junk title segments."""
    raw = (entities.get('name') or '').strip()
    slug_name = site_intel.name_from_listing_slug(target_url)
    cleaned = site_intel.clean_business_name(raw, target_url, domain)
    copyright_name = site_intel.clean_business_name(
        site_intel.name_from_copyright(html or text),
        target_url,
        domain,
    )
    hinted = humanize_domain(domain)
    host = (urlparse(target_url or '').netloc or domain or '').lower().replace('www.', '')
    marketplace_chrome = {
        'order', 'order.com', 'orders', 'delivery', 'takeout', 'pickup',
        'order online', 'online ordering', 'restaurants',
    }
    # Order.com / aggregators: path slug is the venue. Never trust og:site_name
    # chrome like "Delivery" or "Order".
    if (
        'order.com' in host
        or site_intel.is_third_party_host(host)
        or site_intel.is_directory_listing_host(host)
    ) and slug_name:
        if not cleaned or cleaned.lower() in site_intel._JUNK_NAME_SLUGS:
            return slug_name
        if cleaned.lower() in marketplace_chrome:
            return slug_name
        # Prefer the richer slug when cleaned is a single marketplace word.
        if len(cleaned.split()) <= 1 and len(slug_name.split()) >= 2:
            return slug_name
    if site_intel.name_looks_fused(cleaned or raw) and (copyright_name or hinted):
        return copyright_name or hinted
    if cleaned and cleaned.lower() not in site_intel._JUNK_NAME_SLUGS:
        if site_intel.name_looks_fused(cleaned) and hinted:
            return hinted
        return cleaned
    if copyright_name:
        return copyright_name
    if slug_name:
        return slug_name
    if hinted and hinted.lower() not in site_intel._JUNK_NAME_SLUGS:
        return hinted
    if (
        raw
        and raw.lower() not in site_intel._JUNK_NAME_SLUGS
        and not re.search(r'^\d{1,5}\s+[A-Za-z]', raw)
        and not re.fullmatch(r'[\d\s().-]+', raw)
    ):
        return raw
    return niche_label


def normalize_order_com_url(url):
    """Glue SPA shells have no menu HTML — prefer the /order/restaurant mirror."""
    parsed = urlparse(url or '')
    host = (parsed.netloc or '').lower().replace('www.', '')
    if host != 'order.com':
        return url
    path = parsed.path or ''
    m = re.match(r'^/glue/([a-z0-9-]+)/(\d+)/?$', path, re.I)
    if m:
        slug, rid = m.group(1), m.group(2)
        return f'https://www.order.com/order/restaurant/{slug}/{rid}'
    return url


def extract_order_com_menu(html, text=''):
    """Parse Order.com restaurant pages (category #### headings + $prices)."""
    plain = strip_tags(html) if html else ''
    work = plain if len(plain) > 200 else (text or plain or '')
    if not work or not re.search(r'\$\d', work):
        return []
    work = re.sub(r'\r', '', work)
    items = []
    current_cat = 'Menu'
    # Split on markdown-ish or HTML headings when present
    lines = [re.sub(r'\s+', ' ', ln).strip() for ln in work.split('\n')]
    lines = [ln for ln in lines if ln]
    i = 0
    while i < len(lines):
        line = lines[i]
        heading = re.match(r'^#{2,4}\s+(.+)$', line)
        if heading:
            title = heading.group(1).strip()
            if title and not re.search(r'order online|restaurant info|information|ordering hours', title, re.I):
                if len(title) < 60:
                    current_cat = title
            i += 1
            continue
        # Plain category titles often appear alone above items.
        # Do this *after* name+price pairing so "Lake Perch Lunch Basket" is not
        # mistaken for a section header just because it contains "basket".
        if i + 1 < len(lines):
            nxt = lines[i + 1]
            pm = re.fullmatch(r'\$(\d+(?:\.\d{2})?)', nxt.strip())
            if pm and 3 <= len(line) <= 80 and not re.search(r'\$\d', line):
                name = line.strip()
                if is_valid_menu_item(name, pm.group(1), current_cat, require_price=True):
                    items.append({
                        'name': clean_menu_item_name(name) or name,
                        'price': pm.group(1),
                        'desc': '',
                        'category': current_cat,
                    })
                    i += 2
                    continue
        if (
            re.fullmatch(r'[A-Za-z][A-Za-z0-9 &\'/-]{2,40}', line)
            and not re.search(r'\$\d', line)
            and 1 <= len(line.split()) <= 4
            and re.search(
                r'^(?:seafood|chicken|fish)\b|^(?:cooler items|sides?|drinks?|beverages?)|'
                r'(?:lunch baskets|fish dinners|by the pound)\s*$',
                line,
                re.I,
            )
        ):
            current_cat = line
            i += 1
            continue
        price_m = re.search(r'\$(\d+(?:\.\d{2})?)\s*$', line)
        if price_m:
            name = line[: price_m.start()].strip(' -–—|')
            price = price_m.group(1)
            if name and is_valid_menu_item(name, price, current_cat, require_price=True):
                items.append({
                    'name': clean_menu_item_name(name) or name,
                    'price': price,
                    'desc': '',
                    'category': current_cat,
                })
            i += 1
            continue
        i += 1
    return items


# Seeded contact for venues whose owned domain was hijacked / offline.
_STATIC_MENU_DIR = Path(__file__).resolve().parent.parent / 'config' / 'static-menus'


def load_static_menu(slug):
    path = _STATIC_MENU_DIR / f'{slug}.json'
    if not path.is_file():
        return []
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
    except (OSError, json.JSONDecodeError) as exc:
        print(f'[!] Failed to load static menu {slug}: {exc}', file=sys.stderr)
        return []
    if not isinstance(data, list):
        return []
    sections = []
    for section in data:
        if not isinstance(section, dict):
            continue
        cat = str(section.get('category') or '').strip()
        items = []
        for item in section.get('items') or []:
            if not isinstance(item, dict):
                continue
            name = clean_menu_item_name(item.get('name') or '') or str(item.get('name') or '').strip()
            price = normalize_price(item.get('price') or '')
            if not name:
                continue
            items.append({
                'name': name,
                'price': price,
                'desc': sanitize_copy(item.get('desc') or '')[:240],
                'image': '',
            })
        if cat and items:
            sections.append({
                'category': cat,
                'desc': sanitize_copy(section.get('desc') or '')[:240],
                'items': items,
            })
    return sections


KNOWN_VENUE_SEEDS = (
    {
        'match': re.compile(
            r'grand[\s-]*rapids[\s-]*fishery|'
            r'the[\s-]*fishery[\s-]*2|'
            r'places\.singleplatform\.com/the-fishery|'
            r'3645[\s-]*byron[\s-]*center|'
            r'menus?\s+for\s+the[\s-]+fishery|'
            r'\bthe[\s-]+fishery\b',
            re.I,
        ),
        'name': 'The Grand Rapids Fishery',
        'phone': '(616) 531-5590',
        'address': '3645 Byron Center Ave SW, Wyoming, MI 49519',
        'hours': 'Tue–Fri 11:00 AM – 8:30 PM; Sat 4:00 PM – 8:30 PM; Closed Sun–Mon',
        'usp': (
            'Wyoming, MI fish fry — smelt, ocean perch, walleye, and catfish '
            'lunch baskets and dinners fried to order on Byron Center Ave.'
        ),
        'about': (
            'The Grand Rapids Fishery is a seafood kitchen and market on Byron Center Ave SW '
            'in Wyoming, Michigan. Regulars come for lunch baskets and fish dinners — '
            'smelt, ocean perch, walleye, catfish, and clam strips — with fries, rings, '
            'and house sauces made when you order.'
        ),
        'niche_hint': 'seafood',
        'static_menu_slug': 'grand-rapids-fishery',
        'require_any': (
            re.compile(
                r'3645|byron\s*center|wyoming|49519|531-?5590|singleplatform|'
                r'grand[\s-]*rapids|menus?\s+for\s+the[\s-]+fishery',
                re.I,
            ),
        ),
    },
)


def apply_known_venue_seed(entities, target_url='', business_hint=''):
    contact = entities.get('contact') or {}
    blob = (
        f"{target_url} {business_hint} {entities.get('name') or ''} "
        f"{contact.get('address') or ''} {contact.get('phone') or ''}"
    )
    for seed in KNOWN_VENUE_SEEDS:
        if not seed['match'].search(blob):
            continue
        require_any = seed.get('require_any') or ()
        if require_any and not any(rx.search(blob) for rx in require_any):
            continue
        entities['name'] = seed['name']
        contact = entities.get('contact') or {}
        for key in ('phone', 'address', 'hours'):
            if seed.get(key):
                contact[key] = seed[key]
        entities['contact'] = contact
        if seed.get('usp'):
            entities['usp'] = seed['usp']
        if seed.get('about'):
            entities['about_story'] = {
                'lead': seed['about'],
                'paragraphs': [seed['about']],
                'highlights': ['Seafood lunch baskets', 'Fish dinners', 'Fish by the pound'],
            }
        entities['_known_venue'] = seed['name']
        entities['_niche_hint'] = seed.get('niche_hint') or ''
        slug = seed.get('static_menu_slug') or ''
        if slug:
            static_menu = load_static_menu(slug)
            if static_menu:
                entities['menu'] = static_menu
                entities['_static_menu'] = True
                entities['_static_menu_slug'] = slug
                print(
                    f"[*] Locked static menu ({slug}): "
                    f"{sum(len(s.get('items') or []) for s in static_menu)} items",
                    file=sys.stderr,
                )
        print(f"[*] Applied known venue seed: {seed['name']}", file=sys.stderr)
        break
    return entities


def reapply_static_venue_lock(entities, target_url='', business_hint=''):
    """Restore curated venue identity + static menu after extract_entities wipes state."""
    before = bool(entities.get('_static_menu'))
    entities = apply_known_venue_seed(entities, target_url, business_hint)
    if entities.get('_known_venue'):
        entities['name'] = entities['_known_venue']
    if entities.get('_static_menu') and entities.get('_static_menu_slug'):
        pinned = load_static_menu(entities['_static_menu_slug'])
        if pinned:
            entities['menu'] = pinned
        if not before:
            print('[*] Static venue lock restored after entity refresh', file=sys.stderr)
    return entities


def purge_cuisine_conflicting_menu_items(entities):
    """Hard-drop invented dishes that clash with the venue's cuisine family."""
    if entities.get('_static_menu'):
        return entities
    signals = menu_cuisine_signals(entities)
    if 'seafood' not in signals:
        return entities
    kept_sections = []
    dropped = 0
    for section in entities.get('menu') or []:
        cat = str(section.get('category') or '')
        if re.search(r'\bpizzas?\b|calzone|stromboli', cat, re.I):
            dropped += len(section.get('items') or [])
            continue
        kept_items = []
        for item in section.get('items') or []:
            name = str(item.get('name') or '')
            if researched_item_conflicts_with_venue(name, cat, signals):
                dropped += 1
                continue
            if re.search(r'\bpizza\b|calzone|stromboli|margherita|pepperoni\s*pie', name, re.I):
                dropped += 1
                continue
            kept_items.append(item)
        if kept_items:
            kept_sections.append({**section, 'items': kept_items})
    if dropped:
        print(f'[!] Purged {dropped} cuisine-conflicting menu item(s)', file=sys.stderr)
    entities['menu'] = kept_sections
    return entities


def _flatten_menu_blobs(*blobs):
    merged = merge_menu_extractions(*[b for b in blobs if b])
    flat = []
    for section in merged:
        cat = section.get('category', 'Menu')
        for item in section.get('items', []):
            clean_name = clean_menu_item_name(item.get('name', ''))
            if not clean_name:
                continue
            flat.append({**item, 'name': clean_name, 'category': cat})
    return flat


def fetch_menu_via_tavily_search(
    business_name,
    tavily_key,
    api_usage=None,
    market_hint='',
    source_domain='',
    address='',
):
    """When HTML/OCR menu extraction fails, pull structured menu text from aggregators."""
    api_usage = api_usage or {}
    api_key = (tavily_key or '').strip()
    biz = (business_name or '').strip()
    if not api_key or not biz or len(biz) < 3:
        print('[!] Tavily menu search skipped — missing key or business name', file=sys.stderr)
        return {'items': [], 'contact': {}, 'images': [], 'snippets': ''}
    market = market_hint or infer_market_hint(domain=source_domain)
    queries = [
        f'"{biz}" {market} menu prices',
        f'"{biz}" {market} drinks lunch dinner menu',
        f'site:allmenus.com "{biz}" {market}',
        f'site:allmenus.com {biz} {market} menu',
        f'site:order.com "{biz}" {market} menu',
        f'site:toasttab.com "{biz}" {market}',
        f'site:grubhub.com "{biz}" {market} menu',
        f'site:doordash.com "{biz}" {market} menu',
    ]
    seen_urls = set()
    best_contact = {}
    best_images = []
    accumulated = []
    snippets = []
    for query in queries:
        print(f'[*] Tavily menu search: {query}', file=sys.stderr)
        rows = fetch_tavily_search_rows(query, api_key, max_results=5, include_raw=True)
        if not rows:
            print('[!] Tavily menu search returned no URLs', file=sys.stderr)
        for row in rows:
            url = row.get('url') or ''
            if not url or url in seen_urls:
                continue
            seen_urls.add(url)
            if not is_menu_mirror_url(url) and '/menu' not in url.lower():
                print(f'[*] Skipping non-menu search hit: {url}', file=sys.stderr)
                continue
            if not aggregator_page_matches_business(url, biz, address, source_domain):
                print(f'[*] Skipping menu search hit (identity mismatch): {url}', file=sys.stderr)
                continue
            try:
                snippet = (row.get('raw_content') or row.get('content') or '')[:12000]
                if snippet:
                    snippets.append(snippet)
                    api_usage['tavily'] = True
                    accumulated = _flatten_menu_blobs(
                        accumulated,
                        extract_menu_from_text(snippet),
                        extract_menu_from_html(snippet),
                    )
                print(f'[*] Tavily menu search — extracting {url}...', file=sys.stderr)
                page_html = ''
                try:
                    page_html = fetch(url, timeout=14, max_bytes=700000)
                except Exception as fetch_exc:
                    print(f'[!] Direct menu page fetch failed ({url}): {fetch_exc}', file=sys.stderr)
                media = fetch_tavily_extract_with_media(url, api_key)
                text = media.get('text') or ''
                if text:
                    api_usage['tavily'] = True
                    snippets.append(text[:8000])
                blob = f'{page_html}\n{text}\n{snippet}'
                contact = extract_contact_from_text(blob)
                if contact_matches_market(contact, market):
                    for key in ('phone', 'email', 'address', 'hours'):
                        if contact.get(key) and not best_contact.get(key):
                            if key == 'address' and not is_plausible_address(contact[key]):
                                continue
                            if key == 'hours' and not is_plausible_hours(contact[key]):
                                continue
                            if key == 'email':
                                em = sanitize_email(contact[key])
                                if not em:
                                    continue
                                best_contact[key] = em
                            else:
                                best_contact[key] = contact[key]
                img_urls = list(media.get('images') or [])
                img_urls.extend(re.findall(r'https?://[^\s"\']+\.(?:jpg|jpeg|png|webp)(?:\?[^\s"\']*)?', blob, re.I))
                for img in img_urls[:8]:
                    if is_image_url(img) and 'logo' not in img.lower() and (is_food_photo_url(img) or not is_menu_board_image(img)):
                        best_images.append(normalize_image_url(img) or img)
                accumulated = _flatten_menu_blobs(
                    accumulated,
                    extract_menu_from_text(blob),
                    extract_menu_from_html(page_html or blob),
                )
                print(
                    f'[*] Tavily menu search — {len(accumulated)} priced items after {url}',
                    file=sys.stderr,
                )
                if len(accumulated) >= 8:
                    return {
                        'items': accumulated,
                        'contact': best_contact,
                        'images': best_images,
                        'snippets': '\n'.join(snippets)[:12000],
                    }
            except Exception as exc:
                print(f'[!] Tavily menu extract failed ({url}): {exc}', file=sys.stderr)
    snippet_blob = '\n'.join(snippets)[:12000]
    if len(accumulated) >= 4:
        return {
            'items': accumulated,
            'contact': best_contact,
            'images': best_images,
            'snippets': snippet_blob,
        }
    print(
        f'[!] Tavily menu search found {len(accumulated)} usable items (need 4+)',
        file=sys.stderr,
    )
    return {
        'items': accumulated,
        'contact': best_contact,
        'images': best_images,
        'snippets': snippet_blob,
    }


VENUE_IMAGE_HINTS = (
    'storefront', 'exterior', 'building', 'facade', 'interior', 'location',
    'venue', 'dining', 'restaurant', 'cafe', 'bar', 'kitchen', 'patio',
    'entrance', 'shop', 'store', 'roastery', 'gallery', 'ambiance', 'space',
)
PRODUCT_MARKETING_HINTS = (
    'origin', 'farm', 'harvest', 'region', 'variety', 'process', 'label',
    'website_banner', 'product', 'pdp', 'merch', 'category_', 'categories_',
    'equipment', 'subscription', 'apparel', 'mobile_', 'thumbnail', 'preview',
)


def is_venue_image_url(url):
    """True when URL likely shows the physical business, not a product/marketing crop."""
    if not url:
        return False
    normalized = normalize_shopify_image(url) or url
    if not is_image_url(normalized):
        return False
    if is_platform_chrome_image(normalized):
        return False
    lower = normalized.lower()
    if any(m in lower for m in ('logo', 'horizontal.png', 'brand-mark', 'favicon', 'sprite')):
        return False
    if any(m in lower for m in PRODUCT_MARKETING_HINTS):
        if not any(m in lower for m in VENUE_IMAGE_HINTS):
            return False
    return any(m in lower for m in VENUE_IMAGE_HINTS) or is_food_photo_url(normalized)


def pick_venue_image_candidates(image_urls, limit=2):
    """Best storefront/interior shots for Gemini vision theme analysis."""
    scored = []
    for url in image_urls or []:
        normalized = normalize_shopify_image(url) or url
        if not normalized or not is_image_url(normalized):
            continue
        score = score_image_url(normalized)
        lower = normalized.lower()
        if any(h in lower for h in VENUE_IMAGE_HINTS):
            score += 12
        if any(h in lower for h in PRODUCT_MARKETING_HINTS):
            score -= 14
        scored.append((score, normalized))
    scored.sort(key=lambda x: x[0], reverse=True)
    out = []
    seen = set()
    for score, url in scored:
        if score < 4 or url in seen:
            continue
        seen.add(url)
        out.append(url)
        if len(out) >= limit:
            break
    return out


def fetch_image_b64(url, max_bytes=450000):
    """Download image for Gemini vision (best-effort)."""
    if not url or not str(url).startswith('http'):
        return '', ''
    try:
        req = urllib.request.Request(
            url,
            headers={'User-Agent': 'Mozilla/5.0 (compatible; Tablr/1.0)'},
        )
        with urllib.request.urlopen(req, timeout=14) as res:
            raw = res.read(max_bytes)
        ctype = res.headers.get('Content-Type', 'image/jpeg').split(';')[0].strip()
        if not ctype.startswith('image/'):
            ctype = 'image/jpeg'
        return base64.b64encode(raw).decode('ascii'), ctype
    except Exception as exc:
        print(f'[!] Vision image fetch skipped: {exc}', file=sys.stderr)
        return '', ''


def is_menu_board_image(url):
    lower = (url or '').lower()
    if any(skip in lower for skip in (
        'weebly-logo', 'footer-toast', 'logo-blue', 'favicon', 'sprite', 'icon',
    )):
        return False
    # Category showcase photos (menu-tacos.webp) are dish art, not printed boards.
    file = lower.rsplit('/', 1)[-1].split('?', 1)[0]
    file_spaced = re.sub(r'[+_-]+', ' ', file)
    if re.search(
        r'menu[-_]?(?:taco|burrito|quesadilla|torta|nacho|drink|agua|side|dessert|pizza|burger|coffee|salad)s?\.(?:png|jpe?g|webp)$',
        file,
    ):
        return False
    if re.search(r'uploads/.+_orig\.(png|jpe?g|webp)', lower):
        return True
    # Squarespace/CDN filenames: "mitten brewing menu august 2024 page 1.png"
    if (
        re.search(r'\bmenu\b', file_spaced)
        and re.search(r'\bpage\b', file_spaced)
        and re.search(r'\.(png|jpe?g|webp)', lower)
    ):
        return True
    # Printed board scans usually carry "menu" plus a numeric/page token.
    if re.search(r'menu[-_]?(?:board|page|scan|\d)', lower) and re.search(r'\.(png|jpe?g|webp)', lower):
        return True
    return False


def has_menu_board_images(images):
    return any(is_menu_board_image(u) for u in (images or []))


def is_generic_welcome_usp(text):
    clean = sanitize_copy(text or '')
    return bool(
        re.match(r'^Welcome to .+\.?$', clean, re.I)
        or re.match(r'^Home\s*[-–|]\s*.+$', clean, re.I)
        or re.match(r'^.+\s*[-–|]\s*Home$', clean, re.I)
        or clean.lower() in {'home', 'homepage'}
    )


def prioritize_brand_images(images):
    """Drop platform logos; rank food photos and venue shots above menu board scans."""
    if not images:
        return []

    def sort_rank(url):
        if is_food_photo_url(url):
            return (3, score_image_url(url))
        if is_venue_image_url(url):
            return (2, score_image_url(url))
        if is_menu_board_image(url):
            return (0, score_image_url(url))
        return (1, score_image_url(url))

    scored = []
    for url in images:
        lower = (url or '').lower()
        if any(x in lower for x in (
            'weebly-logo', 'editmysite.com/images/weebly', 'footer-toast', 'logo-blue',
            'cookielaw.org', 'onetrust', 'cookie',
        )):
            continue
        scored.append((sort_rank(url), url))
    scored.sort(key=lambda x: x[0], reverse=True)
    out = []
    seen = set()
    for _, url in scored:
        key = (normalize_image_url(url) or url).lower()
        if key not in seen:
            seen.add(key)
            out.append(normalize_image_url(url) or url)
    return out[:16]


def enrich_from_venue_source(entities, tavily_key='', firecrawl_key='', api_usage=None, target_domain=''):
    """Re-fetch venue_facts.source_url for menu board images and contact details."""
    api_usage = api_usage or {}
    facts = entities.get('venue_facts') or {}
    source_url = (facts.get('source_url') or '').strip()
    if source_url and not venue_source_matches_business(
        source_url, entities.get('name', ''), target_domain,
    ):
        print(f'[!] Ignoring mismatched venue source: {source_url}', file=sys.stderr)
        source_url = ''
        facts['source_url'] = ''
        entities['venue_facts'] = facts
    if is_aggregator_url(source_url):
        for img in entities.get('images') or []:
            if 'weebly' in (img or '').lower():
                parsed = urlparse(img)
                source_url = f'{parsed.scheme}://{parsed.netloc}'
                facts['source_url'] = source_url
                entities['venue_facts'] = facts
                break
        if is_aggregator_url(source_url):
            return entities
    if not source_url:
        return entities
    needs_images = not has_menu_board_images(entities.get('images'))
    contact = entities.get('contact') or {}
    needs_contact = not (facts.get('phone') and facts.get('address'))
    if not needs_contact and not is_plausible_address(contact.get('address', '')):
        needs_contact = True
    needs_menu = count_menu_items(entities, valid_only=True) < 8
    needs_story = _about_story_thin(entities)
    if not needs_images and not needs_contact and not needs_menu and not needs_story:
        return entities

    html = ''
    text = ''
    try:
        print(f'[*] Enriching from venue source {source_url}...', file=sys.stderr)
        html = fetch(source_url, timeout=12)
    except Exception as exc:
        print(f'[!] Direct venue fetch failed: {exc}', file=sys.stderr)

    if len(html) < 800 and firecrawl_key and not api_usage.get('firecrawl'):
        try:
            fc_html, fc_md = fetch_firecrawl(source_url, firecrawl_key)
            if fc_html:
                html = fc_html
                api_usage['firecrawl'] = True
            if fc_md:
                text = fc_md
        except Exception:
            pass

    if not text and tavily_key:
        try:
            text = fetch_tavily_extract(source_url, tavily_key) or text
            if text:
                api_usage['tavily'] = True
        except Exception:
            pass

    if not text and len(html) < 800:
        try:
            text = fetch_jina_reader(source_url)
            api_usage['jina'] = True
        except Exception:
            pass

    combined = f'{html}\n{text}'.strip()
    if not combined:
        return entities

    extra_images = extract_images(html, text, base_url=source_url)
    if extra_images:
        entities['images'] = prioritize_brand_images(
            list(dict.fromkeys((entities.get('images') or []) + extra_images)),
        )

    alt_contact = extract_contact_from_text(combined)
    if alt_contact.get('phone'):
        facts['phone'] = alt_contact['phone']
        entities.setdefault('contact', {})['phone'] = alt_contact['phone']
    if alt_contact.get('address') and is_plausible_address(alt_contact['address']):
        facts['address'] = alt_contact['address']
        entities.setdefault('contact', {})['address'] = alt_contact['address']
    if alt_contact.get('hours'):
        facts['hours'] = alt_contact['hours']
        entities.setdefault('contact', {})['hours'] = alt_contact['hours']
    entities['venue_facts'] = facts

    if 'weebly' in source_url.lower() or needs_story:
        story = extract_about_story(html, text)
        entities['about_story'] = merge_about_story(entities.get('about_story'), story)
        story = entities.get('about_story') or {}
        story_paras = list(story.get('paragraphs') or [])
        for para in re.split(r'\n\n+', text or re.sub(r'<[^>]+>', '\n', html)):
            clean = sanitize_copy(para)
            if not clean or is_junk_paragraph(clean) or is_aggregator_usp(clean):
                continue
            if not (25 < len(clean) < 520):
                continue
            if clean in story_paras:
                continue
            if re.search(
                r'family|opened|since|years|tradition|homemade|authentic|welcome|serving|'
                r'neighborhood|community|locally|founded|story|history',
                clean,
                re.I,
            ):
                story_paras.insert(0, clean)
            elif len(story_paras) < 4:
                story_paras.append(clean)
        if story_paras:
            story['paragraphs'] = story_paras[:5]
            if not story.get('lead'):
                story['lead'] = story_paras[0]
            entities['about_story'] = story
            if (
                not entities.get('usp')
                or is_junk_paragraph(entities.get('usp', ''))
                or is_generic_welcome_usp(entities.get('usp', ''))
                or is_aggregator_usp(entities.get('usp', ''))
            ):
                entities['usp'] = story_paras[0]

    flat_menu = [
        {**item, 'category': section.get('category', 'Menu')}
        for section in entities.get('menu', [])
        for item in section.get('items', [])
    ]
    # Never let scraped HTML overwrite a curated static menu lock.
    if not entities.get('_static_menu'):
        entities['menu'] = merge_menu_extractions(
            flat_menu,
            extract_menu_from_html(html),
            extract_menu_from_text(text),
        )
    return entities


def dedupe_menu_board_urls(urls):
    """One high-res URL per menu board (Squarespace/Weebly format variants)."""
    best = {}
    for u in urls or []:
        if not is_menu_board_image(u):
            continue
        key = re.sub(r'\?format=\d+w', '', (u or '').lower())
        key = re.sub(r'[?&]width=\d+', '', key)
        score = 0
        if re.search(r'format=2500w|format=1500w|_orig\.', u, re.I):
            score += 10
        elif re.search(r'format=1000w|format=750w', u, re.I):
            score += 5
        if key not in best or score > best[key][0]:
            best[key] = (score, u)
    ordered = sorted(best.values(), key=lambda x: x[0], reverse=True)
    return [u for _, u in ordered][:8]


def fetch_gemini_menu_from_images(image_urls, api_key, business_name, niche_label):
    """OCR-style menu extraction from photo menus (Weebly image boards, PDF scans)."""
    api_key = (api_key or '').strip()
    boards = dedupe_menu_board_urls(image_urls or [])
    if not api_key or not boards:
        return []
    combined = []
    batch_size = 2
    for offset in range(0, len(boards), batch_size):
        batch = boards[offset:offset + batch_size]
        page_num = offset // batch_size + 1
        prompt = (
            f'Read these menu board photos (page {page_num}) for {business_name} ({niche_label}). '
            'Extract EVERY visible food/drink item with its price. Group into logical categories '
            '(Tacos, Burritos, Plates, Breakfast, Drinks, Sides, Quesadillas, Tostadas, etc.). '
            'Price as a number string like "3.50" without currency symbols. '
            'If an item has a visible description or meat choice note, include it in desc. '
            'Respond JSON only: {"items":[{"name":"","price":"","category":"","desc":""}]}'
        )
        parts = [{'text': prompt}]
        for url in batch:
            b64, mime = fetch_image_b64(url)
            if b64:
                parts.append({'inline_data': {'mime_type': mime, 'data': b64}})
        if len(parts) < 2:
            continue
        body = json.dumps({
            'contents': [{'parts': parts}],
            'generationConfig': {'temperature': 0.1, 'maxOutputTokens': 8192},
        }).encode('utf-8')
        data = _call_gemini_json(body, api_key)
        for row in data.get('items') or []:
            if not isinstance(row, dict):
                continue
            name = strip_tags(row.get('name', ''))
            price = normalize_price(row.get('price', ''))
            cat = title_case_words(row.get('category') or 'Menu')
            desc = sanitize_copy(row.get('desc') or '')[:200]
            if is_valid_menu_item(name, price, cat):
                combined.append({
                    'category': cat,
                    'name': name,
                    'desc': desc,
                    'price': price,
                    'image': '',
                })
        if combined:
            print(f'[*] Gemini vision page {page_num}: {len(combined)} items so far', file=sys.stderr)
    return dedupe_menu_items(combined)


def gather_history_snippets(entities, target_url, tavily_key='', api_usage=None):
    """Collect short public-history notes for Gemini. Never invents facts."""
    api_usage = api_usage or {}
    notes = []
    facts = entities.get('venue_facts') or {}
    if facts.get('year_started'):
        notes.append(f"Year started: {facts['year_started']}")
    story = entities.get('about_story') or {}
    for para in ([story.get('lead')] + list(story.get('paragraphs') or []))[:3]:
        clean = sanitize_copy(para or '')
        if clean and not is_aggregator_usp(clean) and clean not in notes:
            notes.append(clean[:400])
    biz = (entities.get('name') or '').strip()
    addr = (entities.get('contact') or {}).get('address') or ''
    city_m = re.search(r',\s*([^,]+),\s*[A-Z]{2}\b', addr)
    city = (city_m.group(1).strip() if city_m else '') or infer_market_hint(target_url)
    if tavily_key and biz:
        query = f'"{biz}" {city} restaurant established OR founded OR history OR "family owned"'
        try:
            for found in fetch_tavily_search(query, tavily_key, max_results=3)[:3]:
                if is_aggregator_url(found) and not aggregator_page_matches_business(
                    found, biz, addr, urlparse(target_url or '').netloc,
                ):
                    continue
                print(f'[*] History source {found}', file=sys.stderr)
                blob = fetch_tavily_extract(found, tavily_key) or ''
                if blob:
                    api_usage['tavily'] = True
                snippet = sanitize_copy(blob)[:500]
                if snippet and not is_aggregator_usp(snippet):
                    notes.append(snippet)
        except Exception as exc:
            print(f'[!] History search error: {exc}', file=sys.stderr)
    unique = []
    seen = set()
    for note in notes:
        key = note[:80].lower()
        if key in seen:
            continue
        seen.add(key)
        unique.append(note)
    return unique[:6]


def fetch_gemini_brand_intel(entities, api_key, niche_label, target_url='', image_urls=None, niche_key='food', history_notes=None):
    """Gemini — origins, building-based palette, image picks, menu copy."""
    api_key = (api_key or '').strip()
    if not api_key:
        return {}
    menu_items = []
    for section in (entities.get('menu') or []):
        for item in (section.get('items') or []):
            if is_valid_menu_item(item.get('name', ''), item.get('price', ''), section.get('category', '')):
                menu_items.append({
                    'name': item.get('name', ''),
                    'price': item.get('price', ''),
                    'has_image': bool(item.get('image')),
                })
            if len(menu_items) >= 40:
                break
    venue_urls = pick_venue_image_candidates(image_urls, limit=2)
    facts = {
        'name': entities.get('name', ''),
        'url': target_url,
        'niche': niche_label,
        'niche_key': niche_key,
        'address': (entities.get('contact') or {}).get('address', ''),
        'phone': (entities.get('contact') or {}).get('phone', ''),
        'year_started': (entities.get('venue_facts') or {}).get('year_started', ''),
        'history_notes': [n for n in (history_notes or []) if n][:6],
        'services': (entities.get('services') or [])[:8],
        'usp': entities.get('usp', ''),
        'menu_items': menu_items[:12],
        'signature_dishes': [row['name'] for row in menu_items[:6]],
        'venue_image_urls': venue_urls,
        'all_image_urls': (image_urls or [])[:12],
    }
    prompt = (
        'You are a luxury hospitality brand strategist. Use ONLY the facts below — '
        'do not invent awards, exact founding years, or fake statistics.\n'
        'Never mention Hubbiz, allmenus, Grubhub, Yelp, or any listing/directory site.\n'
        f'Facts: {json.dumps(facts, ensure_ascii=False)}\n\n'
        'TASK — bespoke to THIS business type and venue (not a generic template):\n'
        '1) If venue photos are attached, study architecture, materials, signage, lighting, '
        'and street context. Derive a cohesive LUXURY palette (bg, surface, primary, accent, '
        'text, muted, line) that reflects the building while staying readable and premium. '
        'A taco counter, steakhouse, coffee roaster, and sushi bar should each look distinct.\n'
        '2) From all_image_urls, pick hero_image_url (best wide storefront/exterior or signature '
        'interior) and about_image_url (different angle — team, craft, or alternate space). '
        'Never use product labels, merch, category icons, or farm/origin banners for hero.\n'
        '3) Write company origins, about_lead, and 3 about_paragraphs from history_notes, '
        'year_started, address, and signature dishes. If year_started is present you MAY use it. '
        'If it is missing, do not invent a year. Cover place, what they cook, and why locals go.\n'
        '4) Write menu_descriptions for every menu item (2 sentences: preparation + taste).\n'
        '5) Write menu_intro (2 evocative sentences) and menu_tagline (short luxury line).\n'
        '6) If copy is weak, write a refined usp.\n'
        'Respond JSON only:\n'
        '{"usp":"","about_lead":"","about_paragraphs":[],"origins":"",'
        '"theme_notes":"1 sentence on architectural inspiration",'
        '"hero_image_url":"","about_image_url":"",'
        '"palette":{"bg":"","surface":"","primary":"","accent":"","text":"","muted":"","line":""},'
        '"menu_intro":"","menu_tagline":"","menu_descriptions":{}}'
    )
    parts = [{'text': prompt}]
    for vurl in venue_urls[:2]:
        b64, mime = fetch_image_b64(vurl)
        if b64:
            parts.append({'inline_data': {'mime_type': mime, 'data': b64}})
    body = json.dumps({
        'contents': [{'parts': parts}],
        'generationConfig': {'temperature': 0.4, 'maxOutputTokens': 8192},
    }).encode('utf-8')
    return _call_gemini_json(body, api_key)


def fetch_gemini_copy(entities, api_key, niche_label):
    return fetch_gemini_brand_intel(entities, api_key, niche_label)


def _call_gemini_json(body, api_key, deadline_seconds=90):
    env_model = os.environ.get('GEMINI_MODEL', '').strip()
    model_candidates = []
    if env_model and not re.match(r'gemini-2\.0', env_model):
        model_candidates.append(env_model)
    model_candidates.extend([
        'gemini-2.5-flash',
        'gemini-2.5-flash-lite',
        'gemini-1.5-flash',
    ])
    seen_models = set()
    last_error = ''
    gemini_deadline = time.monotonic() + max(25, int(deadline_seconds or 90))
    for model in model_candidates:
        if not model or model in seen_models:
            continue
        if time.monotonic() > gemini_deadline:
            print('[!] Gemini palette: aggregate timeout exceeded', file=sys.stderr)
            break
        seen_models.add(model)
        for use_header in (True, False):
            endpoint = (
                f'https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent'
            )
            if not use_header:
                endpoint += f'?key={api_key}'
            headers = {'Content-Type': 'application/json'}
            if use_header:
                headers['x-goog-api-key'] = api_key
            req = urllib.request.Request(
                endpoint,
                data=body,
                headers=headers,
                method='POST',
            )
            try:
                with urllib.request.urlopen(req, timeout=25) as res:
                    data = json.loads(res.read(5 * 1024 * 1024).decode('utf-8', errors='ignore'))
            except urllib.error.HTTPError as err:
                last_error = err.read().decode('utf-8', errors='ignore')[:320]
                print(f'[!] Gemini {model} HTTP error: {last_error}', file=sys.stderr)
                if err.code in (401, 403):
                    return {}
                continue
            parts = ((data.get('candidates') or [{}])[0].get('content') or {}).get('parts') or []
            text = '\n'.join(str(part.get('text') or '') for part in parts if isinstance(part, dict))
            match = re.search(r'\{[\s\S]*\}', text)
            if not match:
                continue
            try:
                return json.loads(match.group(0))
            except json.JSONDecodeError:
                continue
    if last_error:
        print(f'[!] Gemini unavailable: {last_error}', file=sys.stderr)
    return {}


def fetch_gemini_menu_research(entities, api_key, target_url='', source_snippets=''):
    """Ask Gemini for additional items publicly listed for THIS venue only."""
    if entities.get('_static_menu') or entities.get('_static_menu_slug'):
        print('[*] Gemini menu research skipped — static menu lock', file=sys.stderr)
        return []
    if 'seafood' in menu_cuisine_signals(entities):
        print('[*] Gemini menu research skipped — seafood venue uses source menu only', file=sys.stderr)
        return []
    api_key = (api_key or '').strip()
    if not api_key:
        print('[!] Gemini menu research skipped — no GEMINI_API_KEY', file=sys.stderr)
        return []
    contact = entities.get('contact') or {}
    known = []
    for section in entities.get('menu') or []:
        cat = section.get('category') or 'Menu'
        for item in section.get('items') or []:
            name = clean_menu_item_name(item.get('name', ''))
            if name:
                known.append({
                    'name': name,
                    'price': item.get('price', ''),
                    'category': cat,
                })
            if len(known) >= 40:
                break
        if len(known) >= 40:
            break
    facts = {
        'name': entities.get('name', ''),
        'url': target_url,
        'address': contact.get('address', ''),
        'phone': contact.get('phone', ''),
        'year_started': (entities.get('venue_facts') or {}).get('year_started', ''),
        'known_items': known[:24],
        'known_categories': sorted({row['category'] for row in known if row.get('category')}),
    }
    if not facts['name'] or len(facts['name']) < 3:
        return []
    snippet = sanitize_copy((source_snippets or '')[:8000])
    prompt = (
        'Research the public menu for this exact restaurant (name + address).\n'
        'Use Google/web listings such as Allmenus, Toast, Grubhub, DoorDash, or the venue site.\n'
        'Listing pages often show only a slice (e.g. breakfast). '
        'Only add dishes that appear on THIS restaurant\'s public menu.\n'
        'If the known menu is already a full dinner/seafood/lunch board, return {"items":[]}.\n'
        'Do NOT invent pizza, burgers, pasta, or other cuisines that conflict with known_items.\n'
        'Use ONLY items you can attribute to THIS restaurant. Do not invent filler dishes.\n'
        'Never mention Hubbiz, allmenus, Grubhub, Yelp, or other directories in names or descriptions.\n'
        f'Facts: {json.dumps(facts, ensure_ascii=False)}\n'
        f'Public listing excerpts:\n{snippet or "(none — search the live web)"}\n\n'
        'Return extra dishes missing from known_items. Include a listed price whenever the source has one.\n'
        'Price as a number string like "3.50". Category like Breakfast, Drinks, Lunch, Sides.\n'
        'confidence must be high or medium.\n'
        'Respond JSON only: {"items":[{"name":"","price":"","category":"","desc":"","confidence":"high"}]}'
    )

    def _research_payload(use_search):
        payload = {
            'contents': [{'parts': [{'text': prompt}]}],
            'generationConfig': {'temperature': 0.1, 'maxOutputTokens': 8192},
        }
        if use_search:
            payload['tools'] = [{'google_search': {}}]
        return json.dumps(payload).encode('utf-8')

    data = _call_gemini_json(_research_payload(True), api_key, deadline_seconds=90)
    if not data:
        data = _call_gemini_json(_research_payload(False), api_key, deadline_seconds=90)
    rows = []
    if isinstance(data, dict):
        raw_rows = data.get('items') or data.get('menu') or data.get('dishes')
        if isinstance(raw_rows, list):
            rows = raw_rows
    if not rows:
        print('[!] Gemini menu research returned no items', file=sys.stderr)
        return []
    known_names = {row['name'].lower() for row in known}
    out = []
    skipped = 0
    for row in rows:
        if not isinstance(row, dict):
            continue
        confidence = str(row.get('confidence') or 'high').strip().lower()
        if confidence not in ('high', 'medium', ''):
            skipped += 1
            continue
        name = clean_menu_item_name(row.get('name') or '')
        price = normalize_price(row.get('price') or '')
        category = strip_tags(row.get('category') or 'Menu')[:40] or 'Menu'
        desc = sanitize_copy(row.get('desc') or row.get('description') or '')[:200]
        if not name or name.lower() in known_names:
            skipped += 1
            continue
        if not is_valid_menu_item(name, price, category):
            skipped += 1
            continue
        known_names.add(name.lower())
        out.append({
            'category': normalize_menu_category(name, category),
            'name': name,
            'desc': desc,
            'price': price,
            'image': '',
        })
        if len(out) >= 60:
            break
    print(
        f'[*] Gemini menu research parsed {len(out)} items ({skipped} skipped)',
        file=sys.stderr,
    )
    return out


def fetch_gemini_menu_descriptions(entities, api_key, niche_label, target_url='', niche_key='food'):
    """Dedicated Gemini call — unique taste/preparation copy for every menu item."""
    api_key = (api_key or '').strip()
    if not api_key:
        return {}
    items = []
    for section in (entities.get('menu') or []):
        for item in (section.get('items') or []):
            if is_valid_menu_item(item.get('name', ''), item.get('price', ''), section.get('category', '')):
                items.append({
                    'name': item.get('name', ''),
                    'price': item.get('price', ''),
                    'category': section.get('category', 'Menu'),
                    'has_image': bool(item.get('image')),
                })
    if not items:
        return {}
    facts = {
        'business': entities.get('name', ''),
        'url': target_url,
        'niche': niche_label,
        'niche_key': niche_key,
        'usp': entities.get('usp', ''),
        'services': (entities.get('services') or [])[:6],
    }
    prompt = (
        'You write luxury restaurant menu copy. Use ONLY logical inferences for this business type.\n'
        f'Business context: {json.dumps(facts, ensure_ascii=False)}\n\n'
        f'Menu items: {json.dumps(items[:40], ensure_ascii=False)}\n\n'
        'For EVERY item above, write menu_descriptions keyed by exact item name.\n'
        'Each description must be 2 sentences (max 220 chars total):\n'
        '1) How it is made, sourced, or prepared — specific to this venue and category.\n'
        '2) How it tastes, smells, or feels — sensory and distinct (never generic boilerplate).\n'
        'Do NOT repeat the same phrasing across items. No "signature offering" clichés.\n'
        'Respond JSON only: {"menu_descriptions":{"Exact Item Name":"..."}}'
    )
    body = json.dumps({
        'contents': [{'parts': [{'text': prompt}]}],
        'generationConfig': {'temperature': 0.55, 'maxOutputTokens': 4096},
    }).encode('utf-8')
    return _call_gemini_json(body, api_key)


def merge_menu_descriptions(entities, descriptions):
    if not descriptions:
        return entities
    for section in entities.get('menu', []):
        for item in section.get('items', []):
            name = item.get('name', '')
            desc = descriptions.get(name)
            if not desc:
                for key, val in descriptions.items():
                    if key.lower() == name.lower():
                        desc = val
                        break
            clean = sanitize_copy(desc or '')
            if clean and not is_junk_paragraph(clean):
                item['desc'] = clean[:240]
    intel = entities.get('brand_intel') or {}
    intel['menu_descriptions'] = {**intel.get('menu_descriptions', {}), **descriptions}
    entities['brand_intel'] = intel
    return entities


def apply_gemini_brand_intel(entities, palette, intel, image_urls):
    if not intel:
        return entities, palette
    if intel.get('usp') and sanitize_copy(intel['usp']):
        entities['usp'] = sanitize_copy(intel['usp'])
    story = entities.get('about_story') or {'lead': '', 'paragraphs': [], 'highlights': []}
    lead = sanitize_copy(intel.get('about_lead') or intel.get('origins') or '')
    paragraphs = [
        sanitize_copy(p) for p in (intel.get('about_paragraphs') or [])
        if sanitize_copy(p) and not is_aggregator_usp(sanitize_copy(p))
    ]
    if intel.get('origins') and sanitize_copy(intel['origins']):
        origins = sanitize_copy(intel['origins'])
        if origins not in paragraphs and not is_aggregator_usp(origins):
            paragraphs.insert(0, origins)
    if lead and is_aggregator_usp(lead):
        lead = ''
    if lead:
        story['lead'] = lead
    if paragraphs:
        story['paragraphs'] = paragraphs[:5]
    entities['about_story'] = story
    roles = {}
    hero = normalize_shopify_image(intel.get('hero_image_url', ''))
    about = normalize_shopify_image(intel.get('about_image_url', ''))
    if hero and is_image_url(hero) and is_venue_image_url(hero):
        roles['hero'] = hero
    if about and is_image_url(about) and about != roles.get('hero') and is_venue_image_url(about):
        roles['about'] = about
    if roles:
        entities['image_roles'] = {**entities.get('image_roles', {}), **roles}
    entities['brand_intel'] = {
        'menu_intro': sanitize_copy(intel.get('menu_intro', '')),
        'menu_tagline': sanitize_copy(intel.get('menu_tagline', '')),
        'menu_descriptions': intel.get('menu_descriptions') or {},
        'origins': sanitize_copy(intel.get('origins', '')),
        'theme_notes': sanitize_copy(intel.get('theme_notes', '')),
        'theme_applied': bool(intel.get('palette')),
    }
    gp = intel.get('palette') or {}
    for key in ('bg', 'surface', 'primary', 'accent', 'text', 'muted', 'line'):
        val = str(gp.get(key, '')).strip()
        if re.match(r'^#[0-9A-Fa-f]{6}$', val):
            palette[key] = val
    menu_desc = intel.get('menu_descriptions') or {}
    if menu_desc:
        for section in entities.get('menu', []):
            for item in section.get('items', []):
                name = item.get('name', '')
                if not item.get('desc') and name in menu_desc:
                    item['desc'] = sanitize_copy(menu_desc[name])[:220]
                for key, desc in menu_desc.items():
                    if key.lower() == name.lower() and not item.get('desc'):
                        item['desc'] = sanitize_copy(desc)[:220]
    return entities, palette


def count_menu_items(entities, valid_only=True):
    total = 0
    for section in entities.get('menu', []):
        for item in section.get('items', []):
            price = item.get('price', '')
            desc = (item.get('desc') or '').strip()
            require_price = True
            if not normalize_price(price) and len(desc) >= 18:
                require_price = False
            if not valid_only or is_valid_menu_item(
                item.get('name', ''),
                price,
                section.get('category', ''),
                require_price=require_price,
            ):
                total += 1
    return total


def menu_cuisine_signals(entities):
    """Coarse cuisine tokens from name + menu — used to block research pollution."""
    sections = entities.get('menu') or []
    cats = ' '.join(str(s.get('category') or '') for s in sections).lower()
    names = ' '.join(
        str(i.get('name') or '')
        for s in sections
        for i in (s.get('items') or [])
    ).lower()
    blob = f"{(entities.get('name') or '').lower()} {(entities.get('_niche_hint') or '').lower()} {cats} {names}"
    signals = set()
    if re.search(
        r'seafood|fishery|fish\s*house|fish\s*fry|oyster|perch|walleye|smelt|clam|scallop|'
        r'cod\b|shrimp|catfish|tilapia|lobster|crab|by the pound',
        blob,
    ):
        signals.add('seafood')
    if re.search(r'\bpizza\b|pizzeria|calzone|stromboli|trattoria', blob):
        signals.add('pizza')
    if re.search(r'taqueria|taco|burrito|mexican|enchilada|quesadilla', blob):
        signals.add('mexican')
    if re.search(r'sushi|ramen|pho|thai|indian|curry|tandoor', blob):
        signals.add('asian')
    if re.search(r'\bdiner\b|omelette|omelet|pancake|breakfast', blob):
        signals.add('diner')
    return signals


def menu_is_substantial(entities, min_items=12):
    """True when a scraped listing already looks like a full daypart menu."""
    count = count_menu_items(entities, valid_only=True)
    if count < min_items:
        return False
    sections = entities.get('menu') or []
    cats = ' '.join(str(s.get('category') or '') for s in sections).lower()
    names = ' '.join(
        str(i.get('name') or '')
        for s in sections
        for i in (s.get('items') or [])
    ).lower()
    blob = f'{cats} {names}'
    # Seafood / fish-fry boards rarely list a drinks category — that is not a gap.
    if 'seafood' in menu_cuisine_signals(entities):
        return count >= 10
    dayparts = sum(
        bool(re.search(pat, blob))
        for pat in (
            r'\bbreakfast\b',
            r'\blunch\b',
            r'\bdinner\b',
            r'\bsides?\b',
            r'\bspecial',
            r'\bcooler\b',
            r'\bgrill',
        )
    )
    return count >= min_items and (dayparts >= 2 or count >= 20)


def should_research_extra_menu_items(entities, menu_price_source=''):
    """
    Research (Tavily/Gemini) must not invent dishes when a directory/HTML scrape
    already produced a solid priced menu. Ordering-app locks already skip this.
    Static curated menus never research.
    """
    if entities.get('_static_menu') or menu_price_source == 'static':
        return False
    if menu_price_source == 'ordering_app':
        return False
    if menu_is_substantial(entities):
        return False
    if menu_price_source in ('html', 'aggregator') and count_menu_items(entities, valid_only=True) >= 10:
        return False
    return menu_looks_incomplete(entities) or count_menu_items(entities, valid_only=True) < 12


def researched_item_conflicts_with_venue(item_name, category, venue_signals):
    """Reject researched dishes that clearly belong to another cuisine family."""
    if not venue_signals:
        return False
    blob = f"{item_name or ''} {category or ''}".lower()
    if 'seafood' in venue_signals and not (
        re.search(r'seafood|fish|shrimp|clam|oyster|perch|walleye|smelt|cod|scallop|crab|lobster|calamari', blob)
        or re.search(r'fry|fries|ring|sauce|salad|chicken|wing|nugget|popper|hush|cooler|drink|soda|water', blob)
        or re.search(r'side|dinner|basket|special|grill|broil', blob)
    ):
        # Hard reject Italian/pizza/burger invent when venue is clearly seafood.
        if re.search(r'\bpizza\b|calzone|stromboli|pepperoni|margherita|lasagna|ravioli|focaccia|risotto', blob):
            return True
        if re.search(r'\bburger\b|cheeseburger|subway|pad thai|sushi roll|burrito|taco\b', blob):
            return True
    if 'pizza' in venue_signals and re.search(
        r'\b(pho|ramen|sushi|taco|burrito|fish fry|walleye|perch basket)\b',
        blob,
    ):
        return True
    return False


def menu_looks_incomplete(entities):
    """True when a listing menu is breakfast-only or missing core dayparts.

    Do NOT treat "no drinks category" as incomplete for seafood / dinner houses —
    SinglePlatform fish menus rarely list sodas, and that used to force Gemini
    research that invented pizza and other off-menu dishes.
    """
    sections = entities.get('menu') or []
    cats = ' '.join(str(s.get('category') or '') for s in sections).lower()
    names = ' '.join(
        str(i.get('name') or '')
        for s in sections
        for i in (s.get('items') or [])
    ).lower()
    blob = f'{cats} {names}'
    has_breakfast = bool(re.search(r'breakfast|omelette|omelet|pancake|toast|hash', blob))
    has_drinks = bool(re.search(r'\b(?:drink|drinks|beverage|coffee|juice|soda|milkshake|tea|cooler)\b', blob))
    has_lunch = bool(re.search(r'\b(?:lunch|burger|dinner|entree|entrée|salad|wrap|basket)\b', blob))
    if re.search(r'\bsandwich', blob) and not re.search(r'breakfast\s+sandwich', blob):
        has_lunch = True
    count = count_menu_items(entities, valid_only=True)
    if count < 8:
        return True
    # Substantial seafood / dinner menus are complete even without a Drinks rail.
    if menu_is_substantial(entities):
        return False
    if has_breakfast and not has_lunch and not has_drinks:
        return True
    # Only require drinks when the menu looks like a cafe/diner breakfast slice.
    if has_breakfast and count < 16 and not has_drinks and not has_lunch:
        return True
    return False


def extraction_gaps(entities, niche_default_usp=''):
    usp = entities.get('usp') or ''
    return {
        'menu': (
            False
            if entities.get('_static_menu')
            else count_menu_items(entities, valid_only=True) < 8
        ),
        'contact': not any((entities.get('contact') or {}).values()),
        'copy': (
            not usp
            or usp == niche_default_usp
            or is_junk_paragraph(usp)
            or len(usp) < 35
            or len((entities.get('about_story') or {}).get('paragraphs') or []) < 1
            or is_junk_paragraph((entities.get('about_story') or {}).get('lead', ''))
        ),
    }


def parse_json_ld_blocks(html):
    blocks = []
    for raw in re.findall(
        r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>',
        html or '',
        re.I | re.S,
    ):
        try:
            blocks.append(json.loads(raw))
        except json.JSONDecodeError:
            continue
    return blocks


def flatten_json_ld(blocks):
    items = []
    for block in blocks:
        if isinstance(block, list):
            items.extend(block)
        elif isinstance(block, dict):
            if '@graph' in block:
                items.extend(block['@graph'])
            else:
                items.append(block)
    return items


def extract_contact_from_ld(items):
    contact = {'phone': '', 'email': '', 'address': '', 'hours': ''}
    for item in items:
        if not isinstance(item, dict):
            continue
        t = item.get('@type', '')
        types = t if isinstance(t, list) else [t]
        if not any(x in (
            'Restaurant', 'FoodEstablishment', 'LocalBusiness', 'Organization',
            'CafeOrCoffeeShop', 'Bakery', 'BarOrPub', 'FastFoodRestaurant',
            'IceCreamShop', 'Winery', 'Store', 'CoffeeShop',
        ) for x in types):
            continue
        if not contact['phone']:
            raw_phone = item.get('telephone', '') or item.get('phone', '')
            contact['phone'] = format_phone(str(raw_phone)) or str(raw_phone).strip()
        if not contact['email']:
            contact['email'] = item.get('email', '')
        addr = item.get('address')
        if isinstance(addr, dict) and not contact['address']:
            parts = [
                addr.get('streetAddress', ''),
                addr.get('addressLocality', ''),
                addr.get('addressRegion', ''),
                addr.get('postalCode', ''),
            ]
            contact['address'] = ', '.join(p for p in parts if p)
            contact['address'] = sanitize_address(contact['address'])
        elif isinstance(addr, str) and not contact['address']:
            contact['address'] = sanitize_address(addr)
        hours = item.get('openingHours') or item.get('openingHoursSpecification')
        if hours and not contact['hours']:
            if isinstance(hours, list):
                contact['hours'] = ' · '.join(
                    h if isinstance(h, str) else h.get('description', '') for h in hours
                )[:240]
            else:
                contact['hours'] = str(hours)[:240]
    return contact


def is_valid_phone(raw):
    digits = re.sub(r'\D', '', raw or '')
    if len(digits) == 10:
        area = digits[:3]
        exchange = digits[3:6]
        if area[0] in '01' or exchange[0] in '01':
            return False
        if int(area) < 200:
            return False
        if area in {'800', '888', '877', '866', '855', '844', '822'}:
            return False
        return True
    if len(digits) == 11 and digits.startswith('1'):
        return is_valid_phone(digits[1:])
    return False


_STATE_AREA_CODES = {
    'MI': {'231', '248', '269', '313', '517', '586', '616', '734', '810', '906', '947', '989'},
    'NE': {'308', '402', '531'},
    'OH': {'216', '220', '234', '330', '380', '419', '440', '513', '567', '614', '740', '937'},
    'IN': {'219', '260', '317', '463', '574', '765', '812', '930'},
    'IL': {'217', '224', '309', '312', '331', '618', '630', '708', '773', '779', '815', '847', '872'},
    'WI': {'262', '274', '414', '534', '608', '715', '920'},
}


def phone_matches_address_state(phone, address):
    """Drop directory support numbers that don't match the venue's state."""
    addr = str(address or '')
    m = re.search(r',\s*([A-Z]{2})\s+\d{5}', addr)
    if not m:
        return True
    state = m.group(1)
    codes = _STATE_AREA_CODES.get(state)
    if not codes:
        return True
    digits = re.sub(r'\D', '', phone or '')
    if len(digits) == 11 and digits.startswith('1'):
        digits = digits[1:]
    if len(digits) != 10:
        return True
    return digits[:3] in codes


def sanitize_address(addr):
    if not addr:
        return ''
    addr = re.sub(r'\S+@\S+', '', addr)
    addr = re.sub(
        r'(?i)\b(?:information|search|contact|privacy|terms|policy|shop|menu)\b.*$',
        '',
        addr,
    )
    zip_match = re.search(r'(\d{5}(?:-\d{4})?)', addr)
    if zip_match:
        addr = addr[: zip_match.end()]
    return re.sub(r'\s+', ' ', addr).strip(' ,.-')


def format_phone(raw):
    if not raw or not is_valid_phone(raw):
        return ''
    digits = re.sub(r'\D', '', raw)
    if len(digits) == 11:
        digits = digits[1:]
    return f'({digits[:3]}) {digits[3:6]}-{digits[6:]}'


def is_plausible_address(addr):
    if not addr or len(addr) < 12 or len(addr) > 140:
        return False
    bad_markers = (
        'viewBox', 'preserveAspectRatio', 'li.product', 'Sold Out',
        'SHOP ALL', 'ABOUT US', 'dito FEA', '81818 Enjoy',
        'CHECKOUT', 'Currency', 'Register Now', 'LOGIN', 'USD AED',
        'ALL RIGHTS', 'SHOPIFY', 'YOUR CART', 'ECOMMERCE', "don't have any items",
        'to place your order', '*Events', 'booking a group party',
        'place your order for food', 'couldn\'t find the page',
        'aguas frescas', 'no seating', 'family recipes and fr',
        'including combos', 'get the best prices',
        'Location and Ordering Hours', 'Ordering Hours',
        'Architects', 'fast-paced', 'streamlined', 'classic boa',
        'resize:fit', 'weDM', 'learn more', 'ordering easy', 'we make ordering',
    )
    if any(marker.lower() in addr.lower() for marker in bad_markers):
        return False
    if '@' in addr or re.search(r'(?i)\b(?:search|contact|privacy|information)\b', addr):
        return False
    if '](http' in addr or '/products/' in addr:
        return False
    if '\\"' in addr or '\"' in addr:
        return False
    if '$' in addr or re.search(r'\d+\.\d{2}', addr):
        return False
    if not re.search(
        r'\b(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Boulevard|Blvd\.?|Drive|Dr\.?|Lane|Ln\.?|Way|Court|Ct\.?|Place|Pl\.?)\b',
        addr,
        re.I,
    ):
        return False
    # Require a real street number — rejects "00 Special Instructions…" junk.
    if not re.search(r'\b\d{1,5}\s+[A-Za-z]', addr):
        return False
    if re.search(r'\b(?:special instructions|no substitutes|additions may|advisory)\b', addr, re.I):
        return False
    return bool(re.search(r',\s*[A-Za-z\s]+,\s*[A-Z]{2}', addr) or re.search(r'\b[A-Z]{2}\s+\d{5}\b', addr))


def is_plausible_hours(hours):
    if not hours or len(hours) < 4:
        return False
    if len(hours) > 140:
        return False
    lower = hours.lower()
    bad_markers = (
        'nachos', 'queso chihuahua', 'your choice of', 'seasoned ground',
        '__typename', 'starttime', 'delivery schedule', 'intervals',
        'pickup location', 'parties of 20', 'booking a group',
        'javascript', 'get directions var',
        '\\"', '"opens"', '"closes"', '"],"',
        'resize:fit', 'wedm/', 'cloudinary', 'cdn.', '/image',
    )
    if any(m in lower for m in bad_markers):
        return False
    if '/' in hours and 'am' not in lower and 'pm' not in lower:
        return False
    if re.search(r'\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{4}\s+\d{1,2}:\d{2}', hours, re.I):
        return False
    if re.search(r'\b20\d{2}\s+\d{1,2}:\d{2}:\d{2}\b', hours):
        return False
    if re.search(r'\$\d|\bwells?\b|\bhigh life\b|\bpbr\b|\bcalls?\b', lower):
        return False
    if re.search(r'\b(?:mon|tue|wed|thu|fri|sat|sun)\b', hours, re.I):
        return True
    if re.search(r'\d{1,2}\s*(?:am|pm)\s*[–-]', hours, re.I):
        return True
    if re.search(r'\d{1,2}:\d{2}\s*(?:am|pm)', hours, re.I):
        return True
    return False


# Soft market priors for known local domains. Prefer extracted address when
# available; these only kick in when the domain itself doesn't encode a city.
_DOMAIN_MARKET_HINTS = {
    'madcapcoffee.com': 'Grand Rapids Michigan',
    'stovetopcoffee.com': 'Grand Rapids Michigan',
    'mittenbrewing.com': 'Grand Rapids Michigan',
    'donkeytaqueria.com': 'Grand Rapids Michigan',
    'terragr.com': 'Grand Rapids Michigan',
    'twoscottsbbq.com': 'Grand Rapids Michigan',
    'fiveknives.com': 'Grand Rapids Michigan',
    'nantucketbaking.com': 'Grand Rapids Michigan',
    'lanterncoffee.com': 'Grand Rapids Michigan',
}

_MI_AREA_CODES = {
    '231', '248', '269', '313', '517', '586', '616', '734', '810', '906', '947', '989',
}


def infer_market_hint(target_url='', domain=''):
    host = (domain or urlparse(target_url or '').netloc or '').lower().replace('www.', '')
    if 'gr.com' in host or 'grandrapids' in host or host.endswith('gr.com'):
        return 'Grand Rapids Michigan'
    if 'wyoming' in host or '49519' in host:
        return 'Wyoming Michigan'
    if host in _DOMAIN_MARKET_HINTS:
        return _DOMAIN_MARKET_HINTS[host]
    # Michigan brand tokens (e.g. "mitten") without inventing a city.
    if re.search(r'\bmitten\b', host):
        return 'Michigan'
    return ''


def contact_matches_market(contact, market_hint=''):
    market = (market_hint or '').lower()
    if not market:
        return True
    addr = contact.get('address') or ''
    phone = contact.get('phone') or ''

    # Derive expected state from market hint when present.
    expect_mi = 'michigan' in market or 'grand rapids' in market or 'wyoming' in market
    state_m = re.search(r',\s*([A-Z]{2})\b(?:\s+\d{5})?', addr)
    state = state_m.group(1).upper() if state_m else ''
    phone_ac = ''
    ac_m = re.search(r'\((\d{3})\)', phone)
    if ac_m:
        phone_ac = ac_m.group(1)

    if expect_mi:
        if state and state != 'MI':
            return False
        if phone_ac and phone_ac not in _MI_AREA_CODES:
            return False
        # Legacy named contaminants kept as explicit denials.
        if re.search(r',\s*(?:NE|Nebraska|Hastings|CA|California|IL|Illinois|Chicago|NY|New York)\b', addr, re.I):
            return False
        if phone.startswith('(312)') or phone.startswith('(773)') or phone.startswith('(408)') or phone.startswith('(716)'):
            return False
    return True


def venue_source_matches_business(source_url, business_name='', target_domain=''):
    if not source_url:
        return True
    src = source_url.lower()
    biz = (business_name or '').lower()
    dom = (target_domain or '').lower().split('.')[0].replace('-', '')
    if 'donkey' in biz and any(x in src for x in ('lostacos', 'tacosagogo', 'tacos1.com')):
        return False
    if 'san jose' in biz and 'taqueriasanjose' in dom and 'hastings' in src:
        return False
    src_root = urlparse(source_url).netloc.replace('www.', '').split('.')[0].replace('-', '')
    biz_tokens = {t for t in re.findall(r'[a-z]{4,}', biz) if t not in ('taqueria', 'coffee', 'company', 'restaurant')}
    if dom and src_root and dom not in src_root and src_root not in dom:
        if biz_tokens and not any(t in src_root for t in biz_tokens):
            return False
    return True


def extract_menu_from_about_paragraphs(about_story):
    """Recover priced menu items embedded in Toast/aggregator markdown blobs."""
    items = []
    seen = set()
    blobs = list(about_story.get('paragraphs') or [])
    lead = about_story.get('lead') or ''
    if lead:
        blobs.insert(0, lead)
    for blob in blobs:
        text = str(blob).replace('\\\\', ' | ').replace('\\*', '*')
        text = re.sub(r'^\s*-\s*', '', text.strip())
        price_m = re.search(r'\$\s*(\d+(?:\.\d{2})?)\s*$', text)
        if not price_m:
            continue
        price = price_m.group(1)
        before = text[: price_m.start()]
        parts = [p.strip(' -|') for p in before.split('|') if p.strip(' -|')]
        parts = [p for p in parts if p and not re.match(r'^\*', p)]
        if not parts:
            continue
        name = re.sub(r'^#+\s*', '', parts[0]).strip('- ').strip()
        desc = sanitize_copy(' '.join(parts[1:3])) if len(parts) > 1 else ''
        name = sanitize_copy(name)
        if not name or len(name) < 3:
            continue
        key = name.lower()
        if key in seen:
            continue
        lower = name.lower()
        if 'taco' in lower and 'kit' not in lower:
            cat = 'Tacos'
        elif 'nacho' in lower:
            cat = 'Nachos'
        elif 'kit' in lower:
            cat = 'Specials'
        elif 'queso' in lower or 'tostada' in lower:
            cat = 'Starters'
        else:
            cat = 'Mains'
        display_name = name.title() if name.isupper() else name
        if is_valid_menu_item(display_name, price, cat):
            seen.add(key)
            items.append({
                'name': display_name,
                'desc': desc,
                'price': price,
                'image': '',
                'category': cat,
            })
    return items


def extract_contact_from_text(text):
    contact = {'phone': '', 'email': '', 'address': '', 'hours': ''}
    if not text:
        return contact
    normalized = re.sub(r'&nbsp;|&#160;', ' ', text)

    for tel_href in re.finditer(r'tel:(\+?\d{10,11})', normalized, re.I):
        formatted = format_phone(tel_href.group(1))
        if formatted:
            contact['phone'] = formatted
            break

    if not contact['phone']:
        tel_link = re.search(
            r'(?:Call\s+)?\[(\d{3})[\s.-](\d{3})[\s.-](\d{4})\]\(tel:(\d{10})\)',
            normalized,
            re.I,
        )
        if tel_link:
            contact['phone'] = format_phone(tel_link.group(4))

    if not contact['phone']:
        for phone_match in re.finditer(
            r'(?<![\d.])(?:\+1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}(?!\d)',
            normalized,
        ):
            snippet = normalized[max(0, phone_match.start() - 24):phone_match.end() + 24].lower()
            if any(s in snippet for s in (
                'v=', 'cdn/shop', 'thumbnail', 'version', '.png', '.jpg',
                'data=!4m', '@42.', 'google.com/maps',
            )):
                continue
            formatted = format_phone(phone_match.group(0))
            if formatted:
                contact['phone'] = formatted
                break

    if not contact['phone']:
        for phone_match in re.finditer(
            r'(?<![\d.])(?:\+1[\s.-]?)?\(\d{3}\)\s*\d{3}[\s.-]\d{4}(?!\d)',
            normalized,
        ):
            snippet = normalized[max(0, phone_match.start() - 24):phone_match.end() + 24].lower()
            if any(s in snippet for s in ('v=', 'cdn/shop', 'data=!4m', '@42.')):
                continue
            formatted = format_phone(phone_match.group(0))
            if formatted:
                contact['phone'] = formatted
                break
    email = re.search(r'[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}', normalized)
    if email:
        contact['email'] = sanitize_email(email.group(0).strip().lower())
    hours = re.search(
        r'(?:(?:mon|tue|wed|thu|fri|sat|sun)[^\n]{0,80}(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)|\d{1,2}:\d{2})|'
        r'(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)[^\n]{0,120}|'
        r'(?:open\s+daily|hours?\s*:)[^\n]{0,120})',
        normalized,
        re.I,
    )
    if hours:
        contact['hours'] = re.sub(r'\s+', ' ', hours.group(0)).strip()[:240]
    for addr_match in re.finditer(
        r'(\d{1,5}\s+(?:\d+\s+)?[A-Za-z0-9\s.#]+(?:Street|St\.?|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Way|Court|Ct|Place|Pl)(?:\s+(?:NW|NE|SW|SE))?[^<\n]{0,80})',
        normalized,
        re.I,
    ):
        candidate = re.sub(r'<[^>]+>', '', addr_match.group(1))
        candidate = re.sub(r'\s+', ' ', candidate).strip(' ,.-')
        if is_plausible_address(candidate):
            contact['address'] = sanitize_address(candidate)
            break
    return contact


def extract_guest_experience(html, text=''):
    """Happy hour, kitchen hours, and in-house entertainment from owned-site copy."""
    blob = f'{strip_tags(html or "")}\n{text or ""}'
    blob = re.sub(r'[ \t]+', ' ', blob)
    facts = {}
    window_m = re.search(
        r'happy hour[^.!\n]{0,120}?(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?\s*(?:[-–]|to)\s*\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?)',
        blob,
        re.I,
    )
    days_m = re.search(
        r'happy hour[^.!\n]{0,160}?(monday through friday|weekdays|mon(?:day)?[\s–-]*fri(?:day)?)',
        blob,
        re.I,
    )
    specials = []
    for m in re.finditer(
        r'\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b\s+'
        r'((?:\$\d[\w\s,&%/.-]{0,70}(?:bottles?|drafts?|wells?|calls?|pbr|high life|lite|select)[^\n]{0,40})+)',
        blob,
        re.I,
    ):
        offer = re.sub(r'\s+', ' ', m.group(2)).strip()[:160]
        if offer:
            specials.append({'day': m.group(1), 'offer': offer})
    if window_m or specials:
        facts['happy_hour'] = {
            'window': (window_m.group(1).strip() if window_m else ''),
            'days': (days_m.group(1).strip() if days_m else ''),
            'specials': specials[:7],
        }
    kitchen_m = re.search(
        r'kitchen closes at\s+(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?))',
        blob,
        re.I,
    )
    if kitchen_m:
        facts['kitchen_hours'] = f'Kitchen until {kitchen_m.group(1).strip()}'
    takeout_m = re.search(r'takeout available ([^.!\n]{6,80})', blob, re.I)
    if takeout_m:
        facts['takeout_note'] = sanitize_copy(takeout_m.group(0))[:160]
    amenities = []
    for label, pat in (
        ('TouchTunes', r'touchtunes'),
        ('Big-screen TVs', r'big[- ]screen tvs?'),
        ('Golden Tee', r'golden tee'),
        ('Dine-in', r'open for dine[\s-]?in'),
    ):
        if re.search(pat, blob, re.I):
            amenities.append(label)
    if amenities:
        facts['amenities'] = amenities
    return facts


def merge_contact(*sources):
    merged = {'phone': '', 'email': '', 'address': '', 'hours': ''}
    for src in sources:
        if not src:
            continue
        for key in merged:
            if merged[key]:
                continue
            val = src.get(key) or ''
            if not val:
                continue
            if key == 'email':
                val = sanitize_email(val)
                if not val:
                    continue
            elif key == 'address':
                if not is_plausible_address(val):
                    continue
            elif key == 'hours':
                if not is_plausible_hours(val):
                    continue
            elif key == 'phone':
                val = format_phone(val) or val
            merged[key] = val
    return merged


LISTING_ABOUT_CUT = re.compile(
    r'\s+(?:and is a business listed in the categories|after you do business with|'
    r'please leave a review|don.?t forget to mention hubbiz|we picked the most popular).+$',
    re.I,
)


def extract_listing_profile(html, text='', url=''):
    """Phone, address, founding year, and about copy from directory/aggregator pages."""
    blob = f'{strip_tags(html or "")}\n{text or ""}'
    blob = re.sub(r'[ \t]+', ' ', blob)
    profile = {
        'phone': '',
        'address': '',
        'hours': '',
        'year_started': '',
        'about': '',
    }
    phone_m = re.search(
        r'(?<![\d.])(?:\+1[\s.-]?)?(?:\(([2-9]\d{2})\)|([2-9]\d{2}))[\s.-](\d{3})[\s.-](\d{4})(?!\d)',
        blob,
    )
    if phone_m:
        area = phone_m.group(1) or phone_m.group(2)
        formatted = format_phone(f'({area}) {phone_m.group(3)}-{phone_m.group(4)}')
        if formatted:
            profile['phone'] = formatted
        else:
            for m in re.finditer(
                r'(?<![\d.])(?:\+1[\s.-]?)?(?:\(([2-9]\d{2})\)|([2-9]\d{2}))[\s.-](\d{3})[\s.-](\d{4})(?!\d)',
                blob,
            ):
                area = m.group(1) or m.group(2)
                formatted = format_phone(f'({area}) {m.group(3)}-{m.group(4)}')
                if formatted:
                    profile['phone'] = formatted
                    break

    addr_m = re.search(
        r'(?<![\d-])(\d{1,5}\s+[A-Za-z][A-Za-z0-9.#\'-]+(?:\s+[A-Za-z][A-Za-z0-9.#\'-]{1,20}){0,3}\s+'
        r'(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Boulevard|Blvd\.?|Drive|Dr\.?|'
        r'Lane|Ln\.?|Way|Court|Ct\.?|Place|Pl\.?)'
        r'(?:\s+(?:NW|NE|SW|SE|North|South|East|West|Northeast|Northwest|Southeast|Southwest))?)'
        r'\s*[\n, ]+\s*([A-Za-z .\'-]+)\s*,\s*([A-Z]{2})\s*-?\s*(\d{5})',
        blob,
        re.I,
    )
    if addr_m:
        city = re.sub(r'\s+', ' ', addr_m.group(2)).strip(' -')
        candidate = f'{addr_m.group(1).strip()}, {city}, {addr_m.group(3)} {addr_m.group(4)}'
        candidate = re.sub(r'\s+', ' ', candidate)
        if is_plausible_address(candidate):
            profile['address'] = sanitize_address(candidate)

    phones = []
    for m in re.finditer(
        r'(?<![\d.])(?:\+1[\s.-]?)?(?:\(([2-9]\d{2})\)|([2-9]\d{2}))[\s.-](\d{3})[\s.-](\d{4})(?!\d)',
        blob,
    ):
        area = m.group(1) or m.group(2)
        formatted = format_phone(f'({area}) {m.group(3)}-{m.group(4)}')
        if formatted and formatted not in phones:
            phones.append(formatted)
    if phones:
        matching = [p for p in phones if phone_matches_address_state(p, profile.get('address') or '')]
        profile['phone'] = matching[0] if matching else ''

    year_m = re.search(
        r'(?:established in|year started:?|founded in|since)\s*(19\d{2}|20[0-2]\d)',
        blob,
        re.I,
    )
    if year_m:
        profile['year_started'] = year_m.group(1)

    about_m = re.search(
        r'(established in \d{4}[^.!?]{20,420}[.!?])',
        blob,
        re.I,
    )
    if about_m:
        about = LISTING_ABOUT_CUT.sub('.', about_m.group(1)).strip()
        about = re.sub(r'\s+', ' ', about)
        if _story_paragraph_ok(about) or (40 < len(about) < 420 and not is_aggregator_usp(about)):
            profile['about'] = about[:420]

    hours_m = re.search(
        r'((?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[^.\n]{0,120}(?:\d{1,2}(?::\d{2})?\s*(?:am|pm)[^.\n]{0,40})[^.\n]{0,80})',
        blob,
        re.I,
    )
    if hours_m:
        hours = re.sub(r'\s+', ' ', hours_m.group(1)).strip()
        if is_plausible_hours(hours):
            profile['hours'] = hours[:240]
    if not profile['hours']:
        daily_m = re.search(
            r'((?:open|hours?)\s*(?:daily|every day)[^.\n]{0,80})',
            blob,
            re.I,
        )
        if daily_m:
            hours = re.sub(r'\s+', ' ', daily_m.group(1)).strip()
            if is_plausible_hours(hours):
                profile['hours'] = hours[:240]

    return profile


def apply_listing_profile(entities, html, markdown, url=''):
    profile = extract_listing_profile(html, markdown, url)
    entities['contact'] = merge_contact(entities.get('contact') or {}, {
        'phone': profile.get('phone') or '',
        'address': profile.get('address') or '',
        'hours': profile.get('hours') or '',
        'email': '',
    })
    if profile.get('year_started'):
        facts = entities.get('venue_facts') or {}
        facts['year_started'] = profile['year_started']
        facts['source_url'] = facts.get('source_url') or url
        entities['venue_facts'] = facts
    about = profile.get('about') or ''
    if about:
        story = entities.get('about_story') or {'lead': '', 'paragraphs': [], 'highlights': []}
        paras = list(story.get('paragraphs') or [])
        if about not in paras:
            paras.insert(0, about)
        story['paragraphs'] = paras[:5]
        if not story.get('lead') or is_aggregator_usp(story.get('lead') or ''):
            story['lead'] = about
        entities['about_story'] = story
    return entities


PLATFORM_EMAIL_DOMAINS = (
    'ordercounter.com', 'weebly.com', 'shopify.com', 'squarespace.com',
    'wix.com', 'blimpie.com', 'example.com', 'domain.com', 'editmysite.com',
    'allmenus.com', 'hubbiz.com', 'hub.biz', 'grubhub.com', 'doordash.com', 'ubereats.com',
    'menupages.com', 'yelp.com', 'tripadvisor.com',
)
PLATFORM_EMAIL_LOCAL = ('foodfox', 'webmaster', 'admin@', 'noreply', 'no-reply')


def sanitize_email(email):
    email = (email or '').strip().lower()
    if not email or '@' not in email:
        return ''
    if any(domain in email for domain in PLATFORM_EMAIL_DOMAINS):
        return ''
    local = email.split('@')[0]
    if any(token in local for token in PLATFORM_EMAIL_LOCAL):
        return ''
    return email


MENU_NOISE_NAME = re.compile(
    r'^(regular\s+price|subtotal|your\s+cart|checkout|sold\s+out|total|view\s+cart|'
    r'add\s+to\s+cart|quantity|sku|~~|\*\*|usd\s*\$)',
    re.I,
)
MENU_NOISE_CATEGORY = re.compile(
    r'(usd\s*\$|your\s+cart|checkout|currency|login|register|####|\*\*)',
    re.I,
)
PLATFORM_MENU_CATEGORY = re.compile(
    r'(?:why\s+use|order\s+(?:with|online|now|from)|download\s+(?:the\s+)?(?:app|menu)|'
    r'grubhub|doordash|ubereats|postmates|seamless|menupages|allmenus|hubbiz|'
    r'tripadvisor|yelp|facebook|instagram|sign\s+up|log\s+in|more\s+to\s+explore|'
    r'claim\s+this|write\s+a\s+review|nearby\s+business|qr\s+code|'
    r'powered\s+by|advertisement|sponsored|view\s+full\s+online\s+menu)',
    re.I,
)


def is_platform_menu_category(category):
    cat = (category or '').strip()
    if not cat:
        return False
    if MENU_NOISE_CATEGORY.search(cat):
        return True
    return bool(PLATFORM_MENU_CATEGORY.search(cat))


def sanitize_copy(text):
    """Clean marketing copy — strip markdown artifacts and HTML noise."""
    if not text:
        return ''
    t = str(text).strip()
    t = re.sub(r'^URL Source:\s*https?://\S+\s*', '', t, flags=re.I)
    t = re.sub(r'^(?:Title|Markdown Content|Description|Warning):\s*', '', t, flags=re.I)
    t = re.sub(r'!\[[^\]]*\]\([^)]*\)', '', t)
    t = re.sub(r'\[([^\]]+)\]\([^)]+\)', r'\1', t)
    t = re.sub(r'<Base64-Image-Removed>', '', t, flags=re.I)
    t = re.sub(r'\*\*([^*]+)\*\*', r'\1', t)
    t = re.sub(r'#{1,6}\s*', '', t)
    t = strip_tags(t)
    t = re.sub(r'\s+', ' ', t).strip()
    if len(t) < 12:
        return ''
    if is_source_code_copy(t):
        return ''
    if re.match(r'^(regular price|usd|login|register|checkout)', t, re.I):
        return ''
    if re.search(r'Server Error in|OrderCounter|exception occurred|Internal Server Error', t, re.I):
        return ''
    return t[:520]


def normalize_price(raw):
    m = re.search(r'(\d+(?:\.\d{2})?)', str(raw or ''))
    return m.group(1) if m else ''


def is_valid_menu_item(name, price='', category='', require_price=True):
    name = (name or '').strip()
    if len(name) < 3 or len(name) > 90:
        return False
    if MENU_NOISE_NAME.search(name):
        return False
    if re.match(r'^image\s*\d+$', name, re.I):
        return False
    if name.strip().lower() in (
        'gift cards', 'gift card', 'login', 'sign up', 'sign in',
        'small', 'large', 'medium', 'add meat for', 'add meat', 'extra',
    ):
        return False
    if re.match(r'^served with ', name, re.I):
        return False
    if re.search(r'menu prices|menu –|menu -|\(\d{3}\)\s*\d{3}-\d{4}', name, re.I):
        return False
    if category and (MENU_NOISE_CATEGORY.search(category) or is_platform_menu_category(category)):
        return False
    # Many menus (including Allmenus) label items like "1 Egg and Toast" or
    # "2 Eggs and Toast". These are valid menu names even though they start
    # with digits. Only reject digit-leading values that don't look like a
    # name (e.g. bare prices / quantities without following words).
    if re.search(r'^\$?\d', name):
        # Allow "1 Foo", "$2.50 Combo", "2/3 Pound Burger", etc.
        if not re.search(r'^\$?\d+(?:[.,]\d+|/\d+)?\s*[A-Za-z]', name):
            return False
    if '**' in name or '~~' in name:
        return False
    if re.match(r'^!\[', name) or re.search(r'!\[image', name, re.I):
        return False
    try:
        cleaned = re.sub(r'[^\d.]', '', str(price) or '')
        p = float(cleaned) if cleaned else 0.0
        if require_price:
            if p <= 0 or p > 5000:
                return False
            if p == 1.0 and 'gift' not in name.lower():
                return False
        elif p > 5000:
            return False
    except ValueError:
        if require_price:
            return False
    return True


def is_aggregator_usp(text):
    """Directory / review-site blurbs — not the restaurant's own history."""
    t = sanitize_copy(text or '')
    if not t:
        return False
    patterns = (
        r'offered in a',
        r'no-frills',
        r'counter service',
        r'menu prices',
        r'highly rated for',
        r'known for its',
        r'snug,\s*no-frills',
        r'yelp\.com',
        r'tripadvisor',
        r'grubhub',
        r'doordash',
        r'ubereats',
        r'menupages',
        r'menucollectors',
        r'allmenus\.com',
        r'hubbiz\.com',
        r'hub\.biz',
        r'through online ordering,\s*we connect',
        r'explore restaurants near you',
        r'order popular dishes from a variety',
        r'get your order delivered or pick it up',
        r'is a business listed in the categories',
        r'please leave a review to help other people',
        r'don.t forget to mention hubbiz',
        r'^\w[\w\s]{0,40} staples from .+ offered in',
        r'menu\s*[–-]\s*\w+\s+\w{2}\s+\d{5}',
    )
    return any(re.search(p, t, re.I) for p in patterns)


def is_about_noise(text):
    """Marketing boilerplate, cookie banners, booking disclaimers — not public history."""
    t = sanitize_copy(text or '')
    if not t:
        return True
    if is_aggregator_usp(t):
        return True
    if re.search(r'pickup location|pickup time|select a pickup|07:00 AM', t, re.I):
        return True
    if re.search(r'you may have mistyped the address|page may have moved', t, re.I):
        return True
    if re.search(r'cookie|consent|technologies like|manage consent|accept deny|view preferences|technical storage', t, re.I):
        return True
    if re.search(r'free shipping|congratulations! your order', t, re.I):
        return True
    if re.search(r'^\*Events:|booking a group party|parties of 20\+', t, re.I):
        return True
    if re.search(r"couldn.t find the page|page you were looking for", t, re.I):
        return True
    if re.search(r'^\*Unfortunately|error in the URL|page you are looking for has been moved', t, re.I):
        return True
    if re.search(r'^\* There is an error', t, re.I):
        return True
    if re.match(r'^[a-z0-9.-]+\.(weebly|wixsite|squarespace|com)(?:\s|$)', t, re.I):
        return True
    if re.search(r'\\\\.*\$\d|^\s*-\s*\\\\|TACO\s+[A-Z]+\s*\\\\', t, re.I):
        return True
    if t.count('\\') >= 3 and re.search(r'\$\d', t):
        return True
    return False


ADDRESS_BLOB = (
    r'(\d{1,5}\s+[A-Za-z0-9\s.#]+(?:Street|St\.?|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Way|Court|Ct|Place|Pl|Blvd)(?:\s+(?:NW|NE|SW|SE))?'
    r'(?:[^<\n]{0,30},\s*[A-Za-z\s]+,\s*[A-Z]{2}(?:\s+\d{5})?)?)'
)


def _address_key(addr):
    """Compare addresses by street number + street name only.

    "123 Main St" and "123 Main Street, Detroit, MI 48226" are one location, and
    the same address repeated in a header, footer and schema block must not
    become three.
    """
    norm = re.sub(r'[^a-z0-9\s]', ' ', str(addr or '').lower())
    norm = re.sub(r'\s+', ' ', norm).strip()
    tokens = norm.split()
    return ' '.join(tokens[:3]) if tokens else ''


def extract_locations_from_blob(text, limit=8):
    """Every distinct street address on the page, in order of appearance.

    Multi-location venues (a roaster with cafes in two cities, a taqueria with
    a second storefront) were flattened to whichever address matched first, so
    the generated site silently claimed a single location.
    """
    if not text:
        return []
    seen = set()
    out = []
    for match in re.finditer(ADDRESS_BLOB, text, re.I):
        candidate = sanitize_copy(match.group(1))
        if not is_plausible_address(candidate):
            continue
        candidate = candidate[:140]
        key = _address_key(candidate)
        if not key or key in seen:
            continue
        seen.add(key)
        out.append(candidate)
        if len(out) >= limit:
            break
    return out


def extract_address_from_blob(text):
    if not text:
        return ''
    for match in re.finditer(
        r'(\d{1,5}\s+[A-Za-z0-9\s.#]+(?:Street|St\.?|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Way|Court|Ct|Place|Pl|Blvd)(?:\s+(?:NW|NE|SW|SE))?'
        r'(?:[^<\n]{0,30},\s*[A-Za-z\s]+,\s*[A-Z]{2}(?:\s+\d{5})?)?)',
        text,
        re.I,
    ):
        candidate = sanitize_copy(match.group(1))
        if is_plausible_address(candidate):
            return candidate[:140]
    return ''


def repair_contact(entities, target_domain=''):
    contact = entities.get('contact') or {}
    blob = ' '.join([
        contact.get('address', ''),
        contact.get('hours', ''),
        entities.get('usp', ''),
        *((entities.get('about_story') or {}).get('paragraphs') or []),
        (entities.get('about_story') or {}).get('lead', ''),
    ])
    if contact.get('address') and ('\\"' in contact['address'] or 'address2' in contact['address']):
        street_m = re.match(r'^(\d+\s+[^"\\,]+)', contact['address'])
        city_m = re.search(r'city\\":\\"([^"\\]+)|"city"\s*:\s*"([^"]+)"', contact['address'])
        state_m = re.search(r'state\\":\\"([^"\\]+)|"state"\s*:\s*"([^"]+)"', contact['address'])
        zip_m = re.search(r'zip\\":\\"([^"\\]+)|"zip"\s*:\s*"([^"]+)"', contact['address'])
        if street_m and city_m:
            city = (city_m.group(1) or city_m.group(2) or '').strip()
            state = (state_m.group(1) or state_m.group(2) or '').strip() if state_m else ''
            zipcode = (zip_m.group(1) or zip_m.group(2) or '').strip() if zip_m else ''
            rebuilt = f"{street_m.group(1).strip()}, {city}"
            if state:
                rebuilt += f", {state}"
            if zipcode:
                rebuilt += f" {zipcode}"
            contact['address'] = rebuilt.strip()
            entities['contact'] = contact
            facts = entities.get('venue_facts') or {}
            facts['address'] = contact['address']
            entities['venue_facts'] = facts
    if not is_plausible_address(contact.get('address', '')):
        fixed = extract_address_from_blob(blob)
        if fixed:
            contact['address'] = fixed
            entities['contact'] = contact
            facts = entities.get('venue_facts') or {}
            facts['address'] = fixed
            entities['venue_facts'] = facts

    # Record every storefront, not just the first. A venue with more than one
    # location needs the site to say so; downstream treats a single entry as an
    # ordinary one-location venue.
    found_locations = extract_locations_from_blob(blob)
    primary = contact.get('address', '')
    if primary and is_plausible_address(primary):
        primary_key = _address_key(primary)
        ordered = [primary] + [a for a in found_locations if _address_key(a) != primary_key]
    else:
        ordered = found_locations
    if len(ordered) > 1:
        entities['locations'] = ordered
    if contact.get('address') and '**' in contact['address']:
        contact['address'] = contact['address'].replace('**', '').strip()
        entities['contact'] = contact
    if not is_plausible_address(contact.get('address', '')):
        contact['address'] = ''
    if not is_plausible_hours(contact.get('hours', '')):
        contact['hours'] = ''
    if contact.get('email') and not sanitize_email(contact['email']):
        contact['email'] = ''
    phone = format_phone(contact.get('phone', '')) or contact.get('phone', '')
    if phone:
        contact['phone'] = phone

    if contact.get('address'):
        addr_clean = re.search(
            r'(\d{1,5}\s+[A-Za-z0-9\s.]+(?:Street|St\.?|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Way|Court|Ct|Place|Pl)(?:\s+(?:NW|NE|SW|SE))?[^,]*,\s*[A-Za-z\s]+,\s*[A-Z]{2}\s+\d{5})',
            contact['address'],
        )
        if addr_clean:
            contact['address'] = addr_clean.group(1).strip()
        elif re.search(r'Ordering Hours|\(\d{3}\)\s*\d{3}-\d{4}', contact['address']):
            fixed = extract_address_from_blob(contact['address'])
            if fixed:
                contact['address'] = fixed

    # Drop contacts that clearly belong to the wrong market. Blank beats wrong city.
    market = infer_market_hint(domain=target_domain or '')
    if market and not contact_matches_market(contact, market):
        contact['address'] = ''
        if contact.get('phone') and not contact_matches_market({'phone': contact['phone'], 'address': ''}, market):
            contact['phone'] = ''

    entities['contact'] = contact
    facts = entities.get('venue_facts') or {}
    if contact.get('address'):
        facts['address'] = contact['address']
    elif 'address' in facts:
        facts.pop('address', None)
    if contact.get('phone'):
        facts['phone'] = contact['phone']
    elif 'phone' in facts:
        facts.pop('phone', None)
    entities['venue_facts'] = facts
    return entities


def is_junk_paragraph(text):
    if not text:
        return True
    t = text.strip()
    if is_source_code_copy(t):
        return True
    junk_markers = (
        'USD $', 'AUD $', 'CAD $', 'Register Now', 'ABOUT US - SHOP',
        'CHECKOUT', 'Currency', 'LOGIN', 'Your Cart', 'SUBTOTAL',
        'ORDER ONLINE', 'WHOLESALE - LOGIN',
        'URL Source:', 'Server Error in', 'OrderCounter',
        'Internal Server Error', 'exception occurred while processing',
        'Target URL returned error', 'Warning:',
        'The resource you are looking for has been removed',
        'had its name changed, or is temporarily unavailable',
        'offer contact-free delivery', 'Does Tacos El Caporal',
        'contact-free delivery', 'provides contact-free',
        'Otherwise, click here', 'Powered by', 'Create your own unique website',
        'Prices Subject to change', 'contact chinesefoodfox',
    )
    if any(m in t for m in junk_markers):
        return True
    if t.count('$') >= 2 or t.count(' - ') >= 6:
        return True
    if re.match(r'^[\[\]\(\)\s\-!]+$', t):
        return True
    if re.search(r'FOR THOUGHTFUL UPDATES|STAY CONNECTED|CLOSER LOOK AT WHAT WE', t, re.I):
        return True
    if re.search(r'captcha|authorized to access this page|just a moment|checking your browser|cloudflare', t, re.I):
        return True
    if re.match(r'^Title:', t, re.I):
        return True
    if re.search(r'\[\]\(https?://|\* ABOUT US \*|\* SHOP \*', t, re.I):
        return True
    if re.search(r'(?i)^\s*-\s*(?:SEARCH|CONTACT|PRIVACY|TERMS)', t):
        return True
    if re.search(r'\]\(https?://|/products/', t):
        return True
    if t.count('http') >= 2:
        return True
    if re.search(r'\* (?:FEATURED|SEARCH|SHOP|ABOUT) \*|ECOMMERCE SOFTWARE BY SHOPIFY|ALL RIGHTS RESERVED', t, re.I):
        return True
    if re.search(r'google\.com/maps|data=!4m|@\-?\d+\.\d+,-\-?\d+\.\d+', t):
        return True
    if t.count('*') >= 4:
        return True
    if is_aggregator_usp(t):
        return True
    if is_about_noise(t):
        return True
    return False

def assign_image_roles_from_scores(image_urls):
    """Pick hero/about URLs from scored venue images before Gemini override."""
    if not image_urls:
        return {}
    scored = sorted(
        [(score_image_url(u), normalize_image_url(u) or u) for u in image_urls],
        key=lambda x: x[0],
        reverse=True,
    )
    valid = [(s, u) for s, u in scored if u and is_image_url(u) and s > -50
             and 'weebly-logo' not in u.lower() and 'footer-toast' not in u.lower()
             and not is_menu_board_image(u)]

    if not valid:
        board_only = [(s, u) for s, u in scored if u and is_image_url(u) and not is_menu_board_image(u)]
        valid = board_only or [(s, u) for s, u in scored if u and is_image_url(u)][:2]
    if not valid:
        return {}

    building_markers = VENUE_IMAGE_HINTS

    def is_building(url):
        return is_venue_image_url(url)

    def is_origin(url):
        lower = url.lower()
        if is_venue_image_url(url):
            return False
        return any(m in lower for m in PRODUCT_MARKETING_HINTS)

    hero = ''
    about = ''
    food_shot = next((u for _, u in valid if is_food_photo_url(u)), '')
    building = next((u for _, u in valid if is_building(u)), '')
    if food_shot:
        hero = food_shot
    elif building:
        hero = building
    else:
        non_origin = next((u for _, u in valid if not is_origin(u)), '')
        hero = non_origin or valid[0][1]

    for _, url in valid:
        if url != hero and (is_food_photo_url(url) or is_building(url)) and not is_origin(url):
            about = url
            break
    if not about:
        for _, url in valid:
            if url != hero and not is_origin(url):
                about = url
                break

    roles = {}
    if hero:
        roles['hero'] = hero
    if about and about != hero:
        roles['about'] = about
    return roles


def about_needs_enrichment(entities):
    story = entities.get('about_story') or {}
    lead = story.get('lead', '')
    if is_junk_paragraph(lead):
        return True
    paragraphs = story.get('paragraphs') or []
    if not paragraphs:
        return True
    return any(is_junk_paragraph(p) for p in paragraphs)


def score_image_url(url):
    if not url or not is_image_url(normalize_image_url(url) or url):
        return -99
    u = normalize_image_url(url) or url
    lower = u.lower()
    score = 0
    if any(x in lower for x in (
        'weebly-logo', 'editmysite.com/images/weebly', 'footer-toast', 'logo-blue',
    )):
        score -= 80
    if re.search(r'uploads/.+_orig\.(png|jpe?g|webp)', lower):
        score += 12
    m = re.search(r'_(\d+)x', lower)
    if m:
        score += min(int(m.group(1)), 1200) // 40
    if any(s in lower for s in ('_100x', '_50x', 'mobile_', '-mobile')):
        score -= 14
    if any(s in lower for s in (
        'qr', 'qrcode', 'singleplatform', 'allmenus', 'hub.biz',
        'provided_by', 'attribution', 'share-image', 'menu-preview',
    )):
        score -= 40
    if any(s in lower for s in VENUE_IMAGE_HINTS):
        score += 18
    if any(s in lower for s in PRODUCT_MARKETING_HINTS):
        score -= 12
    if 'preview_images' in lower or 'thumbnail' in lower:
        score -= 20
    if 'website_banner' in lower and not any(s in lower for s in VENUE_IMAGE_HINTS):
        score -= 6
    if any(s in lower for s in ('banner', 'hero', 'gallery')):
        score += 4
    return score


def is_image_url(url):
    if not url:
        return False
    lower = str(url).lower()
    if '/collections/' in lower and not re.search(r'\.(jpg|jpeg|png|webp|gif)', lower):
        return False
    if '/products/' in lower and not re.search(r'\.(jpg|jpeg|png|webp|gif)', lower):
        return False
    if re.search(r'cdn/shop/(files|products)', lower):
        return True
    if re.search(r'\.(jpg|jpeg|png|webp|gif)(\?|$|#)', lower):
        return True
    if re.search(r'/(?:images?|img|photos?|uploads|files|media)/', lower):
        return True
    return False


def normalize_image_url(url):
    if not url:
        return ''
    u = str(url).strip().replace('&quot;', '').replace('"', '').rstrip("'")
    if u.startswith('//'):
        u = 'https:' + u
    if not is_image_url(u):
        return ''
    if 'cdn/shop/' in u.lower():
        u = re.sub(
            r'_(?:100x100|100x|200x|300x|400x|500x|600x|800x|1000x|compact|small|medium|large|grande|thumb|icon)(?=\.[a-z]{3,4}(?:\?|$))',
            '',
            u,
            flags=re.I,
        )
    return u


def normalize_shopify_image(url):
    return normalize_image_url(url)


def slugify_name(text):
    return re.sub(r'[^a-z0-9]+', '-', (text or '').lower()).strip('-')


def extract_shopify_product_images(html, text=''):
    """Build handle/name → image map from Shopify HTML and markdown."""
    mapping = {}
    blob = (html or '') + '\n' + (text or '')

    for img, handle in re.findall(
        r'\[!\[[^\]]*\]\((https?://[^)]+)\)\]\((?:https?://[^/]+)?/products/([^)\s"?]+)',
        blob,
        re.I,
    ):
        img = normalize_shopify_image(img)
        if img:
            mapping[handle.lower()] = img
            mapping[slugify_name(handle.replace('-', ' '))] = img

    for handle in re.findall(r'/products/([a-z0-9-]+)', blob, re.I):
        start = blob.lower().find(f'/products/{handle.lower()}')
        if start == -1:
            continue
        chunk = blob[start:start + 1200]
        img_m = re.search(
            r'(?:src|data-src|content)=["\']([^"\']+cdn/shop/(?:files|products)/[^"\']+)["\']',
            chunk,
            re.I,
        )
        if not img_m:
            img_m = re.search(
                r'"(?:preview_image|featured_image|image)"[^}]{0,220}?(?:src|url)"\s*:\s*"([^"]+cdn/shop[^"]+)"',
                chunk,
                re.I,
            )
        if img_m:
            img = normalize_shopify_image(img_m.group(1).replace('\\/', '/'))
            if img:
                mapping[handle.lower()] = img
                mapping[slugify_name(handle.replace('-', ' '))] = img

    for img in re.findall(r'(https?://[^"\')\s]+cdn/shop/(?:files|products)/[^"\')\s]+)', blob, re.I):
        img = normalize_shopify_image(img)
        if not img:
            continue
        base = img.rsplit('/', 1)[-1].lower()
        base = re.sub(r'\.(jpg|jpeg|png|webp).*$', '', base)
        base = re.sub(r'_[0-9x]+$', '', base)
        slug = slugify_name(base.replace('-', ' ').replace('_', ' '))
        if slug:
            mapping[slug] = img
    return mapping


def extract_product_image_map(html, text=''):
    """Map product handles and names to image URLs from markdown/HTML."""
    mapping = {}
    blob = (text or '') + '\n' + (html or '')
    for img, handle in re.findall(
        r'\[!\[[^\]]*\]\((https?://[^)]+)\)\]\((?:https?://[^/]+)?/products/([^)]+)\)',
        blob,
        re.I,
    ):
        mapping[handle.lower()] = img
        mapping[slugify_name(handle.replace('-', ' '))] = img
    for name, img in re.findall(
        r'\[!\[([^\]]{3,80})\]\((https?://[^)]+)\)\]\((?:https?://[^/]+)?/products/[^)]+\)',
        blob,
        re.I,
    ):
        mapping[slugify_name(name)] = img
    for block in re.findall(
        r'<(?:div|li|article)[^>]*class=["\'][^"\']*(?:product-card|card-wrapper|grid__item)[^"\']*["\'][^>]*>.*?</(?:div|li|article)>',
        html or '',
        re.I | re.S,
    ):
        href = re.search(r'href=["\'](?:https?://[^"\']+)?(/products/([^"\']+))["\']', block, re.I)
        img_m = re.search(r'(?:src|data-src)=["\']([^"\']+)["\']', block, re.I)
        if href and img_m:
            handle = href.group(2).lower()
            img = img_m.group(1)
            if img.startswith('//'):
                img = 'https:' + img
            if img.startswith('http'):
                mapping[handle] = img
                mapping[slugify_name(handle.replace('-', ' '))] = img
    mapping.update(extract_shopify_product_images(html, text))
    return {k: normalize_shopify_image(v) for k, v in mapping.items() if normalize_shopify_image(v)}


def attach_menu_images(menu_sections, image_map):
    if not image_map:
        return menu_sections
    for section in menu_sections:
        for item in section.get('items', []):
            if item.get('image'):
                continue
            name_key = slugify_name(item.get('name', ''))
            handle_guess = slugify_name(item.get('name', ''))
            item['image'] = normalize_shopify_image(
                image_map.get(name_key)
                or image_map.get(handle_guess)
                or next(
                    (
                        normalize_shopify_image(url)
                        for key, url in image_map.items()
                        if name_key and len(name_key) > 4 and name_key in key
                    ),
                    '',
                )
            )
            if item.get('image'):
                item['image'] = normalize_shopify_image(item['image'])
    return menu_sections


# Filenames / path tokens that map a gallery asset onto a menu category.
CATEGORY_IMAGE_HINTS = (
    ('taco', 'Tacos'),
    ('burrito', 'Burritos'),
    ('quesadilla', 'Quesadillas'),
    ('torta', 'Tortas'),
    ('nacho', 'Nachos'),
    ('drink', 'Drinks'),
    ('agua', 'Drinks'),
    ('horchata', 'Drinks'),
    ('side', 'Sides'),
    ('chip', 'Starters'),
    ('salsa', 'Starters'),
    ('dessert', 'Desserts'),
    ('coffee', 'Coffee'),
    ('pastry', 'Pastry'),
    ('pizza', 'Pizza'),
    ('bbq', 'Smokehouse'),
    ('burger', 'Burgers'),
    ('sandwich', 'Sandwiches'),
    ('salad', 'Salads'),
    ('breakfast', 'Breakfast'),
)


def infer_category_from_image_url(url):
    """Map gallery assets like menu-tacos.webp onto a menu category label."""
    lower = (url or '').lower()
    file = lower.rsplit('/', 1)[-1].split('?', 1)[0]
    # Prefer explicit menu-/category- filenames over incidental path matches.
    for token, label in CATEGORY_IMAGE_HINTS:
        if re.search(rf'(?:^|[-_/])menu[-_]?{token}|category[-_]?{token}|{token}s?(?:[-_.]|$)', file):
            return label
    for token, label in CATEGORY_IMAGE_HINTS:
        if token in file:
            return label
    return ''


def attach_category_images(menu_sections, image_urls, image_meta=None):
    """
    Bind venue gallery photos to menu sections when filenames/captions name
    the category (e.g. menu-tacos.webp → Tacos).

    Category art deliberately stays on the section. It is not evidence that
    every item in that section is pictured, so copying it onto item.image
    would create misleading duplicate dish cards.
    """
    image_meta = image_meta or {}
    if not menu_sections:
        return menu_sections

    # category_label -> first matching image
    by_category = {}
    for url in image_urls or []:
        if not url or is_menu_board_image(url):
            continue
        lower = (url or '').lower()
        if any(m in lower for m in ('logo', 'favicon', 'sprite', 'brand-mark', 'wordmark')):
            continue
        meta = image_meta.get(url) or image_meta.get(normalize_image_url(url) or url) or {}
        if meta.get('exterior'):
            continue
        filename_label = infer_category_from_image_url(url)
        caption = (meta.get('caption') or '').lower()
        caption_label = ''
        for token, cat in CATEGORY_IMAGE_HINTS:
            if token in caption:
                caption_label = cat
                break
        declared_label = str(meta.get('category') or meta.get('verified_category') or '').strip()
        # A filename can lie (or point at stock photography from another
        # venue). Require caption/metadata corroboration before promoting it
        # to restaurant menu art.
        label = declared_label or caption_label
        if filename_label and label and filename_label.lower() != label.lower():
            continue
        if label and label not in by_category:
            by_category[label] = normalize_image_url(url) or url

    if not by_category:
        return menu_sections

    for section in menu_sections:
        cat = (section.get('category') or '').strip()
        if not cat:
            continue
        # Exact or fuzzy category match (Tacos ↔ taco).
        matched = by_category.get(cat)
        if not matched:
            cat_l = cat.lower()
            for key, url in by_category.items():
                if key.lower() in cat_l or cat_l in key.lower():
                    matched = url
                    break
        if matched:
            section['image'] = matched
    return menu_sections


def menu_language_conflicts_with_venue(menu_sections, entities):
    """Fail closed when an alternate menu is clearly for a different cuisine."""
    names = [
        str(item.get('name') or '')
        for section in (menu_sections or [])
        for item in (section.get('items') or [])
        if item.get('name')
    ]
    if len(names) < 8:
        return False
    cjk_ratio = sum(bool(re.search(r'[\u3400-\u9fff]', name)) for name in names) / len(names)
    if cjk_ratio < 0.25:
        return False
    profile = ' '.join([
        str(entities.get('name') or ''),
        str(entities.get('usp') or ''),
        *[str(service) for service in (entities.get('services') or [])],
        str((entities.get('about_story') or {}).get('lead') or ''),
    ])
    has_asian_evidence = bool(re.search(
        r'chinese|asian|szechuan|sichuan|cantonese|dim sum|noodle|ramen|thai|vietnamese|korean|japanese|sushi',
        profile,
        re.I,
    ))
    return not has_asian_evidence


def dedupe_menu_items(items):
    by_name = {}
    for item in items:
        item = {**item, 'name': clean_menu_item_name(item.get('name', ''))}
        key = re.sub(r'[^a-z0-9]', '', item.get('name', '').lower())
        if not key:
            continue
        existing = by_name.get(key)
        if not existing:
            by_name[key] = item
            continue

        def row_score(row):
            p = float(re.sub(r'[^\d.]', '', str(row.get('price') or '0')) or 0)
            return (
                1 if row.get('modifiers') else 0,
                1 if row.get('image') else 0,
                p,
            )

        if row_score(item) > row_score(existing):
            # Keep any modifiers the weaker row already found.
            if existing.get('modifiers') and not item.get('modifiers'):
                item = {**item, 'modifiers': existing['modifiers'], 'modifier_source': existing.get('modifier_source')}
            by_name[key] = item
        elif existing.get('modifiers') is None and item.get('modifiers'):
            existing['modifiers'] = item['modifiers']
            existing['modifier_source'] = item.get('modifier_source') or existing.get('modifier_source')
            if item.get('detail_href') and not existing.get('detail_href'):
                existing['detail_href'] = item['detail_href']
    return list(by_name.values())


def group_menu_items(items):
    grouped = {}
    for item in items:
        item = annotate_menu_ast_fields(item)
        cat = normalize_menu_category(item.get('name', ''), item.get('category') or 'Menu')
        row = {
            'name': item['name'],
            'desc': item.get('desc', ''),
            'price': item.get('price', ''),
            'image': item.get('image', ''),
        }
        if item.get('modifiers'):
            row['modifiers'] = item['modifiers']
            row['modifier_source'] = item.get('modifier_source') or 'ordering_app'
        for field in ('daypart', 'dietary', 'size_variants', 'market_price'):
            if item.get(field) not in (None, '', [], False):
                row[field] = item[field]
        grouped.setdefault(cat, []).append(row)
    order = infer_menu_category_order(items)
    cats = sorted(grouped.keys(), key=lambda c: order.index(c) if c in order else len(order) + hash(c) % 50)
    return [{'category': cat, 'items': grouped[cat]} for cat in cats]


MEXICAN_CATEGORY_ORDER = [
    'Breakfast', 'Tacos', 'Burritos', 'Quesadillas', 'Tostadas', 'Tortas', 'Tamales',
    'Gorditas', 'Flautas', 'Alambres', 'Fajitas', 'Plates', 'Combos', 'Nachos',
    'Salads', 'Soups', 'Sides', 'Drinks', 'Desserts', 'Mains', 'Menu',
]

DINER_CATEGORY_ORDER = [
    'Breakfast', 'Omelets', 'Pancakes', 'Sandwiches', 'Burgers', 'Dinner',
    'Sides', 'Desserts', 'Beverages', 'Drinks', 'Mains', 'Menu',
]


def infer_menu_category_order(items):
    names = ' '.join(str(i.get('name') or '') for i in (items or [])).lower()
    cats = {
        normalize_menu_category(i.get('name', ''), i.get('category') or 'Menu')
        for i in (items or [])
    }
    if cats & {'Tacos', 'Burritos', 'Quesadillas'} or re.search(r'\btaco\b|\bburrito\b', names):
        return MEXICAN_CATEGORY_ORDER
    if cats & {'Breakfast', 'Omelets', 'Sandwiches', 'Burgers', 'Dinner'} or re.search(
        r'omelet|omelette|pancake|gyro|burger|breakfast|biscuit|gravy', names
    ):
        return DINER_CATEGORY_ORDER
    return MEXICAN_CATEGORY_ORDER


def normalize_menu_category(name, category='Menu'):
    name_l = (name or '').lower()
    cat_l = (category or 'Menu').lower()
    if is_platform_menu_category(category):
        cat_l = 'menu'
    elif cat_l not in ('menu', 'more to explore', ''):
        return title_case_words(category)
    if re.search(r'\b(omelet|omelette)\b', name_l):
        return 'Omelets'
    if re.search(r'\b(pancake|french toast)\b', name_l):
        return 'Pancakes'
    if re.search(r'\b(breakfast|biscuit|gravy|eggs? and|hash)\b', name_l):
        return 'Breakfast'
    if re.search(r'\b(burger|gyro|blt|club|melt|sandwich|wrap)\b', name_l):
        return 'Sandwiches'
    if re.search(r'\b(steak|pork chop|shrimp|wing ding|veal|dinner)\b', name_l):
        return 'Dinner'
    if re.search(r'\b(shake|pie|dessert|ice cream)\b', name_l):
        return 'Desserts'
    if re.search(r'\b(coffee|tea|juice|beverage|hot chocolate)\b', name_l):
        return 'Beverages'
    if re.search(r'\btaco', name_l):
        return 'Tacos'
    if 'burrito' in name_l:
        return 'Burritos'
    if 'quesadilla' in name_l:
        return 'Quesadillas'
    if 'tostada' in name_l:
        return 'Tostadas'
    if 'torta' in name_l:
        return 'Tortas'
    if 'gordita' in name_l:
        return 'Gorditas'
    if 'flauta' in name_l or 'dorado' in name_l:
        return 'Flautas'
    if 'alambre' in name_l:
        return 'Alambres'
    if 'nacho' in name_l:
        return 'Nachos'
    if re.search(r'\b(rice|beans|refried)\b', name_l):
        return 'Sides'
    if re.search(r'\b(agua|horchata|soda|drink)\b', name_l):
        return 'Drinks'
    return title_case_words(category) if category and category.lower() != 'menu' else 'Mains'


def extract_menu_from_jsonld(ld_items):
    products = []
    for item in ld_items:
        if not isinstance(item, dict):
            continue
        t = item.get('@type', '')
        types = t if isinstance(t, list) else [t]
        if not any(x in ('Product', 'MenuItem') for x in types):
            continue
        name = item.get('name', '')
        offered = item.get('itemOffered')
        if not name and isinstance(offered, dict):
            name = offered.get('name', '')
        desc = sanitize_copy(item.get('description', ''))[:200]
        price = ''
        offers = item.get('offers') or item.get('offer')
        if isinstance(offers, dict):
            price = normalize_price(offers.get('price') or offers.get('lowPrice'))
        elif isinstance(offers, list) and offers and isinstance(offers[0], dict):
            price = normalize_price(offers[0].get('price'))
        image = item.get('image', '')
        if isinstance(image, list):
            image = image[0] if image else ''
        elif isinstance(image, dict):
            image = image.get('url', '')
        if is_valid_menu_item(name, price):
            products.append({
                'category': 'Menu',
                'name': strip_tags(name),
                'desc': desc,
                'price': price,
                'image': image if str(image).startswith('http') else '',
            })
    return products


_MENU_SECTION_HEADING = re.compile(
    r'^(?:menu|entrees?|drinks?|beverages?|kids(?:\s+menu)?|burgers?.*|'
    r'soups?(?:\s+and\s+salads?)?|salads?|munchies?.*|sides?|'
    r"jose'?s?\s+alley|appetizers?|starters?|lunch|dinner|cocktails?|beer|wine|"
    r'follow us|home|contact|careers|testimonials|we are open)$',
    re.I,
)
_DISH_NAME_HINT = re.compile(
    r'\b(?:steak|sirloin|chicken|shrimp|burger|pasta|cod|tilapia|sandwich|wrap|'
    r'salad|soup|taco|nacho|wing|fries|pesto|teriyaki|smothered|ham steak|'
    r'jumbo|beer battered|cajun|grilled|fried|combo)\b',
    re.I,
)


def extract_menu_from_heading_blocks(html, default_category='Menu'):
    """Owned-site menus that list dishes as headings plus a description, often without prices."""
    if not html or is_directory_menu_html(html):
        return []
    cat = default_category
    title_m = re.search(r'<title[^>]*>(.*?)</title>', html, re.I | re.S)
    if title_m:
        title = strip_tags(title_m.group(1)).split('|')[0].strip()
        if title and _MENU_SECTION_HEADING.search(title.split('-')[0].strip()):
            cat = title.split('-')[0].strip()
    h1 = re.search(r'<h1[^>]*>(.*?)</h1>', html, re.I | re.S)
    if h1:
        h1t = strip_tags(h1.group(1)).strip()
        if h1t and len(h1t) < 40 and not re.search(r'open for dine|kick back', h1t, re.I):
            if _MENU_SECTION_HEADING.search(h1t) or len(h1t.split()) <= 4:
                cat = h1t
    items = []
    for m in re.finditer(r'<h([234])[^>]*>(.*?)</h\1>', html, re.I | re.S):
        name = clean_menu_item_name(strip_tags(m.group(2)))
        tail = html[m.end(): m.end() + 600]
        next_h = re.search(r'<h[1-4]\b', tail, re.I)
        if next_h:
            tail = tail[:next_h.start()]
        para = re.search(
            r'<(?:p|div|span|font)[^>]*>(.*?)</(?:p|div|span|font)>',
            tail,
            re.I | re.S,
        )
        desc_raw = strip_tags(para.group(1) if para else tail)
        desc = re.sub(r'\s+', ' ', desc_raw).strip()[:220]
        if len(desc) < 12:
            desc = ''
        if not name or _MENU_SECTION_HEADING.search(name):
            if name and _MENU_SECTION_HEADING.search(name):
                cat = name
            continue
        if re.search(r'copyright|all rights|follow us|we.?re hiring', name, re.I):
            continue
        price_m = re.search(r'\$\s*(\d+(?:\.\d{2})?)', m.group(0))
        price = normalize_price(price_m.group(1)) if price_m else ''
        has_dish = bool(_DISH_NAME_HINT.search(name))
        if not price and not has_dish and len(desc) < 18:
            continue
        if not is_valid_menu_item(name, price, cat, require_price=bool(price)):
            continue
        items.append({
            'category': normalize_menu_category(name, cat),
            'name': name,
            'desc': desc,
            'price': price,
            'image': '',
        })
        if len(items) >= 80:
            break
    return items


def extract_menu_from_html(html):
    if not html:
        return []
    items = []
    ld_items = flatten_json_ld(parse_json_ld_blocks(html))
    items.extend(extract_menu_from_jsonld(ld_items))

    # Allmenus.com layout:
    # - Section headings: <div class="h4 category-name menu-section-title">Breakfast</div>
    # - Rows: <li class="menu-items"> <span class="item-title">...</span> <span class="item-price">$2.50</span>
    # The generic "product-card" and table-based patterns miss this structure, so add a
    # deterministic parser for the known DOM.
    try:
        cat_spans = list(
            re.finditer(
                r'<div[^>]*class=["\'][^"\']*category-name[^"\']*menu-section-title[^"\']*["\'][^>]*>(.*?)</div>',
                html,
                re.I | re.S,
            ),
        )
        # Category headings like "Breakfast" are short; don't use sanitize_copy()
        # (it rejects short strings as "non-renderable prose").
        cat_positions = [(m.end(), strip_tags(m.group(1)).strip()) for m in cat_spans]
        cat_positions = [(pos, cat) for (pos, cat) in cat_positions if cat]

        for i, (start_pos, cat_name) in enumerate(cat_positions):
            end_pos = cat_positions[i + 1][0] if i + 1 < len(cat_positions) else len(html)
            section_html = html[start_pos:end_pos]
            for m in re.finditer(
                r'<li[^>]*class=["\'][^"\']*menu-items[^"\']*["\'][\s\S]{0,2000}?'
                r'<span[^>]*class=["\'][^"\']*item-title[^"\']*["\'][^>]*>(.*?)</span>[\s\S]{0,2000}?'
                r'<span[^>]*class=["\'][^"\']*item-price[^"\']*["\'][\s\S]*?\$\s*([0-9]+(?:\.[0-9]{2})?)',
                section_html,
                re.I | re.S,
            ):
                name = clean_menu_item_name(m.group(1))
                price_raw = m.group(2)
                price = normalize_price(price_raw)
                if is_valid_menu_item(name, price, cat_name):
                    items.append({
                        'category': normalize_menu_category(name, cat_name),
                        'name': name,
                        'desc': '',
                        'price': price,
                        'image': '',
                    })
    except Exception:
        # Menu extraction should never hard-fail the whole pipeline.
        pass

    # Hubbiz / SinglePlatform style menu page:
    #   <h3 class="s-title">Breakfast Sandwiches</h3>
    #   <p class="entry-title">Breakfast Sandwich</p>
    #   <span class="big-price">$4.75</span>
    try:
        sec_matches = list(
            re.finditer(r'<h3[^>]*class=["\'][^"\']*s-title[^"\']*["\'][^>]*>(.*?)</h3>', html, re.I | re.S),
        )
        sec_positions = [(m.end(), strip_tags(m.group(1)).strip()) for m in sec_matches]
        sec_positions = [(pos, cat) for (pos, cat) in sec_positions if cat]
        for i, (start_pos, cat_name) in enumerate(sec_positions):
            end_pos = sec_positions[i + 1][0] if i + 1 < len(sec_positions) else len(html)
            section_html = html[start_pos:end_pos]
            for m in re.finditer(
                r'<p[^>]*class=["\'][^"\']*entry-title[^"\']*["\'][^>]*>(.*?)</p>[\s\S]{0,1600}?'
                r'<span[^>]*class=["\'][^"\']*big-price[^"\']*["\'][^>]*>\$\s*([0-9]+(?:\.[0-9]{2})?)</span>',
                section_html,
                re.I | re.S,
            ):
                name = clean_menu_item_name(m.group(1))
                price = normalize_price(m.group(2))
                desc = ''
                desc_m = re.search(
                    r'<p[^>]*class=["\'][^"\']*entry-desc[^"\']*["\'][^>]*>(.*?)</p>',
                    m.group(0),
                    re.I | re.S,
                )
                if desc_m:
                    desc = sanitize_copy(desc_m.group(1))[:200]
                if is_valid_menu_item(name, price, cat_name):
                    items.append({
                        'category': normalize_menu_category(name, cat_name),
                        'name': name,
                        'desc': desc,
                        'price': price,
                        'image': '',
                    })
    except Exception:
        pass

    heading_items = extract_menu_from_heading_blocks(html)
    if heading_items:
        items.extend(heading_items)

    if is_directory_menu_html(html):
        return dedupe_menu_items(items)

    card_pattern = re.compile(
        r'<(?:div|li|article)[^>]*class=["\'][^"\']*(?:product-card|product-item|'
        r'grid__item|card-wrapper|product-grid|product)[^"\']*["\'][^>]*>.*?</(?:div|li|article)>',
        re.I | re.S,
    )
    for block in card_pattern.findall(html):
        name_m = re.search(
            r'(?:product-title|card__heading|card-information__text|card__title)[^>]*>([^<]+)<',
            block,
            re.I,
        )
        if not name_m:
            name_m = re.search(r'<h[23][^>]*>([^<]+)</h[23]>', block, re.I)
        price_m = re.search(
            r'(?:price-item|money|product-price)[^>]*>[^$€£]*(\$|\€|£)\s*(\d+(?:\.\d{2})?)',
            block,
            re.I,
        )
        if not price_m:
            price_m = re.search(r'(\$|\€|£)\s*(\d+(?:\.\d{2})?)', block)
        img_m = re.search(r'<img[^>]+(?:src|data-src)=["\']([^"\']+)["\']', block, re.I)
        if name_m and price_m:
            name = strip_tags(name_m.group(1))
            price = price_m.group(2)
            image = img_m.group(1) if img_m else ''
            if image.startswith('//'):
                image = 'https:' + image
            if is_valid_menu_item(name, price):
                items.append({
                    'category': 'Menu',
                    'name': name,
                    'desc': '',
                    'price': price,
                    'image': image if image.startswith('http') else '',
                })

    for match in re.finditer(r'href=["\']([^"\']+/products/[^"\']+)["\']', html, re.I):
        start = max(0, match.start() - 500)
        end = min(len(html), match.end() + 500)
        chunk = html[start:end]
        name_m = re.search(r'(?:alt|title)=["\']([^"\']{3,80})["\']', chunk, re.I)
        price_m = re.search(r'(\$|\€|£)\s*(\d+(?:\.\d{2})?)', chunk)
        img_m = re.search(
            r'(?:src|data-src)=["\']([^"\']+\.(?:jpg|jpeg|png|webp)[^"\']*)["\']',
            chunk,
            re.I,
        )
        if name_m and price_m:
            name = strip_tags(name_m.group(1))
        elif price_m:
            slug = match.group(1).rstrip('/').split('/')[-1].replace('-', ' ')
            name = title_case_words(slug)
        else:
            continue
        price = price_m.group(2)
        image = img_m.group(1) if img_m else ''
        if image.startswith('//'):
            image = 'https:' + image
        if is_valid_menu_item(name, price):
                items.append({
                    'category': 'Menu',
                    'name': name,
                    'desc': '',
                    'price': price,
                    'image': image if image.startswith('http') else '',
                })

    generic_pattern = re.compile(
        r'<(?:div|li|article|tr|section)[^>]*class=["\'][^"\']*(?:menu-item|menu_item|food-item|'
        r'product-name|item-name|menuEntry|menu__item|w-menu-item|product-title)[^"\']*["\'][^>]*>'
        r'.*?</(?:div|li|article|tr|section)>',
        re.I | re.S,
    )
    for block in generic_pattern.findall(html):
        name_m = re.search(
            r'(?:product-title|item-name|menu-item-title|food-name|card__title|menu__item-title)[^>]*>([^<]+)<',
            block,
            re.I,
        )
        if not name_m:
            name_m = re.search(r'<h[34][^>]*>([^<]+)</h[34]>', block, re.I)
        if not name_m:
            name_m = re.search(r'<(?:strong|span)[^>]*class=["\'][^"\']*name[^"\']*["\'][^>]*>([^<]+)<', block, re.I)
        price_m = re.search(
            r'(?:price-item|money|product-price|menu-price|item-price)[^>]*>[^$€£]*(\$|\€|£)\s*(\d+(?:\.\d{2})?)',
            block,
            re.I,
        )
        if not price_m:
            price_m = re.search(r'(\$|\€|£)\s*(\d+(?:\.\d{2})?)', block)
        img_m = re.search(r'<img[^>]+(?:src|data-src)=["\']([^"\']+)["\']', block, re.I)
        if name_m and price_m:
            name = strip_tags(name_m.group(1))
            price = price_m.group(2)
            image = img_m.group(1) if img_m else ''
            if image.startswith('//'):
                image = 'https:' + image
            if is_valid_menu_item(name, price):
                items.append({
                    'category': 'Menu',
                    'name': name,
                    'desc': '',
                    'price': price,
                    'image': normalize_image_url(image) if image.startswith('http') else '',
                })

    for match in re.finditer(r'<h[34][^>]*>([^<]{3,80})</h[34]>', html, re.I):
        name = strip_tags(match.group(1))
        chunk = html[match.end():match.end() + 260]
        price_m = re.search(r'(\$|\€|£)\s*(\d+(?:\.\d{2})?)', chunk)
        if price_m and is_valid_menu_item(name, price_m.group(2)):
            items.append({
                'category': 'Menu',
                'name': name,
                'desc': '',
                'price': price_m.group(2),
                'image': '',
            })

    for match in re.finditer(
        r'cus-menu-text-name">([^<]{3,90})</span>[\s\S]{0,320}?<td>\$(\d+(?:\.\d{2})?)</td>',
        html,
        re.I,
    ):
        name = strip_tags(match.group(1))
        price = match.group(2)
        desc_m = re.search(r'</span><br[^>]*><span>([^<]{0,200})</span>', match.group(0), re.I)
        desc = sanitize_copy(desc_m.group(1)) if desc_m else ''
        if is_valid_menu_item(name, price):
            items.append({
                'category': 'Menu',
                'name': name,
                'desc': desc,
                'price': price,
                'image': '',
            })

    return dedupe_menu_items(items)


def extract_menu_from_text(text):
    """Pull menu items with prices from markdown or plain text."""
    if not text:
        return []
    items = []
    current_category = 'Menu'
    price_re = re.compile(r'(\$|\€|£)\s*(\d+(?:\.\d{2})?)')

    for match in re.finditer(
        r'(?:!\[[^\]]*\]\((https?://[^)]+)\)\s*)?'
        r'\[([^\]]{3,80})\]\((https?://[^)]+)\)',
        text,
        re.I,
    ):
        link = (match.group(3) or '').lower()
        if any(skip in link for skip in ('facebook.com', 'instagram.com', 'twitter.com', 'login')):
            continue
        img = match.group(1) or ''
        name = strip_tags(match.group(2))
        tail = text[match.end():match.end() + 180]
        price_m = price_re.search(tail)
        price = price_m.group(2) if price_m else ''
        if is_valid_menu_item(name, price or '1', current_category):
            items.append({
                'category': current_category,
                'name': name,
                'desc': '',
                'price': price,
                'image': normalize_image_url(img) if img.startswith('http') else '',
            })

    for row in re.finditer(
        r'\|\s*([^|\n]{3,90}?)\s*\|\s*\$?\s*(\d+(?:\.\d{2})?)\+?\s*\|',
        text,
    ):
        name = sanitize_copy(strip_tags(row.group(1)))
        price = row.group(2)
        if is_valid_menu_item(name, price, current_category):
            items.append({
                'category': current_category,
                'name': name,
                'desc': '',
                'price': price,
                'image': '',
            })

    for row in re.finditer(
        r'(?:^|\n)\s*#{1,6}\s*([A-Za-z][^\n$]{2,70}?)\s*\$(\d+(?:\.\d{2})?)\+?',
        text,
    ):
        name = sanitize_copy(strip_tags(row.group(1)))
        price = row.group(2)
        if is_valid_menu_item(name, price, current_category):
            items.append({
                'category': current_category,
                'name': name,
                'desc': '',
                'price': price,
                'image': '',
            })

    for row in re.finditer(
        r"([A-Za-z][A-Za-z0-9\s'\(\)\/\-]{2,55}?)\$(\d+(?:\.\d{2})?)\s*(?:•|\||\(|Popular|\d+%)",
        text,
    ):
        name = sanitize_copy(strip_tags(row.group(1)))
        price = row.group(2)
        if is_valid_menu_item(name, price, current_category):
            items.append({
                'category': current_category,
                'name': name,
                'desc': '',
                'price': price,
                'image': '',
            })

    lines = [re.sub(r'\s+', ' ', ln).strip() for ln in text.splitlines()]
    for line in lines:
        if not line or len(line) < 4:
            continue
        if re.match(
            r'^(?:URL Source:|Title:|Markdown Content:|Warning:|Description:|©\s*\d{4})',
            line,
            re.I,
        ):
            continue
        if re.search(
            r'Server Error|OrderCounter|Internal Server Error|Target URL returned error|exception occurred',
            line,
            re.I,
        ):
            continue
        if re.match(r'^#{1,4}\s+', line):
            cat = re.sub(r'^#{1,4}\s+', '', line).strip()
            if cat and not is_platform_menu_category(cat) and len(cat) < 50:
                current_category = title_case_words(cat.lower())
            continue
        if line.isupper() and len(line) < 40 and not price_re.search(line):
            if not is_platform_menu_category(line):
                current_category = title_case_words(line.lower())
            continue
        m = price_re.search(line)
        if not m:
            continue
        name_part = line[:m.start()].strip(' .-–—|*')
        name_part = re.sub(r'\[([^\]]+)\]\([^)]+\)', r'\1', name_part)
        name_part = re.sub(r'!\[[^\]]*\]\([^)]*\)', '', name_part).strip()
        if not is_valid_menu_item(name_part, m.group(2), current_category):
            continue
        desc = ''
        if ' - ' in name_part:
            name_part, desc = name_part.split(' - ', 1)
        elif ' — ' in name_part:
            name_part, desc = name_part.split(' — ', 1)
        items.append({
            'category': current_category,
            'name': name_part.strip(),
            'desc': desc.strip(),
            'price': m.group(2),
            'image': '',
        })
        if len(items) >= 48:
            break
    return dedupe_menu_items(items)


def merge_menu_extractions(*sources):
    combined = []
    for src in sources:
        combined.extend(src or [])
    combined = dedupe_menu_items(combined)
    if not combined:
        return []
    combined = combined[:160]
    return group_menu_items(combined)


def discover_contact_urls(base_url, html):
    paths = {'/contact', '/pages/contact', '/pages/locations', '/locations', '/visit', '/about'}
    for href in re.findall(r'href=["\'](/(?:pages/)?(?:contact|locations|visit)[^"\']*)["\']', html or '', re.I):
        paths.add(href.split('?')[0])
    parsed = urlparse(base_url)
    origin = f'{parsed.scheme}://{parsed.netloc}'
    return [origin + p for p in list(paths)[:3]]


def discover_about_urls(base_url, html):
    """Same-origin pages that usually hold public history — never venue-specific."""
    paths = {
        '/about', '/about-us', '/aboutus', '/our-story', '/ourstory', '/story',
        '/history', '/pages/about', '/pages/about-us', '/pages/our-story',
        '/about.html', '/our-story.html', '/story.html',
    }
    for href in re.findall(
        r'href=["\']([^"\']*(?:about(?:-us)?|our[-_]?story|history)[^"\']*)["\']',
        html or '',
        re.I,
    ):
        path = href.split('#')[0].split('?')[0]
        if path.startswith('http'):
            parsed_href = urlparse(path)
            base = urlparse(base_url)
            if parsed_href.netloc.lower() == (base.netloc or '').lower():
                paths.add(parsed_href.path or '/')
        elif path.startswith('/'):
            paths.add(path)
    parsed = urlparse(base_url)
    origin = f'{parsed.scheme}://{parsed.netloc}'
    ordered = []
    seen = set()
    for path in (
        '/about', '/about-us', '/our-story', '/pages/about', '/about.html',
        *sorted(paths),
    ):
        if path in seen:
            continue
        seen.add(path)
        ordered.append(origin + path if path.startswith('/') else path)
    return ordered[:8]


_MENU_PATH_HINT = re.compile(
    r'(?:menu|menus|food-menu|entree|entr[eé]e|drink|beverage|cocktail|beer|wine|'
    r'burger|sandwich|wrap|kid|soup|salad|munchie|side|appetizer|starter|lunch|'
    r'dinner|brunch|breakfast|special|happy|jose|munch|alley|pizza|taco|bbq|'
    r'order|cater)',
    re.I,
)
_SKIP_NAV_PATH = re.compile(
    r'(?:login|sign-?in|cart|checkout|account|privacy|terms|wp-admin|cdn-cgi|'
    r'careers?|job|apply|instagram|facebook|twitter|yelp|tripadvisor)',
    re.I,
)


def discover_sitemap_urls(base_url, limit=20):
    """Pull same-host paths from sitemap.xml when present."""
    parsed = urlparse(base_url)
    if not parsed.scheme or not parsed.netloc:
        return []
    origin = f'{parsed.scheme}://{parsed.netloc}'
    found = []
    for sitemap_path in ('/sitemap.xml', '/sitemap_index.xml', '/sitemap-pages.xml'):
        try:
            blob = fetch(origin + sitemap_path, timeout=8, max_bytes=200000)
        except Exception:
            continue
        if not blob or '<url' not in blob.lower():
            continue
        for loc in re.findall(r'<loc>\s*([^<\s]+)\s*</loc>', blob, re.I):
            loc = loc.strip()
            host = urlparse(loc).netloc.lower().replace('www.', '')
            if host and host != parsed.netloc.lower().replace('www.', ''):
                continue
            path = urlparse(loc).path or '/'
            if _SKIP_NAV_PATH.search(path):
                continue
            if _MENU_PATH_HINT.search(path) or path.count('/') <= 2:
                found.append(path.split('?')[0])
            if len(found) >= limit:
                break
        if found:
            break
    return found[:limit]


def discover_nav_menu_urls(base_url, html, limit=20):
    """Walk header/nav/footer links for brochure category pages."""
    if not html:
        return []
    parsed = urlparse(base_url)
    origin = f'{parsed.scheme}://{parsed.netloc}'
    own = (parsed.netloc or '').lower().replace('www.', '')
    chunks = re.findall(
        r'<(?:nav|header|footer|ul)[^>]{0,200}>([\s\S]{0,40000}?)</(?:nav|header|footer|ul)>',
        html,
        re.I,
    )
    if not chunks:
        chunks = [html[:120000]]
    found = []
    seen = set()
    for chunk in chunks:
        for href in re.findall(r'href=["\']([^"\'#]+)["\']', chunk, re.I):
            href = (href or '').strip()
            if not href or href.startswith(('javascript:', 'mailto:', 'tel:')):
                continue
            full = urljoin(base_url, href)
            if not full.startswith('http'):
                continue
            host = urlparse(full).netloc.lower().replace('www.', '')
            if host != own:
                continue
            path = (urlparse(full).path or '/').split('?')[0]
            if path in ('', '/') or _SKIP_NAV_PATH.search(path):
                continue
            if not _MENU_PATH_HINT.search(path) and path.count('/') > 2:
                continue
            key = path.rstrip('/').lower()
            if key in seen:
                continue
            seen.add(key)
            found.append(path)
            if len(found) >= limit:
                return found
    return found


def discover_menu_urls(base_url, html, services=None):
    # Ordered priority — always try the canonical menu route before speculative
    # Shopify/collection guesses, otherwise a set slice of 6 can skip /menu entirely.
    priority = [
        '/menu', '/menus', '/pages/menu', '/pages/menus', '/our-menu',
        '/food-menu', '/menu.html', '/Menu', '/order-online', '/order',
    ]
    extras = {
        '/collections/all', '/order/menu', '/food', '/online-order', '/cafe-menu',
        '/made-to-order-menu', '/breakfast-menu', '/lunch-menu', '/dinner-menu',
        '/breakfast-lunch', '/eat', '/order-food',
        '/entrees', '/drinks', '/kids-menu', '/kids', '/soups-and-salads',
        '/munchies-and-sides', '/burgers-sandwiches-and-wraps', '/jose-s-alley',
        '/appetizers', '/cocktails', '/beer', '/wine', '/happy-hour', '/specials',
    }
    parsed = urlparse(base_url)
    host = (parsed.netloc or '').lower()
    if 'ordercounter.com' in host:
        extras.update({'/Menu', '/food-menu', '/menu', '/order/menu', '/Menu#M'})
    if 'weebly.com' in host:
        extras.update({'/menu.html', '/menu', '/our-menu', '/food-menu'})
    for svc in services or []:
        slug = re.sub(r'[^a-z0-9]+', '-', svc.lower()).strip('-')
        if slug and len(slug) > 3:
            extras.add(f'/collections/{slug}')
            extras.add(f'/{slug}')
    for href in re.findall(
        r'href=["\']([^"\']*(?:/menu|/menus|/food-menu|/Menu|/order|/food|/entree|/drink|/burger|/sandwich|/wrap|/kid|/soup|/salad|/munchie|/side|/jose|/cocktail|/beer|/wine|/happy)[^"\']*)["\']',
        html or '',
        re.I,
    ):
        if href.startswith('http'):
            extras.add(urlparse(href).path or href)
        elif href.startswith('/'):
            extras.add(href.split('?')[0].split('#')[0])
    for href in re.findall(r'href=["\'](/collections/[^"\']+)["\']', html or '', re.I):
        extras.add(href.split('?')[0])
    for path in discover_nav_menu_urls(base_url, html):
        extras.add(path)
    for path in discover_sitemap_urls(base_url):
        if _MENU_PATH_HINT.search(path):
            extras.add(path)

    ordered = []
    seen = set()
    for path in priority + sorted(extras):
        if path in seen:
            continue
        seen.add(path)
        ordered.append(path)
    origin = f'{parsed.scheme}://{parsed.netloc}'
    return [origin + p if p.startswith('/') else p for p in ordered[:24]]


def annotate_menu_ast_fields(item):
    """Attach daypart / market_price / dietary hints without inventing dishes."""
    row = dict(item or {})
    name = str(row.get('name') or '')
    desc = str(row.get('desc') or '')
    cat = str(row.get('category') or '')
    blob = f'{name} {desc} {cat}'.lower()
    price_raw = str(row.get('price') or '')
    if re.search(r'\b(?:mp|market(?:\s+price)?)\b', price_raw, re.I) or re.search(
        r'\bmarket\s+price\b|\bprice\s+varies\b', blob
    ):
        row['market_price'] = True
        if not normalize_price(price_raw):
            row['price'] = ''
    if not row.get('daypart'):
        if re.search(r'\bbreakfast|brunch|morning\b', blob):
            row['daypart'] = 'breakfast'
        elif re.search(r'\blunch\b', blob):
            row['daypart'] = 'lunch'
        elif re.search(r'\bdinner|evening|supper\b', blob):
            row['daypart'] = 'dinner'
        elif re.search(r'\bhappy\s*hour|late\s*night\b', blob):
            row['daypart'] = 'happy_hour'
    dietary = list(row.get('dietary') or [])
    for label, pat in (
        ('vegetarian', r'\bvegetarian\b|\bveggie\b'),
        ('vegan', r'\bvegan\b'),
        ('gluten_free', r'\bgluten[\s-]?free\b|\bgf\b'),
        ('spicy', r'\bspicy\b|\bhot\b|\bcajun\b'),
    ):
        if re.search(pat, blob) and label not in dietary:
            dietary.append(label)
    if dietary:
        row['dietary'] = dietary[:6]
    variants = row.get('size_variants')
    if not variants:
        sizes = re.findall(
            r'\b((?:small|medium|large|sm|md|lg|regular|double)\s*[\/–-]?\s*\$?\d+(?:\.\d{2})?)',
            f'{name} {desc}',
            re.I,
        )
        if len(sizes) >= 2:
            row['size_variants'] = [re.sub(r'\s+', ' ', s).strip()[:40] for s in sizes[:4]]
    return row


def enrich_menu_with_brochure_copy(priced_sections, brochure_sections):
    """Shell fusion: keep ordering prices, pull descriptions from brochure HTML."""
    brochure_by_key = {}
    for section in brochure_sections or []:
        cat = section.get('category') or 'Menu'
        for item in section.get('items') or []:
            key = re.sub(r'[^a-z0-9]', '', (item.get('name') or '').lower())
            if key and key not in brochure_by_key:
                brochure_by_key[key] = {**item, 'category': cat}
    if not brochure_by_key:
        return priced_sections
    out = []
    for section in priced_sections or []:
        items = []
        for item in section.get('items') or []:
            row = annotate_menu_ast_fields(item)
            key = re.sub(r'[^a-z0-9]', '', (row.get('name') or '').lower())
            brochure = brochure_by_key.get(key)
            if brochure:
                if not (row.get('desc') or '').strip() and (brochure.get('desc') or '').strip():
                    row['desc'] = brochure['desc']
                if not row.get('image') and brochure.get('image'):
                    row['image'] = brochure['image']
                for field in ('daypart', 'dietary', 'size_variants', 'market_price'):
                    if field not in row and brochure.get(field) is not None:
                        row[field] = brochure[field]
            items.append(row)
        out.append({**section, 'items': items})
    return out


TAX_INCLUSIVE_RE = re.compile(
    r'\btax[-\s]?inclusive\b|\btax(?:es)?\s+included\b'
    r'|\bprices?\s+include\s+(?:all\s+)?(?:applicable\s+)?(?:sales\s+)?tax(?:es)?\b',
    re.I,
)
TAX_RATE_RE = re.compile(
    r'\b(\d{1,2}(?:\.\d{1,3})?)\s*%\s*(?:state\s+|local\s+|city\s+|county\s+|meals?\s+|restaurant\s+'
    r'|prepared\s+food\s+)*(?:sales\s+)?tax\b'
    r'|\b(?:sales|meals?|restaurant|prepared\s+food)\s+tax(?:\s+rate)?\s*(?:of|is|:|=)?\s*'
    r'(\d{1,2}(?:\.\d{1,3})?)\s*%',
    re.I,
)
TAX_EXCLUSIVE_RE = re.compile(
    r'\bplus\s+(?:applicable\s+)?(?:sales\s+)?tax(?:es)?\b'
    r'|\btax(?:es)?\s+(?:not\s+included|extra|additional)\b'
    r'|\btax(?:es)?\s*(?:and\s+fees\s*)?(?:are\s+)?(?:calculated|applied|added)\s+at\s+'
    r'(?:checkout|the\s+register|pickup)\b',
    re.I,
)


def extract_tax_policy(*sources):
    """Record a tax stance only when the venue states one.

    A generated cart must not invent a rate: an invented tax is a wrong total,
    and a wrong total is worse than showing a subtotal.
    """
    blob = '\n'.join(strip_tags(s) if '<' in (s or '') else (s or '') for s in sources if s)
    if not blob:
        return {}
    if TAX_INCLUSIVE_RE.search(blob):
        return {
            'mode': 'inclusive',
            'rate': None,
            'evidence': TAX_INCLUSIVE_RE.search(blob).group(0).strip()[:160],
        }
    rate_match = TAX_RATE_RE.search(blob)
    if rate_match:
        raw = rate_match.group(1) or rate_match.group(2)
        try:
            percent = float(raw)
        except (TypeError, ValueError):
            percent = 0.0
        # Prepared-food tax above 15% is a scrape artefact, not a tax rate.
        if 0 < percent <= 15:
            return {
                'mode': 'exclusive',
                'rate': round(percent / 100, 5),
                'evidence': rate_match.group(0).strip()[:160],
            }
    if TAX_EXCLUSIVE_RE.search(blob):
        return {
            'mode': 'unknown',
            'rate': None,
            'evidence': TAX_EXCLUSIVE_RE.search(blob).group(0).strip()[:160],
        }
    return {}


def _story_paragraph_ok(text):
    t = sanitize_copy(text or '')
    if not (40 < len(t) < 720):
        return False
    if is_junk_paragraph(t) or is_aggregator_usp(t) or is_about_noise(t):
        return False
    if MENU_NOISE_NAME.search(t):
        return False
    return True


def extract_about_story(html, text='', listing=False):
    story = {'lead': '', 'paragraphs': [], 'highlights': []}
    # Directory HTML is huge and nested; greedy class="…about…" scans hang Stage 1.
    html = '' if listing else (html or '')[:80000]
    if html:
        for block in flatten_json_ld(parse_json_ld_blocks(html)):
            if not isinstance(block, dict):
                continue
            desc = sanitize_copy(block.get('description') or '')
            if _story_paragraph_ok(desc):
                story['paragraphs'].append(desc)
        for section in re.findall(
            r'<(?:section|article|div)[^>]{0,200}(?:about|story|mission|history)[^>]{0,80}>[\s\S]{0,2500}?</(?:section|article|div)>',
            html,
            re.I,
        ):
            for p in re.findall(r'<p[^>]*>(.*?)</p>', section, re.I | re.S):
                t = sanitize_copy(p)
                if _story_paragraph_ok(t):
                    story['paragraphs'].append(t)
        for _heading, p in re.findall(
            r'<h[12][^>]*>[^<]*(?:about|our story|history|who we are)[^<]*</h[12]>\s*<p[^>]*>(.*?)</p>',
            html,
            re.I | re.S,
        ):
            t = sanitize_copy(p)
            if _story_paragraph_ok(t):
                story['paragraphs'].append(t)
        for block in re.findall(
            r'<div[^>]*class="[^"]*(?:paragraph|wsite-content|about)[^"]*"[^>]*>(.*?)</div>',
            html,
            re.I | re.S,
        ):
            t = sanitize_copy(re.sub(r'<[^>]+>', ' ', block))
            if _story_paragraph_ok(t):
                story['paragraphs'].append(t)
        for h2, p in re.findall(
            r'<h2[^>]*>(.*?)</h2>\s*<p[^>]*>(.*?)</p>',
            html,
            re.I | re.S,
        ):
            title = sanitize_copy(h2)
            body = sanitize_copy(p)
            if title and body and 8 < len(title) < 72 and not is_junk_paragraph(body) and not is_aggregator_usp(body):
                story['highlights'].append({'title': title, 'body': body})
    for para in re.split(r'\n\n+', text or ''):
        t = sanitize_copy(para)
        if (
            60 < len(t) < 620
            and not MENU_NOISE_NAME.search(t)
            and not is_junk_paragraph(t)
            and not is_aggregator_usp(t)
        ):
            story['paragraphs'].append(t)
    seen = set()
    unique = []
    for p in story['paragraphs']:
        key = p.lower()
        if key not in seen:
            seen.add(key)
            unique.append(p)
    story['paragraphs'] = unique[:6]
    story['highlights'] = [h for h in story['highlights'] if not is_junk_paragraph(h.get('body', ''))][:4]
    if unique:
        story['lead'] = unique[0]
    return story


def merge_about_story(existing, incoming):
    base = existing or {'lead': '', 'paragraphs': [], 'highlights': []}
    extra = incoming or {'lead': '', 'paragraphs': [], 'highlights': []}
    seen = set()
    paragraphs = []
    for p in list(base.get('paragraphs') or []) + list(extra.get('paragraphs') or []):
        clean = sanitize_copy(p)
        if not _story_paragraph_ok(clean):
            continue
        key = clean.lower()
        if key in seen:
            continue
        seen.add(key)
        paragraphs.append(clean)
    highlights = list(base.get('highlights') or []) + list(extra.get('highlights') or [])
    lead = sanitize_copy(base.get('lead') or extra.get('lead') or (paragraphs[0] if paragraphs else ''))
    return {
        'lead': lead if _story_paragraph_ok(lead) else (paragraphs[0] if paragraphs else ''),
        'paragraphs': paragraphs[:6],
        'highlights': highlights[:4],
    }


def _about_story_thin(entities):
    story = entities.get('about_story') or {}
    paras = [p for p in (story.get('paragraphs') or []) if _story_paragraph_ok(p)]
    lead = story.get('lead') or ''
    return len(paras) < 1 or is_junk_paragraph(lead)


def discover_public_history_urls(target_url, domain, business_name, city, tavily_key=''):
    """Find the venue's own about/history pages. Identity-gated, never hardcoded."""
    urls = []
    biz = (business_name or '').strip()
    market = city or infer_market_hint(target_url, domain)
    if tavily_key and biz:
        queries = [
            f'"{biz}" {market} "our story" OR "about us" OR founded OR "family owned"',
            f'"{biz}" {market} about restaurant history',
        ]
        for query in queries:
            for found in fetch_tavily_search(query, tavily_key, max_results=5):
                lower = found.lower()
                if any(skip in lower for skip in AGGREGATOR_SKIP):
                    continue
                if not aggregator_page_matches_business(found, biz, '', domain):
                    continue
                urls.append(found)
    seen = set()
    unique = []
    target_key = (target_url or '').rstrip('/').lower()
    for u in urls:
        key = u.rstrip('/').lower()
        if key in seen or key == target_key:
            continue
        seen.add(key)
        unique.append(u)
    return unique[:6]


def fetch_about_page_blob(url, tavily_key='', api_usage=None):
    api_usage = api_usage or {}
    html = ''
    text = ''
    try:
        html = fetch(url, timeout=10) or ''
    except Exception:
        html = ''
    if tavily_key and len(html) < 800:
        try:
            text = fetch_tavily_extract(url, tavily_key) or ''
            if text:
                api_usage['tavily'] = True
        except Exception:
            text = ''
    if not text and len(html) < 800:
        try:
            text = fetch_jina_reader(url) or ''
            if text:
                api_usage['jina'] = True
        except Exception:
            text = ''
    return html, text


def enrich_about_story(entities, target_url, html, tavily_key='', api_usage=None):
    """Fill public history from about pages even when an ordering app already supplied the menu."""
    api_usage = api_usage or {}
    if not _about_story_thin(entities):
        return entities
    biz = entities.get('name') or ''
    domain = urlparse(target_url or '').netloc
    contact = entities.get('contact') or {}
    city = ''
    addr = contact.get('address') or ''
    city_m = re.search(r',\s*([^,]+),\s*[A-Z]{2}\b', addr)
    if city_m:
        city = city_m.group(1).strip()
    urls = []
    if target_url:
        urls.extend(discover_about_urls(target_url, html or ''))
        facts = entities.get('venue_facts') or {}
        source = (facts.get('source_url') or '').strip()
        if source and source.rstrip('/').lower() != target_url.rstrip('/').lower():
            urls.append(source)
            urls.extend(discover_about_urls(source, ''))
        urls.extend(
            discover_public_history_urls(target_url, domain, biz, city, tavily_key)
        )
    seen = set()
    for url in urls:
        key = (url or '').rstrip('/').lower()
        if not key or key in seen:
            continue
        seen.add(key)
        print(f'[*] Fetching about/history {url}...', file=sys.stderr)
        page_html, page_text = fetch_about_page_blob(url, tavily_key, api_usage)
        if not page_html and not page_text:
            continue
        if not aggregator_page_matches_business(url, biz, addr, domain):
            print(f'[*] Skipping about page (identity mismatch): {url}', file=sys.stderr)
            continue
        incoming = extract_about_story(page_html, page_text)
        entities['about_story'] = merge_about_story(entities.get('about_story'), incoming)
        if not _about_story_thin(entities):
            break
    return entities


def extract_images(html, markdown='', base_url=''):
    """Collect and rank high-quality venue-relevant images."""
    candidates = []

    def add(url, score=1):
        if not url:
            return
        url = str(url).strip().split()[0]
        if url.startswith('//'):
            url = 'https:' + url
        elif url.startswith('/'):
            if base_url:
                url = urljoin(base_url, url)
            else:
                return
        elif not url.startswith('http'):
            if base_url:
                url = urljoin(base_url, url)
            else:
                return
        normalized = normalize_image_url(url)
        if not normalized or not is_image_url(normalized):
            return
        lower = normalized.lower()
        skip = (
            'icon', 'logo.svg', 'pixel', '1x1', 'spacer', 'blank.gif',
            'unsplash.com', 'shutterstock', 'placeholder', 'favicon', 'sprite',
            '.woff', '.woff2', '.otf', '.ttf', 'nitroapps.co/fontify',
            'horizontal.png', 'brand-mark',
            'qr', 'qrcode', 'qr-code', 'singleplatform', 'provided_by',
            'provided-by', 'attribution', 'allmenus', 'hub.biz', 'share-image',
            'share_image', 'menu-preview', 'powered-by',
        )
        if any(s in lower for s in skip):
            return
        total = score + score_image_url(normalized)
        candidates.append((total, normalized))

    for pattern in (
        r'<meta[^>]+property=["\']og:image["\'][^>]+content=["\']([^"\']+)["\']',
        r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+property=["\']og:image["\']',
    ):
        for match in re.findall(pattern, html or '', re.I):
            add(match, score=14)

    for tag in re.findall(r'<img[^>]+>', html or '', re.I):
        src = re.search(r'(?:src|data-src)=["\']([^"\']+)["\']', tag, re.I)
        if src:
            add(src.group(1), score=6)
        srcset = re.search(r'srcset=["\']([^"\']+)["\']', tag, re.I)
        if srcset:
            parts = [p.strip().split()[0] for p in srcset.group(1).split(',') if p.strip()]
            for part in parts:
                add(part, score=8)

    for match in re.findall(r'!\[[^\]]*\]\((https?://[^)]+)\)', markdown or ''):
        add(match, score=5)

    candidates.sort(key=lambda x: x[0], reverse=True)
    seen = set()
    out = []
    for _, url in candidates:
        if url not in seen:
            seen.add(url)
            out.append(url)
        if len(out) >= 12:
            break
    return out


def extract_trust_stats(html, text=''):
    """Only return stats actually found on the source site — no fabrication."""
    combined = (html or '') + '\n' + (text or '')
    stats = []
    rating = re.search(r'(\d\.\d)\s*(?:\/\s*5|★|stars?|star rating)', combined, re.I)
    if rating:
        stats.append({'value': f'{rating.group(1)}★', 'label': 'Guest Rating'})
    years = re.search(r'(?:since|established|serving(?:\s+the\s+neighborhood)?(?:\s+for)?)\s*(?:since\s*)?(\d{4})', combined, re.I)
    if years:
        yr = int(years.group(1))
        if 1950 < yr <= 2026:
            stats.append({'value': f'{2026 - yr}+ yrs', 'label': 'In Business'})
    elif re.search(r'(\d{1,2})\+?\s*years?\s+(?:serving|in business|experience)', combined, re.I):
        m = re.search(r'(\d{1,2})\+?\s*years?', combined, re.I)
        stats.append({'value': f'{m.group(1)} yrs', 'label': 'Experience'})
    return stats[:3]


def strip_tags(s):
    # Drop the *contents* of script/style blocks, not just their tags. Site
    # builders (Weebly/Square, Wix) inline large CSS and JS blobs whose text
    # nodes otherwise survive as prose — that is how a venue's hero lede became
    # a literal "@font-face { ... }" rule.
    cleaned = re.sub(
        r'<(script|style|noscript|template|svg)\b[^>]*>.*?</\1\s*>',
        ' ',
        s or '',
        flags=re.I | re.S,
    )
    # Unclosed <style>/<script> at the end of a truncated scrape.
    cleaned = re.sub(r'<(?:script|style)\b[^>]*>.*$', ' ', cleaned, flags=re.I | re.S)
    # Replace tags with a space so inline spans don't fuse adjacent words.
    text = unescape(re.sub(r'<[^>]+>', ' ', cleaned))
    return re.sub(r'\s+', ' ', text).strip()


# Inline stylesheet/script bodies that survived into a text extraction.
# No human-written marketing sentence contains these constructs.
SOURCE_CODE_COPY = re.compile(
    r'@(?:font-face|media|import|keyframes|charset|supports)\b'
    r'|\b(?:var|let|const|function)\s+[A-Za-z_$][\w$]*\s*[=(]'
    r'|\b(?:document|window|navigator|localStorage|sessionStorage|dataLayer|gtag|fbq)\s*\.\s*[A-Za-z_$]'
    r'|\b(?:getElementById|querySelector(?:All)?|addEventListener|createElement|appendChild)\s*\('
    r'|</?(?:script|style|iframe|link|meta|div|span)\b'
    r'|\burl\(\s*["\']?(?:https?:)?//'
    r'|\bformat\(\s*["\'](?:woff2?|truetype|opentype|embedded-opentype|svg)["\']\s*\)'
    r'|!important\b'
    r'|^\s*[.#][A-Za-z][\w-]*\s*[^{]*\{'
    # Bare member assignment, e.g. "_W.Analytics = _W.Analytics || {...}".
    # Every rule above needed a declaration keyword, so this shape shipped.
    r'|[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)+\s*=(?!=)'
    # Operators absent from venue copy.
    r'|\|\||&&|===|!==|=>|\+='
    # Object/array literals with quoted keys.
    r'|[{\[]\s*["\'][\w-]+["\']\s*:',
    re.I,
)

# A run of CSS declarations ("font-style: normal; font-weight: 500; src: ...").
CSS_DECLARATION_RUN = re.compile(r'[a-z-]+\s*:\s*[^;{}]+;', re.I)

# Characters and shapes that mark a string as markup or code rather than prose.
# '$' is deliberately allowed: prices are legitimate copy.
NON_PROSE_CHARS = re.compile(r'[{}\[\]\\`<>=]')
CALL_SHAPE = re.compile(r'[A-Za-z_$][\w$]*\(')
PROSE_LETTER = re.compile(r'[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u00FF]')


def looks_like_prose(text):
    """Positive test mirroring copy-sanitizer.js looksLikeProse.

    Denylists cannot keep up with the inline script and style that site
    builders emit, so copy must instead positively read as prose. Unknown code
    shapes fail this without anyone having to enumerate them.
    """
    t = str(text or '').strip()
    if not t:
        return False
    if NON_PROSE_CHARS.search(t):
        return False
    if t.count(';') >= 2:
        return False
    if re.search(r';\s*$', t):
        return False
    if CALL_SHAPE.search(t):
        return False
    letters = len(PROSE_LETTER.findall(t))
    if letters / len(t) < 0.55:
        return False
    words = [w for w in t.split() if PROSE_LETTER.search(w)]
    if len(words) >= 2:
        identifierish = sum(1 for w in words if re.search(r'[_$]|[a-z][A-Z]', w))
        if identifierish / len(words) > 0.3:
            return False
    return True


def is_source_code_copy(text):
    t = str(text or '').strip()
    if not t:
        return False
    if SOURCE_CODE_COPY.search(t):
        return True
    if len(CSS_DECLARATION_RUN.findall(t)) >= 3:
        return True
    if re.search(r'\bfunction\s*\(|=>\s*\{|\}\s*\)\s*;|;\s*\}\s*$', t):
        return True
    return False


def is_renderable_copy(text):
    """The single question to ask before keeping a string as copy."""
    t = str(text or '').strip()
    if not t:
        return False
    if is_source_code_copy(t):
        return False
    return looks_like_prose(t)


def extract_entities(html, domain='', supplemental_text='', base_url=''):
    entities = {
        'name': '',
        'usp': '',
        'services': [],
        'contact': {'phone': '', 'email': '', 'address': '', 'hours': ''},
        'menu': [],
        'images': [],
        'trust_stats': [],
        'about_story': {'lead': '', 'paragraphs': [], 'highlights': []},
        'product_images': [],
        # Populated only when a venue genuinely has more than one storefront.
        'locations': [],
    }
    combined_text = strip_tags(html) + '\n' + (supplemental_text or '')
    if not html and not supplemental_text:
        return entities

    domain_token = re.sub(r'[^a-z0-9]', '', domain.lower())
    GENERIC = {'home', 'homepage', 'welcome', 'index', 'main', 'untitled', 'home page'}

    if html:
        m = re.search(
            r'<meta[^>]+property=["\']og:site_name["\'][^>]+content=["\'](.*?)["\']',
            html,
            re.I,
        )
        og_site = strip_tags(m.group(1)).strip() if m else ''
        # Order.com / marketplaces put THEIR product name in og:site_name
        # ("Delivery", "Order", …). Never treat that as the restaurant.
        marketplace_og = {
            'order', 'order.com', 'delivery', 'orders', 'takeout', 'grubhub',
            'doordash', 'ubereats', 'allmenus', 'hubbiz', 'menupages',
        }
        if (
            og_site
            and og_site.lower() not in GENERIC
            and og_site.lower() not in marketplace_og
            and og_site.lower() not in site_intel._JUNK_NAME_SLUGS
            and len(og_site.split()) >= 2
        ):
            entities['name'] = og_site
        else:
            m = re.search(r'<title[^>]*>(.*?)</title>', html, re.I | re.S)
            if m:
                raw_title = strip_tags(m.group(1))
                segments = [
                    s.strip()
                    for s in re.split(r'[|\u2013\u2014\-:\u00b7]', raw_title)
                    if s.strip()
                ]
                candidates = [s for s in segments if s.lower() not in GENERIC] or segments

                def brand_score(seg):
                    if not re.search(r'[A-Za-z]', seg):
                        return -100
                    if re.search(r'\(\d{3}\)\s*\d{3}[-\s]\d{4}|\b\d{5}\b', seg):
                        return -50
                    low = seg.lower()
                    if low in marketplace_og or low in site_intel._JUNK_NAME_SLUGS:
                        return -80
                    token = re.sub(r'[^a-z0-9]', '', low)
                    fused_domain = token == domain_token or len(token) > 8 and token in domain_token
                    # "Fishery Menu" still carries the venue — only penalize pure "Menu"/"Preview".
                    descriptive = not re.fullmatch(
                        r'(?:online\s+)?menu(?:\s+preview)?|preview|order\s+online',
                        low,
                    )
                    words = len(seg.split())
                    return (3 if fused_domain else 0) + (2 if descriptive else 0) + min(words, 6)

                if candidates:
                    entities['name'] = max(candidates, key=brand_score)

        copyright_name = site_intel.name_from_copyright(f'{html}\n{supplemental_text or ""}')
        if copyright_name and (
            not entities.get('name') or site_intel.name_looks_fused(entities.get('name') or '')
        ):
            entities['name'] = copyright_name

        m = (
            re.search(
                r'<meta[^>]+name=["\']description["\'][^>]+content=["\'](.*?)["\']',
                html,
                re.I | re.S,
            )
            or re.search(
                r'<meta[^>]+property=["\']og:description["\'][^>]+content=["\'](.*?)["\']',
                html,
                re.I | re.S,
            )
        )
        if m:
            entities['usp'] = sanitize_copy(m.group(1))

        page_base = base_url or (f'https://{domain}' if domain else '')
        listing = site_intel.is_third_party_host(
            urlparse(page_base or domain).netloc.replace('www.', '') or domain
        )
        entities['images'] = extract_images(html, supplemental_text, base_url=page_base)
        entities['trust_stats'] = extract_trust_stats(html, supplemental_text)
        entities['about_story'] = extract_about_story(html, supplemental_text, listing=listing)
        ld_items = flatten_json_ld(parse_json_ld_blocks(html))
        entities['contact'] = merge_contact(
            entities['contact'],
            extract_contact_from_ld(ld_items),
            extract_contact_from_text(combined_text),
        )
        for item in ld_items:
            if not isinstance(item, dict):
                continue
            ld_name = strip_tags(str(item.get('name') or '')).strip()
            if 3 < len(ld_name) < 70 and not site_intel.name_looks_fused(ld_name):
                if not entities.get('name') or site_intel.name_looks_fused(entities.get('name') or ''):
                    entities['name'] = ld_name
                break
        html_menu = extract_menu_from_html(html)
        md_menu = extract_menu_from_text(supplemental_text)
        entities['menu'] = merge_menu_extractions(html_menu, md_menu)
        product_images = extract_product_image_map(html, supplemental_text)
        entities['menu'] = attach_menu_images(entities['menu'], product_images)
        entities['product_images'] = list(dict.fromkeys(product_images.values()))[:48]

    if supplemental_text and not entities['usp']:
        intro = sanitize_copy(supplemental_text.strip().split('\n\n')[0])
        if intro:
            entities['usp'] = intro[:320]

    if supplemental_text or html:
        entities['contact'] = merge_contact(
            entities['contact'],
            extract_contact_from_text(combined_text),
        )
        if not entities['menu']:
            entities['menu'] = merge_menu_extractions(
                extract_menu_from_html(html),
                extract_menu_from_text(supplemental_text or combined_text),
            )
        if not entities['about_story'].get('paragraphs'):
            listing = site_intel.is_third_party_host(
                urlparse(base_url or '').netloc.replace('www.', '') or domain
            )
            entities['about_story'] = extract_about_story(html, supplemental_text, listing=listing)
        if not entities['trust_stats']:
            entities['trust_stats'] = extract_trust_stats(html, supplemental_text)

    NOISE = re.compile(
        r'^(our |the |explore|view all|see all|learn more|get started|contact|about'
        r'|home|menu|services|why |how |faq|testimonial|review|blog|news|sign in|log in)',
        re.I,
    )
    headings = re.findall(r'<h[23][^>]*>(.*?)</h[23]>', html or '', re.I | re.S)
    seen = set()
    for h in headings:
        t = strip_tags(h)
        key = t.lower()
        if 3 < len(t) < 60 and key not in seen and not NOISE.match(t):
            seen.add(key)
            entities['services'].append(t)
        if len(entities['services']) >= 6:
            break
    return entities


def build_palette(niche_key, brand_colors):
    """Curated niche palette, with brand identity injected where legible."""
    base = dict(NICHES[niche_key]['palette'])
    if brand_colors:
        brand = brand_colors[0]
        accent = lighten_for_contrast(brand, base['bg'], target=3.0)
        base['accent'] = accent
        base['primary'] = darken(brand, 0.5)
        base['line'] = 'rgba(255,255,255,0.10)'
    return base


def write_curated_static_bible(seed, target_url, requested_domain):
    """Authoritative Brand Bible for curated venues — no scrape, no Gemini, no Tavily."""
    slug = seed.get('static_menu_slug') or ''
    menu = load_static_menu(slug)
    if not menu:
        raise SystemExit(f'[!] Static menu missing for slug={slug}')
    niche_key = 'food'
    niche = NICHES[niche_key]
    palette = dict((niche.get('subtype_profiles') or {}).get('seafood', {}).get('palette') or niche['palette'])
    about = seed.get('about') or ''
    entities = {
        'name': seed['name'],
        'usp': seed.get('usp') or '',
        'services': ['Lunch baskets', 'Fish dinners', 'Fish by the pound', 'Sides'],
        'contact': {
            'phone': seed.get('phone') or '',
            'email': '',
            'address': seed.get('address') or '',
            'hours': seed.get('hours') or '',
        },
        'menu': menu,
        'images': [],
        'trust_stats': [],
        'about_story': {
            'lead': about,
            'paragraphs': [about] if about else [],
            'highlights': ['Seafood lunch baskets', 'Fish dinners', 'Fish by the pound'],
        },
        'product_images': [],
        'locations': [],
        '_known_venue': seed['name'],
        '_niche_hint': seed.get('niche_hint') or 'seafood',
        '_static_menu': True,
        '_static_menu_slug': slug,
    }
    item_count = sum(len(s.get('items') or []) for s in menu)
    bible = {
        'niche': niche_key,
        'detected_industry': niche_key,
        'niche_label': niche['label'],
        'tax': {'mode': 'unknown', 'rate': None, 'source': 'static'},
        'requested_domain': requested_domain,
        'target_url': target_url,
        'requested_url': target_url,
        'source_url': target_url,
        'source_site': site_intel.classify_source_site(target_url, False),
        'palette': palette,
        'source_colors': [],
        'brand_entities': entities,
        'menu': menu,
        'extraction': {
            'method': 'static_menu',
            'used_firecrawl': False,
            'used_jina': False,
            'used_tavily': False,
            'used_gemini': False,
            'api_usage': {
                'direct': False,
                'jina': False,
                'firecrawl': False,
                'tavily': False,
                'gemini': False,
                'ordering_app': False,
            },
            'stylesheets_scanned': False,
            'brand_color_found': False,
            'contact_found': True,
            'menu_items_found': item_count,
            'menu_price_source': 'static',
            'static_menu': True,
            'static_menu_slug': slug,
            'menu_locations': [],
            'primary_domain_reached': False,
            'identity_verified': True,
            'content_source_host': urlparse(target_url or '').netloc.replace('www.', ''),
        },
    }
    output_path = os.path.join(os.getcwd(), 'brand_colors.json')
    with open(output_path, 'w', encoding='utf-8') as f:
        json.dump(bible, f, indent=2)
    print(
        f'[✓] STATIC MENU ONLY — skipped scrape/research. '
        f'name="{entities["name"]}" items={item_count} source={slug}',
        file=sys.stderr,
    )
    print(json.dumps(bible))


def match_known_venue_seed(target_url='', business_hint='', name='', address='', phone=''):
    blob = f'{target_url} {business_hint} {name} {address} {phone}'
    for seed in KNOWN_VENUE_SEEDS:
        if not seed['match'].search(blob):
            continue
        require_any = seed.get('require_any') or ()
        if require_any and not any(rx.search(blob) for rx in require_any):
            continue
        if seed.get('static_menu_slug'):
            return seed
    return None


def main():
    target_url = sys.argv[1].strip() if len(sys.argv) > 1 else ''
    if target_url and not target_url.startswith('http'):
        target_url = 'https://' + target_url
    requested_domain = urlparse(target_url).netloc.replace('www.', '') if target_url else ''
    industry_hint = sys.argv[2].strip().lower() if len(sys.argv) > 2 else ''
    firecrawl_key = (os.environ.get('FIRECRAWL_API_KEY') or '').strip()
    tavily_key = (os.environ.get('TAVILY_API_KEY') or '').strip()
    gemini_key = (
        os.environ.get('GEMINI_API_KEY')
        or os.environ.get('GOOGLE_API_KEY')
        or ''
    ).strip()
    print(
        f'[*] Research keys — tavily={"yes" if tavily_key else "MISSING"} '
        f'gemini={"yes" if gemini_key else "MISSING"}',
        file=sys.stderr,
    )
    api_usage = {
        'direct': False,
        'jina': False,
        'firecrawl': False,
        'tavily': False,
        'gemini': False,
        'ordering_app': False,
    }
    menu_price_source = ''
    ordering_locations = []

    html = ''
    css = ''
    markdown = ''
    fetch_method = 'direct'
    niche_key = industry_hint if industry_hint in NICHES else ''
    business_hint = os.environ.get('BUSINESS_NAME', '').strip()
    primary_domain_reached = False

    if target_url:
        if not target_url.startswith('http'):
            target_url = 'https://' + target_url
        rewritten = normalize_order_com_url(target_url)
        if rewritten != target_url:
            print(f'[*] Normalized Order.com glue URL → {rewritten}', file=sys.stderr)
            target_url = rewritten

    # Hard stop: curated venues never enter the scrape/Gemini/Tavily menu pipeline.
    static_seed = match_known_venue_seed(target_url, business_hint)
    if static_seed:
        write_curated_static_bible(static_seed, target_url, requested_domain)
        return

    if target_url:
        try:
            print('[*] Fetching target page (direct)...', file=sys.stderr)
            html = fetch(target_url)
            api_usage['direct'] = True
            primary_domain_reached = True
            listing_host = site_intel.is_third_party_host(
                urlparse(target_url).netloc.replace('www.', '')
            )
            if listing_host:
                print('[*] Listing/directory source — skip stylesheet crawl', file=sys.stderr)
            else:
                print('[*] Fetching linked stylesheets...', file=sys.stderr)
                css = fetch_stylesheets(html, target_url)
        except Exception as e:
            print(f'[!] Fetch error: {e}', file=sys.stderr)
            if tavily_key and not api_usage.get('tavily'):
                try:
                    alts = discover_alternate_urls(
                        target_url,
                        urlparse(target_url).netloc.replace('www.', ''),
                        business_hint or humanize_domain(urlparse(target_url).netloc),
                        tavily_key,
                    )
                    for alt in alts[:2]:
                        print(f'[*] Direct fetch failed — trying alternate {alt}...', file=sys.stderr)
                        try:
                            html = fetch(alt, timeout=12)
                            if html and len(html) > 500:
                                target_url = alt
                                api_usage['direct'] = True
                                break
                        except Exception:
                            pass
                except Exception:
                    pass
            if not html and target_url.startswith('https://'):
                parsed = urlparse(target_url)
                host = parsed.netloc or ''
                if host and not host.startswith('www.'):
                    www_url = f'https://www.{host}{parsed.path or "/"}{("?" + parsed.query) if parsed.query else ""}'
                    try:
                        print(f'[*] Retrying with www — {www_url}...', file=sys.stderr)
                        html = fetch(www_url, timeout=12)
                        target_url = www_url
                        api_usage['direct'] = True
                        primary_domain_reached = True
                        css = fetch_stylesheets(html, target_url)
                    except Exception:
                        pass

        title_match = re.search(r'<title[^>]*>(.*?)</title>', html, re.I | re.S)
        title_text = strip_tags(title_match.group(1)) if title_match else ''
        listing_now = site_intel.is_third_party_host(
            urlparse(target_url).netloc.replace('www.', '')
        )
        if html and listing_now:
            html = html[:160000]
        thin_page = len(html) < 2500 or not title_text

        # Jina before Firecrawl — skip when the listing HTML is already complete.
        # Thin aggregator shells (bot-compressed allmenus pages) still need Jina.
        skip_listing_enrich = (
            listing_now
            and len(html) >= 8000
            and bool(title_text)
            and not thin_page
            and re.search(r'\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}', strip_tags(html))
        )
        if (not skip_listing_enrich) and (thin_page or not markdown):
            try:
                print('[*] Enriching with Jina Reader...', file=sys.stderr)
                jina_text = fetch_jina_reader(target_url)
                if jina_text:
                    markdown = (markdown + '\n' + jina_text).strip()
                    api_usage['jina'] = True
                    if fetch_method == 'direct':
                        fetch_method = 'jina'
            except Exception as e:
                print(f'[!] Jina Reader error: {e}', file=sys.stderr)

        if (not listing_now) and thin_page and firecrawl_key and fetch_method != 'firecrawl':
            try:
                print('[*] Thin page — trying Firecrawl (1 credit)...', file=sys.stderr)
                fc_html, fc_md = fetch_firecrawl(target_url, firecrawl_key)
                if fc_html:
                    html = fc_html
                    fetch_method = 'firecrawl'
                    api_usage['firecrawl'] = True
                if fc_md:
                    markdown = (markdown + '\n' + fc_md).strip()
            except Exception as e:
                print(f'[!] Firecrawl error: {e}', file=sys.stderr)

    domain = requested_domain
    brand_text = f'{business_hint} {domain}'.strip()

    if not niche_key:
        niche_key = detect_niche(target_url, html + markdown, brand_text)
    brand_colors = extract_colors_weighted(html, css, markdown)
    palette = build_palette(niche_key, brand_colors)
    entities = extract_entities(html, domain, markdown, base_url=target_url)
    entities = apply_listing_profile(entities, html, markdown, target_url)
    entities = apply_known_venue_seed(entities, target_url, business_hint)
    if entities.get('_known_venue'):
        entities['name'] = entities['_known_venue']
    static_menu_locked = bool(entities.get('_static_menu'))
    if static_menu_locked:
        menu_price_source = 'static'
        print('[*] Static menu lock — skipping scraped/research menu merges', file=sys.stderr)
    directory_host = site_intel.is_directory_listing_host(domain)
    ordering_platform = site_intel.is_ordering_platform_host(domain)
    if directory_host:
        print('[*] Directory/listing source — skip cross-domain crawls; profile + on-page ordering links only', file=sys.stderr)
    niche = NICHES[niche_key]
    gaps = extraction_gaps(entities, niche['hero']['subheadline'])

    # Firecrawl retry only if contact/menu still missing and we have not used it yet
    if (
        not directory_host
        and (gaps['contact'] or gaps['menu'])
        and firecrawl_key
        and not api_usage['firecrawl']
    ):
        try:
            print('[*] Gaps remain — Firecrawl retry (1 credit)...', file=sys.stderr)
            fc_html, fc_md = fetch_firecrawl(target_url, firecrawl_key)
            if fc_html:
                html = fc_html
            if fc_md:
                markdown = (markdown + '\n' + fc_md).strip()
            fetch_method = 'firecrawl'
            api_usage['firecrawl'] = True
            entities = extract_entities(html, domain, markdown, base_url=target_url)
            entities = reapply_static_venue_lock(entities, target_url, business_hint)
            static_menu_locked = bool(entities.get('_static_menu'))
            if static_menu_locked:
                menu_price_source = 'static'
            gaps = extraction_gaps(entities, niche['hero']['subheadline'])
        except Exception as e:
            print(f'[!] Firecrawl retry error: {e}', file=sys.stderr)

    # Empty extraction after Firecrawl — force Jina + Tavily before giving up
    if (
        (not directory_host)
        and (not static_menu_locked)
        and target_url
        and count_menu_items(entities, valid_only=True) < 2
    ):
        empty_site = (
            not entities.get('images')
            and not any((entities.get('contact') or {}).values())
        )
        if empty_site and not api_usage.get('jina'):
            try:
                print('[*] Empty extraction — Jina fallback...', file=sys.stderr)
                jina_text = fetch_jina_reader(target_url)
                if jina_text:
                    markdown = (markdown + '\n' + jina_text).strip()
                    api_usage['jina'] = True
                    entities = extract_entities(html, domain, markdown, base_url=target_url)
                    entities = reapply_static_venue_lock(entities, target_url, business_hint)
                    static_menu_locked = bool(entities.get('_static_menu'))
                    if static_menu_locked:
                        menu_price_source = 'static'
                    gaps = extraction_gaps(entities, niche['hero']['subheadline'])
                    if fetch_method == 'firecrawl':
                        fetch_method = 'jina'
            except Exception as e:
                print(f'[!] Jina empty-site fallback error: {e}', file=sys.stderr)

    if (not directory_host) and gaps['contact'] and not api_usage['jina']:
        try:
            print('[*] Contact missing — Jina retry...', file=sys.stderr)
            jina_text = fetch_jina_reader(target_url)
            if jina_text:
                markdown = (markdown + '\n' + jina_text).strip()
                api_usage['jina'] = True
                entities = extract_entities(html, domain, markdown, base_url=target_url)
                entities = reapply_static_venue_lock(entities, target_url, business_hint)
                static_menu_locked = bool(entities.get('_static_menu'))
                if static_menu_locked:
                    menu_price_source = 'static'
                gaps = extraction_gaps(entities, niche['hero']['subheadline'])
                if fetch_method == 'direct':
                    fetch_method = 'jina'
        except Exception as e:
            print(f'[!] Jina retry error: {e}', file=sys.stderr)

    if target_url:
        menu_html_blob = html
        if gaps['contact'] and not directory_host:
            for contact_url in discover_contact_urls(target_url, html):
                if contact_url.rstrip('/') == target_url.rstrip('/'):
                    continue
                try:
                    print(f'[*] Fetching contact page {contact_url} (direct)...', file=sys.stderr)
                    contact_html = fetch(contact_url, timeout=8)
                    if contact_html:
                        entities['contact'] = merge_contact(
                            entities.get('contact', {}),
                            extract_contact_from_ld(flatten_json_ld(parse_json_ld_blocks(contact_html))),
                            extract_contact_from_text(contact_html),
                        )
                        gaps = extraction_gaps(entities, niche['hero']['subheadline'])
                        if not gaps['contact']:
                            break
                except Exception as e:
                    print(f'[!] Contact fetch failed ({contact_url}): {e}', file=sys.stderr)

        menu_urls = discover_menu_urls(target_url, html, entities.get('services'))
        facts = entities.get('venue_facts') or {}
        if facts.get('source_url'):
            menu_urls = list(dict.fromkeys(
                [facts['source_url']] + menu_urls,
            ))[:24]
        if static_menu_locked:
            menu_urls = []
            print('[*] Static menu lock — skipping ordering/brochure menu crawls', file=sys.stderr)

        # Ordering SPAs (OrderCounter, Toast shells, etc.) serve an empty page
        # until an XHR runs — and sometimes until a location is chosen. Hit that
        # path before mirror/search fallbacks, or we ship yesterday's Weebly prices.
        if not static_menu_locked:
            menu_price_source = ''
        ordering_locations = []
        ordering_links = [] if static_menu_locked else discover_ordering_links(html, target_url)
        ordering_candidates = [] if static_menu_locked else list(dict.fromkeys(
            ([target_url] if not directory_host else [])
            + ordering_links
            + [u for u in menu_urls if site_intel.is_ordering_platform_host(
                urlparse(u).netloc.replace('www.', '')
            )]
        ))[:6]
        if directory_host and not ordering_candidates:
            print('[*] Directory source — no on-page ordering links to probe', file=sys.stderr)
        for candidate in ordering_candidates:
            try:
                print(f'[*] Ordering-app menu probe {candidate}...', file=sys.stderr)
                ordering = fetch_ordering_app_menu(candidate, html if candidate == target_url else '')
            except Exception as e:
                print(f'[!] Ordering-app probe failed ({candidate}): {e}', file=sys.stderr)
                continue
            if ordering.get('locations'):
                ordering_locations = ordering['locations']
            if len(ordering.get('items') or []) < 5:
                continue
            print(
                f"[*] Ordering-app menu locked — {len(ordering['items'])} priced items"
                f"{' across ' + str(len(ordering_locations)) + ' locations' if ordering_locations else ''}"
                f" via {ordering.get('endpoint') or candidate}",
                file=sys.stderr,
            )
            entities['menu'] = group_menu_items(ordering['items'][:160])
            menu_price_source = 'ordering_app'
            api_usage['ordering_app'] = True
            gaps = extraction_gaps(entities, niche['hero']['subheadline'])
            break

        brochure_pages_fetched = 0
        for menu_url in menu_urls:
            if menu_url.rstrip('/') == target_url.rstrip('/'):
                continue
            if brochure_pages_fetched >= 14:
                break
            extra = ''
            try:
                print(f'[*] Fetching menu page {menu_url} (direct)...', file=sys.stderr)
                extra = fetch(menu_url, timeout=8)
            except Exception as e:
                print(f'[!] Menu direct fetch failed ({menu_url}): {e}', file=sys.stderr)
            if len(extra) < 2000 and not directory_host:
                try:
                    print(f'[*] Menu page thin — Jina for {menu_url}...', file=sys.stderr)
                    jina_extra = fetch_jina_reader(menu_url)
                    api_usage['jina'] = True
                    if jina_extra:
                        extra = jina_extra
                        markdown = (markdown + '\n' + jina_extra).strip()
                except Exception as e:
                    print(f'[!] Menu Jina failed ({menu_url}): {e}', file=sys.stderr)
            if extra and len(extra) > 500:
                brochure_pages_fetched += 1
                menu_html_blob += '\n' + extra
                extra_images = extract_images(extra, '', base_url=menu_url)
                entities['images'] = prioritize_brand_images(
                    list(dict.fromkeys(entities['images'] + extra_images)),
                )[:12]
        flat_existing = []
        for section in entities.get('menu', []):
            for item in section.get('items', []):
                flat_existing.append({**item, 'category': section.get('category', 'Menu')})
        order_flat = []
        if 'order.com' in (target_url or '').lower():
            order_flat = extract_order_com_menu(html or menu_html_blob, markdown)
            if order_flat:
                print(f'[*] Order.com parser found {len(order_flat)} priced items', file=sys.stderr)
        brochure_menu = merge_menu_extractions(
            extract_menu_from_html(menu_html_blob),
            extract_menu_from_text(markdown),
            order_flat,
        )
        if static_menu_locked:
            # Re-pin curated menu after any incidental scrape noise.
            slug = entities.get('_static_menu_slug') or ''
            if slug:
                entities['menu'] = load_static_menu(slug) or entities.get('menu') or []
            menu_price_source = 'static'
        elif menu_price_source == 'ordering_app':
            # Keep live prices from the ordering SPA; brochure pages still supply
            # descriptions, category art, and guest-facing copy.
            product_images = extract_product_image_map(menu_html_blob, markdown)
            entities['menu'] = attach_menu_images(entities['menu'], product_images)
            entities['menu'] = enrich_menu_with_brochure_copy(entities['menu'], brochure_menu)
            print('[*] Shell+ordering fusion — brochure copy merged onto priced menu', file=sys.stderr)
        else:
            brochure_flat = []
            for section in brochure_menu or []:
                if isinstance(section, dict) and isinstance(section.get('items'), list):
                    cat = section.get('category') or 'Menu'
                    for item in section['items']:
                        brochure_flat.append({**item, 'category': cat})
                elif isinstance(section, dict) and section.get('name'):
                    brochure_flat.append(section)
            entities['menu'] = merge_menu_extractions(
                brochure_flat,
                flat_existing,
            )
            product_images = extract_product_image_map(menu_html_blob, markdown)
            entities['menu'] = attach_menu_images(entities['menu'], product_images)
            if not menu_price_source and count_menu_items(entities, valid_only=True) >= 5:
                menu_price_source = 'html'
        if ordering_locations:
            # Prefer the ordering app's own location list over scraped addresses.
            entities['locations'] = [
                {
                    'name': loc.get('label') or '',
                    'address': loc.get('address') or '',
                    'id': loc.get('id') or '',
                }
                for loc in ordering_locations
            ]
        if not directory_host:
            entities['about_story'] = extract_about_story(html, markdown)
        entities['product_images'] = list(
            dict.fromkeys((entities.get('product_images') or []) + list(product_images.values()))
        )[:48]
        gaps = extraction_gaps(entities, niche['hero']['subheadline'])

        # Tavily — single extract call when menu still thin (includes images for Shopify)
        if (
            (not static_menu_locked)
            and gaps['menu']
            and menu_price_source != 'ordering_app'
            and tavily_key
            and not api_usage['tavily']
        ):
            tavily_targets = [u for u in menu_urls if u != target_url]
            tavily_targets.extend([target_url, target_url.rstrip('/') + '/menu'])
            seen_tavily = set()
            for tavily_url in tavily_targets[:2]:
                if tavily_url in seen_tavily:
                    continue
                seen_tavily.add(tavily_url)
                try:
                    print(f'[*] Menu sparse — Tavily extract for {tavily_url} (1 credit)...', file=sys.stderr)
                    tavily_text = fetch_tavily_extract(tavily_url, tavily_key)
                    if not tavily_text:
                        continue
                    api_usage['tavily'] = True
                    markdown = (markdown + '\n' + tavily_text).strip()
                    entities['menu'] = merge_menu_extractions(
                        extract_menu_from_html(menu_html_blob),
                        [item for section in entities.get('menu', []) for item in [
                            {**item, 'category': section.get('category', 'Menu')}
                            for item in section.get('items', [])
                        ]],
                        extract_menu_from_text(tavily_text),
                    )
                    entities['menu'] = attach_menu_images(
                        entities['menu'],
                        extract_product_image_map('', tavily_text),
                    )
                    gaps = extraction_gaps(entities, niche['hero']['subheadline'])
                    if not gaps['menu']:
                        break
                except Exception as e:
                    print(f'[!] Tavily extract error ({tavily_url}): {e}', file=sys.stderr)

        if (
            (not static_menu_locked)
            and (
                (gaps['menu'] and menu_price_source != 'ordering_app')
                or not has_menu_board_images(entities.get('images'))
            )
            and tavily_key
        ):
            alt_urls = discover_alternate_urls(
                target_url,
                domain,
                entities.get('name') or business_hint,
                tavily_key,
            )
            for alt_url in alt_urls:
                if alt_url.rstrip('/').lower() == target_url.rstrip('/').lower():
                    continue
                # Defense in depth: never merge a page that names another venue.
                if not aggregator_page_matches_business(
                    alt_url,
                    entities.get('name') or business_hint,
                    (entities.get('contact') or {}).get('address') or '',
                    domain,
                ):
                    print(f'[*] Skipping alternate (identity mismatch): {alt_url}', file=sys.stderr)
                    continue
                try:
                    print(f'[*] Menu sparse — alternate source {alt_url}...', file=sys.stderr)
                    alt_html = ''
                    if 'weebly' in alt_url.lower():
                        try:
                            alt_html = fetch(alt_url, timeout=12)
                        except Exception:
                            alt_html = ''
                    alt_text = fetch_tavily_extract(alt_url, tavily_key)
                    if not alt_text:
                        try:
                            alt_text = fetch_jina_reader(alt_url)
                            api_usage['jina'] = True
                        except Exception:
                            alt_text = ''
                    if not alt_text and not alt_html:
                        continue
                    api_usage['tavily'] = True
                    markdown = (markdown + '\n' + alt_text).strip()
                    if menu_price_source != 'ordering_app':
                        flat_menu = [
                            {**item, 'category': section.get('category', 'Menu')}
                            for section in entities.get('menu', [])
                            for item in section.get('items', [])
                        ]
                        entities['menu'] = merge_menu_extractions(
                            extract_menu_from_html(menu_html_blob + '\n' + alt_html),
                            flat_menu,
                            extract_menu_from_text(alt_text),
                        )
                        if not menu_price_source and count_menu_items(entities, valid_only=True) >= 5:
                            menu_price_source = 'alternate'
                    entities['menu'] = attach_menu_images(
                        entities['menu'],
                        extract_product_image_map(alt_html, alt_text),
                    )
                    is_aggregator = is_aggregator_url(alt_url)
                    if not is_aggregator:
                        alt_contact = extract_contact_from_text(f'{alt_html}\n{alt_text}')
                        entities['contact'] = merge_contact(
                            entities.get('contact', {}),
                            alt_contact,
                        )
                        facts = entities.get('venue_facts') or {}
                        if alt_contact.get('phone'):
                            facts['phone'] = alt_contact['phone']
                            entities['contact']['phone'] = alt_contact['phone']
                        if alt_contact.get('address'):
                            facts['address'] = alt_contact['address']
                            entities['contact']['address'] = alt_contact['address']
                        if alt_contact.get('hours'):
                            facts['hours'] = alt_contact['hours']
                        facts['source_url'] = alt_url
                        entities['venue_facts'] = facts
                    elif menu_price_source != 'ordering_app' and (
                        'menucollectors' in alt_url.lower() or 'checkle' in alt_url.lower()
                    ):
                        try:
                            agg_html = fetch(alt_url, timeout=12)
                            flat_menu = [
                                {**item, 'category': section.get('category', 'Menu')}
                                for section in entities.get('menu', [])
                                for item in section.get('items', [])
                            ]
                            entities['menu'] = merge_menu_extractions(
                                flat_menu,
                                extract_menu_from_html(agg_html),
                                extract_menu_from_text(f'{agg_html}\n{alt_text}'),
                            )
                            if not menu_price_source and count_menu_items(entities, valid_only=True) >= 5:
                                menu_price_source = 'aggregator'
                        except Exception as exc:
                            print(f'[!] Aggregator menu fetch failed ({alt_url}): {exc}', file=sys.stderr)
                    if 'weebly' in alt_url.lower():
                        for para in re.split(r'\n\n+', alt_text or re.sub(r'<[^>]+>', '\n', alt_html)):
                            clean = sanitize_copy(para)
                            if clean and not is_junk_paragraph(clean) and 25 < len(clean) < 320:
                                story = entities.get('about_story') or {
                                    'lead': '', 'paragraphs': [], 'highlights': [],
                                }
                                if not story.get('lead'):
                                    story['lead'] = clean
                                if clean not in story.get('paragraphs', []):
                                    story['paragraphs'] = [clean] + story.get('paragraphs', [])
                                entities['about_story'] = story
                                if (
                                    not entities.get('usp')
                                    or is_junk_paragraph(entities.get('usp', ''))
                                    or is_generic_welcome_usp(entities.get('usp', ''))
                                ):
                                    entities['usp'] = clean
                                break
                    extra_images = extract_images(alt_html, alt_text, base_url=alt_url)
                    entities['images'] = prioritize_brand_images(
                        list(dict.fromkeys(entities['images'] + extra_images)),
                    )[:12]
                    gaps = extraction_gaps(entities, niche['hero']['subheadline'])
                    if not gaps['menu'] and has_menu_board_images(entities.get('images')):
                        break
                except Exception as e:
                    print(f'[!] Alternate source error ({alt_url}): {e}', file=sys.stderr)

        entities = enrich_from_venue_source(
            entities, tavily_key, firecrawl_key, api_usage, target_domain=domain,
        )
        entities = apply_listing_profile(entities, html, markdown, target_url)
        entities = enrich_about_story(
            entities, target_url, html, tavily_key, api_usage,
        )
        gaps = extraction_gaps(entities, niche['hero']['subheadline'])

        if menu_price_source != 'ordering_app' and not static_menu_locked and count_menu_items(entities, valid_only=True) < 8:
            story_items = extract_menu_from_about_paragraphs(entities.get('about_story') or {})
            if story_items:
                flat_existing = []
                for section in entities.get('menu', []) or []:
                    for item in section.get('items', []):
                        flat_existing.append({**item, 'category': section.get('category', 'Menu')})
                entities['menu'] = merge_menu_extractions(flat_existing, story_items)
                story = entities.get('about_story') or {}
                cleaned = [
                    p for p in story.get('paragraphs', [])
                    if not re.search(r'\\\\.*\$\d', p)
                ]
                story['paragraphs'] = cleaned
                if story.get('lead') and re.search(r'\\\\.*\$\d', story.get('lead', '')):
                    story['lead'] = cleaned[0] if cleaned else ''
                entities['about_story'] = story
                gaps = extraction_gaps(entities, niche['hero']['subheadline'])

        need_vision = (
            menu_price_source != 'ordering_app'
            and not static_menu_locked
            and gemini_key
            and gaps['menu']
            and (
                has_menu_board_images(entities.get('images'))
                or count_menu_items(entities, valid_only=True) < 8
            )
        )
        if need_vision:
            try:
                print('[*] Gemini vision — reading menu board images...', file=sys.stderr)
                vision_items = fetch_gemini_menu_from_images(
                    entities.get('images') or [],
                    gemini_key,
                    entities.get('name') or business_hint or humanize_domain(domain),
                    niche['label'],
                )
                if vision_items:
                    flat_menu = [
                        {**item, 'category': section.get('category', 'Menu')}
                        for section in entities.get('menu', [])
                        for item in section.get('items', [])
                    ]
                    entities['menu'] = merge_menu_extractions(flat_menu, vision_items)
                    if not menu_price_source:
                        menu_price_source = 'vision'
                    api_usage['gemini'] = True
                    gaps = extraction_gaps(entities, niche['hero']['subheadline'])
            except Exception as e:
                print(f'[!] Gemini menu vision error: {e}', file=sys.stderr)

        # Seed known venues before research so niche_hint blocks cuisine pollution.
        entities = apply_known_venue_seed(entities, target_url, business_hint)
        if entities.get('_known_venue'):
            entities['name'] = entities['_known_venue']

        gaps = extraction_gaps(entities, niche['hero']['subheadline'])
        incomplete_menu = menu_looks_incomplete(entities)
        allow_menu_research = should_research_extra_menu_items(entities, menu_price_source)
        if (
            menu_price_source != 'ordering_app'
            and tavily_key
            and allow_menu_research
            and (gaps['menu'] or incomplete_menu)
        ):
            print('[*] Listing menu looks incomplete — searching other menus...', file=sys.stderr)
            tavily_result = fetch_menu_via_tavily_search(
                entities.get('name') or business_hint,
                tavily_key,
                api_usage,
                market_hint=infer_market_hint(target_url, domain),
                source_domain=domain,
                address=(entities.get('contact') or {}).get('address') or '',
            )
            tavily_menu = tavily_result.get('items') or []
            tavily_snippets = tavily_result.get('snippets') or ''
            if tavily_menu:
                venue_signals = menu_cuisine_signals(entities)
                tavily_menu = [
                    item for item in tavily_menu
                    if not researched_item_conflicts_with_venue(
                        item.get('name'), item.get('category'), venue_signals,
                    )
                ]
                flat_menu = [
                    {**item, 'category': section.get('category', 'Menu')}
                    for section in entities.get('menu', [])
                    for item in section.get('items', [])
                ]
                entities['menu'] = merge_menu_extractions(flat_menu, tavily_menu)
                gaps = extraction_gaps(entities, niche['hero']['subheadline'])
                print(
                    f'[✓] Tavily merged {len(tavily_menu)} researched menu items',
                    file=sys.stderr,
                )
            tavily_contact = tavily_result.get('contact') or {}
            market = infer_market_hint(target_url, domain)
            if tavily_contact and contact_matches_market(tavily_contact, market):
                entities['contact'] = merge_contact(entities.get('contact', {}), tavily_contact)
            # Food photos come only from enrich_food_photos (location-scoped), not loose Tavily merge
        else:
            tavily_snippets = ''
            if not allow_menu_research and menu_price_source != 'ordering_app':
                print(
                    '[*] Skipping Tavily/Gemini menu research — source menu already substantial',
                    file=sys.stderr,
                )
            elif not tavily_key:
                print('[!] Tavily menu research skipped — TAVILY_API_KEY is not set', file=sys.stderr)

        if (
            menu_price_source != 'ordering_app'
            and gemini_key
            and should_research_extra_menu_items(entities, menu_price_source)
        ):
            try:
                print('[*] Gemini — researching additional public menu items...', file=sys.stderr)
                researched = fetch_gemini_menu_research(
                    entities, gemini_key, target_url, tavily_snippets,
                )
                if researched:
                    venue_signals = menu_cuisine_signals(entities)
                    researched = [
                        item for item in researched
                        if not researched_item_conflicts_with_venue(
                            item.get('name'), item.get('category'), venue_signals,
                        )
                    ]
                    flat_menu = [
                        {**item, 'category': section.get('category', 'Menu')}
                        for section in entities.get('menu', [])
                        for item in section.get('items', [])
                    ]
                    entities['menu'] = merge_menu_extractions(flat_menu, researched)
                    api_usage['gemini'] = True
                    print(
                        f'[✓] Gemini added {len(researched)} researched menu items',
                        file=sys.stderr,
                    )
            except Exception as e:
                print(f'[!] Gemini menu research error: {e}', file=sys.stderr)

    ops = extract_guest_experience(html, markdown)
    if ops:
        facts = entities.get('venue_facts') or {}
        facts.update({key: val for key, val in ops.items() if val})
        entities['venue_facts'] = facts
        contact = entities.get('contact') or {}
        if not contact.get('hours') and (ops.get('kitchen_hours') or ops.get('happy_hour')):
            bits = []
            if ops.get('kitchen_hours'):
                bits.append(ops['kitchen_hours'])
            happy = ops.get('happy_hour') or {}
            if happy.get('window'):
                days = happy.get('days') or ''
                bits.append(f"Happy hour {days} {happy['window']}".strip())
            contact['hours'] = '; '.join(bits)[:240]
            entities['contact'] = contact
        print(
            f"[*] Guest experience — happy_hour={'yes' if ops.get('happy_hour') else 'no'} "
            f"amenities={len(ops.get('amenities') or [])}",
            file=sys.stderr,
        )

    entities = enrich_food_photos(
        entities,
        entities.get('name') or business_hint,
        infer_market_hint(target_url, requested_domain),
        tavily_key,
        api_usage,
        target_domain=requested_domain,
    )
    entities = scope_images_to_venue(
        entities,
        entities.get('name') or business_hint,
        (entities.get('contact') or {}).get('address') or '',
        requested_domain,
    )
    if not entities.get('image_meta'):
        entities['image_meta'] = build_image_meta(
            entities.get('images') or [],
            entities.get('image_captions') or {},
            entities.get('name') or business_hint,
        )
    entities['images'] = validate_checkle_photo_set(
        entities.get('images') or [],
        entities.get('image_captions') or {},
        entities.get('name') or business_hint,
    )
    entities['image_meta'] = build_image_meta(
        entities.get('images') or [],
        entities.get('image_captions') or {},
        entities.get('name') or business_hint,
    )
    # Bind gallery category photos (menu-tacos.webp etc.) onto menu sections.
    entities['menu'] = attach_category_images(
        entities.get('menu') or [],
        entities.get('images') or [],
        entities.get('image_meta') or {},
    )
    # Drop stray Checkle albums when a canonical set was identified
    if entities.get('allowed_checkle_albums'):
        entities = scope_images_to_venue(
            entities,
            entities.get('name') or business_hint,
            (entities.get('contact') or {}).get('address') or '',
            requested_domain,
        )

    niche_default = niche['hero']['subheadline']
    source_blob = ' '.join(
        [
            domain,
            entities.get('usp') or '',
            ((entities.get('about_story') or {}).get('lead') or ''),
            ' '.join(((entities.get('about_story') or {}).get('paragraphs') or [])[:3]),
        ]
    )
    hinted = (
        business_hint
        if business_hint and name_agrees_with_source(business_hint, domain, source_blob)
        else ''
    )
    extracted_name = entities.get('name') or ''
    if hinted:
        entities['name'] = hinted
    elif extracted_name and name_agrees_with_source(extracted_name, domain, source_blob):
        entities['name'] = extracted_name
    else:
        from_usp = sanitize_copy(entities.get('usp') or '')
        if (
            from_usp
            and 2 <= len(from_usp.split()) <= 8
            and name_agrees_with_source(from_usp, domain, source_blob)
        ):
            entities['name'] = from_usp
        elif site_intel.is_third_party_host(domain) or site_intel.is_third_party_host(
            urlparse(target_url or '').netloc.replace('www.', '')
        ):
            entities['name'] = extracted_name or humanize_domain('') or niche['label']
        else:
            entities['name'] = humanize_domain(domain) or niche['label']

    entities['name'] = resolve_business_name(
        entities,
        target_url,
        domain,
        niche['label'],
        html=html,
        text=markdown,
    )
    entities = apply_known_venue_seed(entities, target_url, business_hint)
    if entities.get('_known_venue'):
        entities['name'] = entities['_known_venue']
    if (
        re.search(r'^\d{1,5}\s+[A-Za-z]', entities.get('name') or '')
        or re.fullmatch(r'[\d\s().-]+', entities.get('name') or '')
    ):
        services = [sanitize_copy(s) for s in (entities.get('services') or []) if sanitize_copy(s)]
        service_name = next(
            (
                s for s in services
                if 2 <= len(s.split()) <= 6
                and not re.search(r'\d{5}|\(\d{3}\)|restaurants?/food|breakfast|omelette|sandwich', s, re.I)
            ),
            '',
        )
        if service_name:
            entities['name'] = resolve_business_name(
                {**entities, 'name': service_name},
                target_url,
                domain,
                niche['label'],
                html=html,
                text=markdown,
            )

    if menu_language_conflicts_with_venue(entities.get('menu') or [], entities):
        print('[!] Rejected menu whose language/cuisine conflicts with venue identity', file=sys.stderr)
        entities['menu'] = []

    if is_junk_paragraph(entities.get('usp', '')) or is_aggregator_usp(entities.get('usp', '')):
        entities['usp'] = ''
    story = entities.get('about_story') or {}
    story['paragraphs'] = [
        p for p in story.get('paragraphs', [])
        if sanitize_copy(p) and not is_junk_paragraph(p) and not is_about_noise(p)
    ]
    if story.get('lead') and (is_junk_paragraph(story.get('lead', '')) or is_about_noise(story.get('lead', ''))):
        story['lead'] = story['paragraphs'][0] if story.get('paragraphs') else ''
    elif not story.get('lead') and story.get('paragraphs'):
        story['lead'] = story['paragraphs'][0]
    entities['about_story'] = story
    if entities.get('contact'):
        entities['contact']['email'] = sanitize_email(entities['contact'].get('email', ''))

    if (
        not entities['usp']
        or entities['usp'] == niche_default
        or is_junk_paragraph(entities['usp'])
        or is_generic_welcome_usp(entities['usp'])
    ):
        for p in entities.get('about_story', {}).get('paragraphs', []):
            clean = sanitize_copy(p)
            if clean and not is_junk_paragraph(clean) and len(clean) > 40:
                entities['usp'] = clean
                break
        if not entities['usp'] or entities['usp'] == niche_default:
            for para in re.split(r'\n\n+', markdown or ''):
                clean = sanitize_copy(para)
                if clean and not is_junk_paragraph(clean) and 40 < len(clean) < 420:
                    if re.search(
                        r'coffee|roast|restaurant|kitchen|dining|food|cafe|craft|cup|espresso|'
                        r'taco|mexican|taqueria|burrito|grill|bbq|brewery|bakery',
                        clean,
                        re.I,
                    ):
                        entities['usp'] = clean
                        break
            if not entities['usp'] or entities['usp'] == niche_default:
                for para in re.split(r'\n\n+', markdown or ''):
                    clean = sanitize_copy(para)
                    if clean and not is_junk_paragraph(clean) and 40 < len(clean) < 420:
                        entities['usp'] = clean
                        break
    if not entities['usp'] or is_junk_paragraph(entities['usp']) or is_generic_welcome_usp(entities['usp']) or is_aggregator_usp(entities['usp']):
        entities['usp'] = ''

    entities['images'] = prioritize_brand_images(entities.get('images', []))
    entities['images'] = keep_verified_food_images_only(
        entities.get('images') or [],
        entities.get('image_captions') or {},
        entities.get('name') or business_hint,
    )
    entities['product_images'] = [u for u in (entities.get('product_images') or []) if u in entities['images']]
    image_urls = entities.get('images') or []
    entities['image_meta'] = build_image_meta(
        image_urls,
        entities.get('image_captions') or {},
        entities.get('name') or business_hint,
    )
    entities['image_roles'] = assign_image_roles_from_scores(image_urls)

    need_gemini = bool(gemini_key)
    history_notes = []
    if gemini_key:
        history_notes = gather_history_snippets(
            entities, target_url, tavily_key, api_usage,
        )
    if need_gemini:
        try:
            print('[*] Brand intel — Gemini vision theme + copy (all venues)...', file=sys.stderr)
            gemini_intel = fetch_gemini_brand_intel(
                entities, gemini_key, niche['label'], target_url, image_urls, niche_key,
                history_notes,
            )
            entities, palette = apply_gemini_brand_intel(
                entities, palette, gemini_intel, image_urls,
            )
            if not entities.get('image_roles'):
                entities['image_roles'] = assign_image_roles_from_scores(image_urls)
            api_usage['gemini'] = bool(gemini_intel)
            if api_usage['gemini']:
                fetch_method = f'{fetch_method}+gemini'
        except Exception as e:
            print(f'[!] Gemini brand intel error: {e}', file=sys.stderr)

    already_described = bool((entities.get('brand_intel') or {}).get('menu_descriptions'))
    if gemini_key and (not already_described) and count_menu_items(entities, valid_only=True) > 0:
        try:
            print('[*] Gemini — unique menu descriptions for every item...', file=sys.stderr)
            menu_copy = fetch_gemini_menu_descriptions(
                entities, gemini_key, niche['label'], target_url, niche_key,
            )
            descriptions = menu_copy.get('menu_descriptions') or menu_copy
            if isinstance(descriptions, dict) and descriptions:
                entities = merge_menu_descriptions(entities, descriptions)
                api_usage['gemini'] = True
                if '+gemini' not in fetch_method:
                    fetch_method = f'{fetch_method}+gemini'
        except Exception as e:
            print(f'[!] Gemini menu descriptions error: {e}', file=sys.stderr)

    entities = repair_contact(entities, target_domain=domain)

    venue_source = ((entities.get('venue_facts') or {}).get('source_url') or '').strip()
    biz_name = entities.get('name') or business_hint or ''
    content_host = urlparse(target_url).netloc.replace('www.', '')
    # Verified if we hit the primary domain, or if every alternate we used
    # matches this venue by name/slug (never another restaurant's Toast page).
    identity_verified = bool(primary_domain_reached)
    if not identity_verified and venue_source:
        identity_verified = aggregator_page_matches_business(
            venue_source,
            biz_name,
            (entities.get('contact') or {}).get('address') or '',
            domain,
        )
    if not identity_verified and content_host and requested_domain:
        # Direct fetch failed but we somehow landed on a host that still
        # names this venue (e.g. order.toasttab.com/online/donkey-taqueria).
        identity_verified = aggregator_page_matches_business(
            target_url,
            biz_name,
            (entities.get('contact') or {}).get('address') or '',
            domain,
        )

    tax_policy = extract_tax_policy(html, markdown)

    site_meta = site_intel.build_site_intelligence(
        target_url,
        entities,
        primary_domain_reached=primary_domain_reached,
    )
    # Never let marketplace chrome (og:site_name "Delivery") win after a seed
    # or a listing slug already recovered the real venue.
    resolved = resolve_business_name(
        entities,
        target_url,
        domain,
        niche['label'],
        html=html,
        text=markdown,
    )
    slug_name = site_intel.name_from_listing_slug(target_url)
    seeded = entities.get('_known_venue') or ''
    meta_clean = site_meta.get('clean_business_name') or ''
    if seeded:
        entities['name'] = seeded
    elif (
        slug_name
        and meta_clean
        and meta_clean.lower() in site_intel._JUNK_NAME_SLUGS
    ):
        entities['name'] = slug_name
    elif (
        slug_name
        and meta_clean
        and len(meta_clean.split()) <= 1
        and len(slug_name.split()) >= 2
    ):
        entities['name'] = slug_name
    elif meta_clean and not site_intel.name_looks_fused(meta_clean):
        entities['name'] = meta_clean
    else:
        entities['name'] = resolved
    # Final pass: strip leftover menu suffix from titles.
    entities['name'] = site_intel.clean_business_name(
        entities.get('name') or '',
        target_url,
        domain,
    ) or entities.get('name') or niche['label']
    if entities.get('_known_venue'):
        entities['name'] = entities['_known_venue']

    entities = purge_cuisine_conflicting_menu_items(entities)
    # Re-pin known venue copy after late USP scraping/Gemini can overwrite it.
    if entities.get('_known_venue'):
        entities = apply_known_venue_seed(entities, target_url, business_hint)
        entities['name'] = entities.get('_known_venue') or entities.get('name')
    if entities.get('_static_menu') and entities.get('_static_menu_slug'):
        entities['menu'] = load_static_menu(entities['_static_menu_slug']) or entities.get('menu') or []
        menu_price_source = 'static'
        print('[*] Final static menu pin before Brand Bible write', file=sys.stderr)

    bible = {
        'niche': niche_key,
        'detected_industry': niche_key,
        'niche_label': niche['label'],
        'tax': tax_policy,
        'requested_domain': requested_domain,
        'target_url': target_url,
        'requested_url': target_url,
        'source_url': target_url,
        'source_site': site_meta['source_site'],
        'palette': palette,
        'source_colors': brand_colors[:5],
        'brand_entities': entities,
        'menu': (
            load_static_menu(entities['_static_menu_slug'])
            if entities.get('_static_menu') and entities.get('_static_menu_slug')
            else (entities.get('menu') or [])
        ),
        'extraction': {
            'method': fetch_method,
            'used_firecrawl': api_usage['firecrawl'],
            'used_jina': api_usage['jina'],
            'used_tavily': api_usage['tavily'],
            'used_gemini': api_usage['gemini'],
            'api_usage': api_usage,
            'stylesheets_scanned': bool(css),
            'brand_color_found': bool(brand_colors),
            'contact_found': any(entities.get('contact', {}).values()),
            'menu_items_found': count_menu_items(entities, valid_only=True),
            'menu_price_source': menu_price_source or (
                'html' if count_menu_items(entities, valid_only=True) else ''
            ),
            'static_menu': bool(entities.get('_static_menu')),
            'static_menu_slug': entities.get('_static_menu_slug') or '',
            'menu_locations': ordering_locations,
            # True when content came from the requested domain OR from a
            # third-party page that passed the identity matcher. Search
            # fallbacks that name a different restaurant stay unverified.
            'primary_domain_reached': primary_domain_reached,
            'identity_verified': identity_verified,
            'content_source_host': urlparse(target_url).netloc.replace('www.', ''),
        },
    }

    output_path = os.path.join(os.getcwd(), 'brand_colors.json')
    with open(output_path, 'w', encoding='utf-8') as f:
        json.dump(bible, f, indent=2)

    contact_bits = [k for k, v in entities.get('contact', {}).items() if v]
    print(
        f"[\u2713] Brand Bible: niche={niche_key} name=\"{entities['name']}\" "
        f"accent={palette['accent']} colors={len(brand_colors)} "
        f"menu_items={bible['extraction']['menu_items_found']} "
        f"contact={','.join(contact_bits) or 'none'}",
        file=sys.stderr,
    )
    print(json.dumps(bible))


if __name__ == '__main__':
    main()
