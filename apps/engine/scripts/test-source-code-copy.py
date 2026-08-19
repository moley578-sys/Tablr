"""Regression fixtures: inline <style>/<script> bodies must never become prose.

Run: python scripts/test-source-code-copy.py
"""
import importlib.util
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('extract_brand', os.path.join(HERE, 'extract_brand.py'))
eb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(eb)

CSS = (
    '@font-face { font-family: SQMarket-Medium; font-style: normal; font-weight: 500; '
    'src: url("//cdn11.editmysite.com/fonts/SQ_Market/sqmarket-medium.woff2") format("woff2"), '
    'url("//cdn11.editmysite.com/fonts/SQ_Market/sqmarket-medium.woff") format("woff"); }'
)
JS = (
    "var STATIC_BASE = '//cdn1.editmysite.com/'; "
    "var ASSETS_BASE = '//cdn2.editmysite.com/'; "
    "var STYLE_PREFIX = 'wsite';"
)
SELECTOR = '.wsite-header { background: #fff; padding: 12px; margin: 0 auto; }'
GOOD = (
    'Family owned since 1998, we serve handmade tacos and slow-simmered birria '
    'to the Grand Rapids neighborhood we grew up in.'
)
GOOD_PRICEY = 'Our carnitas are simmered for six hours, then crisped to order on the flat top.'

failures = []


def check(label, actual, expected):
    if actual != expected:
        failures.append('%s: expected %r, got %r' % (label, expected, actual))
    else:
        print('  ok  %s' % label)


print('[source-code-copy] detector')
check('css is code', eb.is_source_code_copy(CSS), True)
check('js is code', eb.is_source_code_copy(JS), True)
check('selector block is code', eb.is_source_code_copy(SELECTOR), True)
check('real copy is not code', eb.is_source_code_copy(GOOD), False)
check('kitchen copy is not code', eb.is_source_code_copy(GOOD_PRICEY), False)

print('[source-code-copy] junk paragraph gate')
check('css rejected', eb.is_junk_paragraph(CSS), True)
check('js rejected', eb.is_junk_paragraph(JS), True)
check('real copy kept', eb.is_junk_paragraph(GOOD), False)

print('[source-code-copy] sanitize_copy')
check('css sanitized away', eb.sanitize_copy(CSS), '')
check('js sanitized away', eb.sanitize_copy(JS), '')
check('real copy survives', eb.sanitize_copy(GOOD), GOOD)

print('[source-code-copy] strip_tags drops script/style bodies')
html = '<style>.a{color:red}</style><script>var x = 1;</script><p>Hand pressed tortillas daily.</p>'
check('bodies removed', eb.strip_tags(html), 'Hand pressed tortillas daily.')
truncated = '<p>Real copy here.</p><style>@font-face { font-family: X;'
check('unclosed style removed', eb.strip_tags(truncated), 'Real copy here.')

# The shared corpus is the contract between this extractor and
# scripts/copy-sanitizer.js. Both must agree, or a leak fixed on one side
# silently remains open on the other.
print('[source-code-copy] shared corpus parity')
with open(os.path.join(HERE, 'fixtures', 'copy-corpus.json'), 'r', encoding='utf-8') as fh:
    corpus = json.load(fh)

for entry in corpus['code']:
    check(
        'refuses: %s' % entry['text'][:48],
        eb.is_renderable_copy(entry['text']),
        False,
    )
for entry in corpus['prose']:
    check(
        'accepts: %s' % entry['text'][:48],
        eb.is_renderable_copy(entry['text']),
        True,
    )

if failures:
    print('\nFAILED:')
    for f in failures:
        print('  - %s' % f)
    sys.exit(1)
print('\nALL SOURCE-CODE-COPY FIXTURES PASSED')
