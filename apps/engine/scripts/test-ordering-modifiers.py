#!/usr/bin/env python3
"""Ordering-app modifier extraction — venue modals into cart schema."""
from __future__ import annotations

import os
import sys
import unittest

ROOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
import extract_brand as eb  # noqa: E402


SAMPLE_MODAL = """
<div class="h6 CustomItemPriceCSS">$4.19</div>
<div data-name="Onion" data-uniqueid="408238" id="mod408238" data-id="408238"
     data-type="CheckboxDiv" class="ToggleButton Modifier CheckboxDiv active">Onion</div>
<select id="modifierMod-408238" class="modifierModSelect" data-id="408238">
  <option value="" selected>Normal</option>
  <option value="1">Extra</option>
  <option value="2">Only</option>
  <option value="3">Light</option>
  <option value="4">No</option>
</select>
<div data-name="Cilantro" data-uniqueid="408239" id="mod408239" data-id="408239"
     data-type="CheckboxDiv" class="ToggleButton Modifier CheckboxDiv active">Cilantro</div>
<select id="modifierMod-408239" class="modifierModSelect" data-id="408239">
  <option value="" selected>Normal</option>
  <option value="1">Extra</option>
  <option value="2">No</option>
</select>
<div data-name="Add Cheese" data-uniqueid="408241" id="mod408241" data-id="408241"
     data-type="CheckboxDiv" class="ToggleButton Modifier CheckboxDiv">Add Cheese (+$0.35)</div>
<div data-name="Add Avocado" data-uniqueid="408243" id="mod408243" data-id="408243"
     data-type="CheckboxDiv" class="ToggleButton Modifier CheckboxDiv">Add Avocado (+$0.35)</div>
"""


class OrderingModifierTests(unittest.TestCase):
    def test_included_toppings_keep_intensity_choices(self):
        mods = eb.parse_ordering_modifiers(SAMPLE_MODAL)
        onion = next(m for m in mods if m['id'] == 'onion')
        self.assertEqual(onion['type'], 'single')
        labels = [c['label'] for c in onion['choices']]
        self.assertIn('Normal', labels)
        self.assertIn('No', labels)
        self.assertTrue(all(c['price_delta'] == 0 for c in onion['choices']))

    def test_paid_add_ons_keep_stated_deltas(self):
        mods = eb.parse_ordering_modifiers(SAMPLE_MODAL)
        extras = next(m for m in mods if m['id'] == 'extras')
        self.assertEqual(extras['type'], 'multi')
        by_label = {c['label']: c['price_delta'] for c in extras['choices']}
        self.assertEqual(by_label['Add Cheese'], 0.35)
        self.assertEqual(by_label['Add Avocado'], 0.35)

    def test_saved_caporal_modal_if_present(self):
        path = os.path.join(os.path.dirname(ROOT), 'tmp-modal.html')
        if not os.path.exists(path):
            self.skipTest('tmp-modal.html not present')
        with open(path, encoding='utf-8') as fh:
            mods = eb.parse_ordering_modifiers(fh.read())
        self.assertGreaterEqual(len(mods), 2)
        ids = {m['id'] for m in mods}
        self.assertTrue({'onion', 'cilantro'} & ids)
        extras = next((m for m in mods if m['id'] == 'extras'), None)
        self.assertIsNotNone(extras)
        cheese = next(c for c in extras['choices'] if 'Cheese' in c['label'])
        self.assertEqual(cheese['price_delta'], 0.35)


if __name__ == '__main__':
    unittest.main()
