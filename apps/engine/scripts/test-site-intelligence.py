"""Site intelligence + platform menu category tests."""
from __future__ import annotations

import importlib.util
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

spec = importlib.util.spec_from_file_location('extract_brand', os.path.join(HERE, 'extract_brand.py'))
eb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(eb)

import site_intelligence as si

failures = []


def check(label, actual, expected):
    if actual != expected:
        failures.append('%s: expected %r, got %r' % (label, expected, actual))
    else:
        print('  ok  %s' % label)


print('[site-intelligence] classify_source_site')
check(
    'allmenus is menu aggregator',
    si.classify_source_site('https://www.allmenus.com/mi/wyoming/665141-agons-restaurant/menu/')['type'],
    'menu_aggregator',
)
check(
    'hubbiz is directory',
    si.classify_source_site('https://shelleys-kitchen.hub.biz/')['type'],
    'directory_listing',
)
check(
    'owned domain',
    si.classify_source_site('https://www.shellieskitchen.com/', primary_domain_reached=True)['type'],
    'owned_site',
)

print('[site-intelligence] clean_business_name')
check(
    'allmenus title cleaned',
    si.clean_business_name("Agon's Restaurant menu - Wyoming MI 49509", 'https://www.allmenus.com/x'),
    "Agon's Restaurant",
)

print('[site-intelligence] recommend_launch_domain')
rec = si.recommend_launch_domain("Agon's Restaurant", '2375 Clyde Park Ave SW, Wyoming, MI 49509')
check('primary domain present', bool(rec['primary'].endswith('.com')), True)
check('slug generated', bool(rec['business_slug']), True)

print('[site-intelligence] platform menu categories')
check('grubhub promo rejected', eb.is_platform_menu_category('Why Use Grubhub'), True)
check('breakfast kept', eb.is_platform_menu_category('Breakfast'), False)
check(
    'omelet category inferred',
    eb.normalize_menu_category('Cheese Omelet with Cheese', 'Why Use Grubhub'),
    'Omelets',
)
check(
    'gyro category inferred',
    eb.normalize_menu_category('Chicken Gyro Sandwich', 'Why Use Grubhub'),
    'Sandwiches',
)

print('[site-intelligence] aggregator usp')
check(
    'allmenus blurb rejected',
    eb.is_aggregator_usp('Through online ordering, we connect hungry people with the best local restaurants.'),
    True,
)
check(
    'hub.biz mention rejected',
    eb.is_aggregator_usp('Read the full listing on hub.biz for this restaurant.'),
    True,
)

print('[site-intelligence] menu board + ordering hosts')
sq = 'https://images.squarespace-cdn.com/content/mitten+brewing+menu+august+2024+page+1.png'
check('squarespace menu page png', eb.is_menu_board_image(sq), True)
check('toast is ordering platform', si.is_ordering_platform_host('order.toasttab.com'), True)
check('owned site is not directory', si.is_directory_listing_host('donkeytaqueria.com'), False)
html = '<a href="https://order.toasttab.com/online/donkey-taqueria">Order</a>'
check(
    'ordering link discovered',
    'donkey-taqueria' in (eb.discover_ordering_links(html, 'https://donkeytaqueria.com/')[0] or ''),
    True,
)

print('[site-intelligence] listing profile')
HUB_SAMPLE = """
Shellies Kitchen
1140 Burton St SW
Wyoming,MI 49509 - Kent County
(402) 878-6678
Established in 1994, Shellies Kitchen is located at 1140 Burton St SW in Wyoming, MI - Kent County and is a business listed in the categories Restaurants/Food & Dining.
"""
hub = eb.extract_listing_profile('', HUB_SAMPLE, 'https://shelleys-kitchen.hub.biz/')
check('hub phone rejected out-of-state', hub['phone'], '')
check('hub year', hub['year_started'], '1994')
check('hub address has burton', '1140 Burton' in (hub['address'] or ''), True)
check('hub about kept', 'Established in 1994' in (hub['about'] or ''), True)

AGON_SAMPLE = """
(877) 585-1085
We make ordering easy. Learn more
Agon's Restaurant
2375 Clyde Park Avenue Southwest, Wyoming, MI 49509
(616) 531-7672
"""
agon = eb.extract_listing_profile('', AGON_SAMPLE, 'https://www.allmenus.com/mi/wyoming/x')
check('agon skips toll-free', agon['phone'], '(616) 531-7672')
check('agon address has clyde', 'Clyde Park' in (agon['address'] or ''), True)
check('agon address not junk', 'learn more' not in (agon['address'] or '').lower(), True)

check(
    'timestamp hours rejected',
    eb.is_plausible_hours('Tue, 18 Aug 2026 12:05:54'),
    False,
)

nested = '<div class="about">' + ('<div class="paragraph">' * 80) + 'x' * 200 + ('</div>' * 40)
story = eb.extract_about_story(nested, '', listing=True)
check('listing about skips nested html', story['paragraphs'] == [], True)

print('[site-intelligence] allmenus menu extraction')
allmenus_sample = '''
<div class="h4 category-name menu-section-title">Breakfast</div>
<ul class="menu-items-list unordered-list">
  <li class="menu-items">
    <div class="h6 item-main">
      <span class="item-title">1 Egg and Toast</span>
      <span class="item-price">
        $2.50
      </span>
    </div>
    <p class="description"></p>
  </li>
</ul>
'''
menu_items = eb.extract_menu_from_html(allmenus_sample)
check('allmenus parses one item', len(menu_items) >= 1, True)
check('allmenus first item name', (menu_items[0].get('name') if menu_items else ''), '1 Egg and Toast')
check('allmenus first item price', (menu_items[0].get('price') if menu_items else ''), '2.50')

allmenus_short = allmenus_sample.replace('1 Egg and Toast', 'Hash Browns').replace('$2.50', '$2.00')
short_items = eb.extract_menu_from_html(allmenus_short)
check('allmenus keeps short dish names', len(short_items) >= 1, True)
check('allmenus short name preserved', (short_items[0].get('name') if short_items else ''), 'Hash Browns')

print('[site-intelligence] listing slug name')
check(
    'allmenus slug resolves to restaurant name',
    si.name_from_listing_slug('https://www.allmenus.com/mi/wyoming/665141-agons-restaurant/menu/'),
    "Agon's Restaurant",
)
check(
    'hubbiz subdomain is the venue name',
    si.name_from_listing_slug('https://shelleys-kitchen.hub.biz/app/online-menu'),
    "Shelley's Kitchen",
)
check(
    'online path slug is not the name',
    si.name_from_listing_slug('https://example.com/app/online-menu'),
    '',
)

print('[site-intelligence] extraction gaps still defined')
gaps = eb.extraction_gaps({'menu': [], 'contact': {}, 'usp': '', 'about_story': {}})
check('extraction_gaps returns menu flag', gaps.get('menu'), True)
check(
    'incomplete breakfast menu flagged',
    eb.menu_looks_incomplete({
        'menu': [{'category': 'Breakfast', 'items': [
            {'name': 'Eggs and Toast', 'price': '3.65'},
            {'name': "Shelley's Omelette", 'price': '8.65'},
        ]}],
    }),
    True,
)

fishery_menu = {
    'name': 'The Fishery',
    '_niche_hint': 'seafood',
    'menu': [
        {'category': 'Lunch Baskets', 'items': [
            {'name': 'Fish & Chips (Cod)', 'price': '6.60'},
            {'name': 'Smelt Basket', 'price': '6.60'},
            {'name': 'Lake Perch Basket', 'price': '12.00'},
            {'name': 'Shrimp Basket', 'price': '9.43'},
        ]},
        {'category': 'Dinners', 'items': [
            {'name': 'Walleye', 'price': '13.25'},
            {'name': 'Lake Perch', 'price': '15.10'},
            {'name': 'Orange Roughy', 'price': '12.75'},
            {'name': 'Atlantic Cod', 'price': '8.44'},
            {'name': 'Clam Strip', 'price': '8.44'},
            {'name': 'Shrimp', 'price': '13.75'},
        ]},
        {'category': 'Sides', 'items': [
            {'name': 'Dinner Fries (1 Lb.)', 'price': '4.00'},
            {'name': 'Beer Batter Onion Rings', 'price': '4.00'},
        ]},
        {'category': 'Cooler Items', 'items': [
            {'name': 'Soft Drinks', 'price': '1.25'},
            {'name': 'Bottled Water', 'price': '1.00'},
        ]},
    ],
}
check(
    'seafood SP menu not incomplete without drinks rail',
    eb.menu_looks_incomplete({
        'name': 'The Fishery',
        'menu': [
            {'category': 'Lunch Baskets', 'items': [
                {'name': 'Fish & Chips (Cod)', 'price': '6.60'},
                {'name': 'Smelt Basket', 'price': '6.60'},
                {'name': 'Lake Perch Basket', 'price': '12.00'},
                {'name': 'Shrimp Basket', 'price': '9.43'},
            ]},
            {'category': 'Dinners', 'items': [
                {'name': 'Walleye', 'price': '13.25'},
                {'name': 'Lake Perch', 'price': '15.10'},
                {'name': 'Atlantic Cod', 'price': '8.44'},
                {'name': 'Shrimp', 'price': '13.75'},
                {'name': 'Smelt', 'price': '8.44'},
                {'name': 'Clam Strip', 'price': '8.44'},
            ]},
            {'category': 'Sides', 'items': [
                {'name': 'Dinner Fries', 'price': '4.00'},
                {'name': 'Onion Rings', 'price': '4.00'},
            ]},
        ],
    }),
    False,
)
check(
    'substantial seafood menu skips research',
    eb.should_research_extra_menu_items(fishery_menu, 'html'),
    False,
)
check(
    'pizza invent conflicts with seafood venue',
    eb.researched_item_conflicts_with_venue(
        'Margherita Pizza', 'Pizza', eb.menu_cuisine_signals(fishery_menu),
    ),
    True,
)
check(
    'perch dinner does not conflict with seafood venue',
    eb.researched_item_conflicts_with_venue(
        'Lake Perch Dinner', 'Dinners', eb.menu_cuisine_signals(fishery_menu),
    ),
    False,
)
check(
    'single-token fishery aggregator needs city',
    eb.aggregator_page_matches_business(
        'https://www.allmenus.com/ny/brooklyn/123-the-fishery/menu/',
        'The Fishery',
        '3645 Byron Center Ave SW, Wyoming, MI 49519',
    ),
    False,
)
check(
    'fishery seed matches singleplatform slug',
    eb.apply_known_venue_seed(
        {'name': 'The Fishery', 'contact': {}},
        'https://places.singleplatform.com/the-fishery-2/menu',
        '',
    ).get('_known_venue'),
    'The Grand Rapids Fishery',
)
check(
    'static fishery menu loads exact item count',
    sum(
        len(s.get('items') or [])
        for s in (eb.load_static_menu('grand-rapids-fishery') or [])
    ),
    41,
)
check(
    'static fishery menu has walleye lunch basket',
    any(
        i.get('name') == 'Walleye Lunch Basket'
        for s in eb.load_static_menu('grand-rapids-fishery')
        for i in (s.get('items') or [])
    ),
    True,
)
check(
    'fishery seed locks static menu',
    eb.apply_known_venue_seed(
        {'name': 'Menus for The Fishery', 'contact': {}},
        'https://places.singleplatform.com/the-fishery-2/menu',
        '',
    ).get('_static_menu'),
    True,
)
check(
    'menus for prefix stripped',
    si.clean_business_name(
        'Menus for The Fishery',
        'https://places.singleplatform.com/the-fishery-2/menu',
    ),
    'The Fishery',
)
check(
    'pizza section purged on seafood menu',
    len(eb.purge_cuisine_conflicting_menu_items({
        'name': 'The Fishery',
        '_niche_hint': 'seafood',
        'menu': [
            {'category': 'Pizza', 'items': [
                {'name': 'Traditional White Pizza', 'price': '10'},
                {'name': 'Caprese Pizza', 'price': '12'},
            ]},
            {'category': 'Dinner', 'items': [
                {'name': 'Shrimp Basket', 'price': '9.43'},
            ]},
        ],
    }).get('menu') or []),
    1,
)
check(
    'order.com glue slug yields fishery name',
    si.name_from_listing_slug(
        'https://www.order.com/glue/the-grand-rapids-fishery-menu/706',
    ),
    'The Grand Rapids Fishery',
)
check(
    'order.com restaurant path yields fishery name',
    si.name_from_listing_slug(
        'https://www.order.com/order/restaurant/the-grand-rapids-fishery-menu/706',
    ),
    'The Grand Rapids Fishery',
)
check(
    'og Delivery is junk for order.com slug',
    si.clean_business_name(
        'Delivery',
        'https://www.order.com/order/restaurant/the-grand-rapids-fishery-menu/706',
    ),
    'The Grand Rapids Fishery',
)
check(
    'resolve prefers fishery slug over Delivery',
    eb.resolve_business_name(
        {'name': 'Delivery'},
        'https://www.order.com/order/restaurant/the-grand-rapids-fishery-menu/706',
        'order.com',
        'Food & Restaurant',
    ),
    'The Grand Rapids Fishery',
)
check(
    'platform lettuce asset rejected',
    eb.is_platform_chrome_image('https://www.order.com/assets/imgs/lettuce-1.png'),
    True,
)
check(
    'order.com glue rewrites to restaurant mirror',
    eb.normalize_order_com_url(
        'https://www.order.com/glue/the-grand-rapids-fishery-menu/706',
    ),
    'https://www.order.com/order/restaurant/the-grand-rapids-fishery-menu/706',
)
sample_order = '''
#### Seafood Lunch Baskets
Fish & Chips (Cod) Lunch Basket
$14.39
Lake Perch Lunch Basket
$25.69
#### Fish Dinners
Cod Dinner
$16.89
'''
order_items = eb.extract_order_com_menu('', sample_order)
check('order.com parser finds lunch basket', any('Perch' in i['name'] for i in order_items), True)
check('order.com parser finds dinner', any(i['name'] == 'Cod Dinner' for i in order_items), True)
seeded = eb.apply_known_venue_seed({'name': 'Order', 'contact': {}}, 'https://www.order.com/glue/the-grand-rapids-fishery-menu/706')
check('fishery seed sets canonical name', seeded.get('name'), 'The Grand Rapids Fishery')
check('fishery seed sets Wyoming address', 'Wyoming' in (seeded.get('contact') or {}).get('address', ''), True)
check(
    'copyright line yields venue name',
    si.name_from_copyright("Copyright © 2026 Chubby's Bar & Grill, all rights reserved."),
    "Chubby's Bar & Grill",
)
check(
    'fused label is detected',
    si.name_looks_fused('Chubbysbarand Grill'),
    True,
)
check(
    'allmenus shellies slug matches Shelley Kitchen',
    eb.aggregator_page_matches_business(
        'https://www.allmenus.com/mi/wyoming/394123-shellies-kitchen/menu/',
        "Shelley's Kitchen",
        '1140 Burton St SW, Wyoming, MI 49509',
        'shelleys-kitchen.hub.biz',
    ),
    True,
)
check(
    'wrong-city allmenus page is rejected',
    eb.aggregator_page_matches_business(
        'https://www.allmenus.com/ca/oakland/999-shelleys-cafe/menu/',
        "Shelley's Kitchen",
        '1140 Burton St SW, Wyoming, MI 49509',
        'shelleys-kitchen.hub.biz',
    ),
    False,
)
heading_html = '''
<title>Entrees | Chubby's Bar & Grill</title>
<h1>Entrees</h1>
<h2>Flame Grilled Sirloin</h2>
<p>USDA Choice, center cut 10 oz. steak grilled to order</p>
<h2>Teriyaki Chicken</h2>
<p>Grilled chicken breasts glazed with teriyaki sauce</p>
'''
heading_items = eb.extract_menu_from_heading_blocks(heading_html)
check('heading menu finds sirloin', any(i['name'] == 'Flame Grilled Sirloin' for i in heading_items), True)
sirloin = next((i for i in heading_items if i['name'] == 'Flame Grilled Sirloin'), {})
check('heading menu keeps unpriced dishes', bool(sirloin.get('desc')), True)
ops = eb.extract_guest_experience(
    '',
    "Happy hour lasts from 2:00 - 6:00 p.m., Monday through Friday. The kitchen closes at 11pm. Golden Tee machine and TouchTunes.",
)
check('happy hour window extracted', '2:00' in (ops.get('happy_hour') or {}).get('window', ''), True)
check('kitchen hours extracted', '11' in (ops.get('kitchen_hours') or ''), True)
check('entertainment amenities extracted', 'Golden Tee' in (ops.get('amenities') or []), True)
fused = eb.enrich_menu_with_brochure_copy(
    [{'category': 'Entrees', 'items': [{'name': 'Flame Grilled Sirloin', 'price': '18.00', 'desc': ''}]}],
    [{'category': 'Entrees', 'items': [{'name': 'Flame Grilled Sirloin', 'price': '', 'desc': 'USDA Choice center cut steak'}]}],
)
check(
    'shell fusion keeps price and adds brochure desc',
    fused[0]['items'][0].get('price') == '18.00' and 'USDA' in (fused[0]['items'][0].get('desc') or ''),
    True,
)
ast = eb.annotate_menu_ast_fields({'name': 'Catch of the Day', 'price': 'Market', 'desc': 'Ask your server', 'category': 'Dinner'})
check('market price flagged on menu AST', bool(ast.get('market_price')), True)
check('dinner daypart inferred', ast.get('daypart'), 'dinner')
nav_urls = eb.discover_nav_menu_urls(
    'https://chubbysbarandgrill.com/',
    '<nav><a href="/entrees">Entrees</a><a href="/drinks">Drinks</a><a href="/careers">Careers</a></nav>',
)
check('nav crawl finds entrees', any('/entrees' in u for u in nav_urls), True)
check('nav crawl skips careers', not any('career' in u for u in nav_urls), True)

if failures:
    print('\nFAILED:')
    for f in failures:
        print(' ', f)
    sys.exit(1)

print('\nAll site-intelligence tests passed.')
