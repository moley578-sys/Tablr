#!/usr/bin/env python3
"""Ordering-app menu reader — structural parse against saved OrderCounter markup."""
from __future__ import annotations

import os
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
import extract_brand as eb  # noqa: E402


# Minimal OrderCounter-shaped fragment: category + two priced cards.
SAMPLE_MENU = """
<div id="category1" name="Tacos" class="oo-category-container">
  <div class="h3 CustomCategoryNameCSS">Tacos</div>
  <div class="ModalLink MenuButtonModal col-md-6" data-id="1">
    <div class="oo-card-header MenuButtonNameCSS">Taco Asada/Steak</div>
    <div class="oo-card-middle MenuButtonDescCSS">On corn tortilla</div>
    <div class="oo-card-float-topright CustomMenuPriceCSS" data-value="$4.19">$4.19</div>
  </div>
  <div class="ModalLink MenuButtonModal col-md-6" data-id="2">
    <div class="oo-card-header MenuButtonNameCSS">Taco Camaron/Shrimp</div>
    <div class="oo-card-middle MenuButtonDescCSS"></div>
    <div class="oo-card-float-topright CustomMenuPriceCSS" data-value="$4.39">$4.39</div>
  </div>
</div>
<div id="category2" name="Quesadillas" class="oo-category-container">
  <div class="h3 CustomCategoryNameCSS">Quesadillas</div>
  <div class="ModalLink MenuButtonModal col-md-6" data-id="3">
    <div class="oo-card-header MenuButtonNameCSS">Quesadilla Grande Asada/Steak</div>
    <div class="oo-card-float-topright CustomMenuPriceCSS" data-value="$12.83">$12.83</div>
  </div>
</div>
"""

SAMPLE_LOCATIONS = """
<div id="LocationListWrapper">
  <div class="location-card SelectLocationBtn" data-id="285" role="button">
    <div class="location-card-name">Tacos El Caporal - Burton</div>
    <div class="location-card-address">1260 Burton St SW</div>
    <div class="location-card-address">Wyoming, MI 49509</div>
  </div>
  <div class="location-card SelectLocationBtn" data-id="364" role="button">
    <div class="location-card-name">Tacos El Caporal - Burlingame</div>
    <div class="location-card-address">2930 Burlingame Ave SW</div>
    <div class="location-card-address">Wyoming, MI 49509</div>
  </div>
</div>
<script>
Ajax("/API/SetLocation","POST",{LocationID:i},function(n){});
</script>
"""


class OrderingAppParseTests(unittest.TestCase):
    def test_parse_cards_reads_live_prices(self):
        items = eb.parse_ordering_cards(SAMPLE_MENU)
        by_name = {i['name']: i for i in items}
        self.assertEqual(by_name['Taco Asada/Steak']['price'], '4.19')
        self.assertEqual(by_name['Taco Camaron/Shrimp']['price'], '4.39')
        self.assertEqual(by_name['Quesadilla Grande Asada/Steak']['price'], '12.83')
        self.assertEqual(by_name['Taco Asada/Steak']['category'], 'Tacos')

    def test_parse_location_options(self):
        opts = eb.parse_location_options(SAMPLE_LOCATIONS)
        self.assertEqual([o['id'] for o in opts], ['285', '364'])
        self.assertIn('Burton', opts[0]['label'])

    def test_discover_menu_endpoint_from_bundle(self):
        js = 'function LoadMenu(a,b,c){$("#PageBodyContent").load("/Menu/AjaxMenu?cart="+a+"&method="+b);}'
        ends = eb.discover_menu_endpoints('', js, 'https://example.ordering.ordercounter.com/Menu')
        self.assertTrue(any('AjaxMenu' in u for u in ends))

    def test_saved_live_menu_fixture_if_present(self):
        live = os.path.join(os.path.dirname(ROOT), 'tmp-menu-285.html')
        if not os.path.exists(live):
            self.skipTest('tmp-menu-285.html not present')
        with open(live, encoding='utf-8') as fh:
            items = eb.parse_ordering_cards(fh.read())
        self.assertGreaterEqual(len(items), 40)
        steak = next((i for i in items if 'Asada' in i['name'] and 'Taco' in i['name']), None)
        self.assertIsNotNone(steak)
        # Live register price — the stale Weebly mirror had 4.39.
        self.assertEqual(steak['price'], '4.19')


if __name__ == '__main__':
    unittest.main()
