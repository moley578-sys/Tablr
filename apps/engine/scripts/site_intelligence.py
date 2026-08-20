"""Source-site classification and launch-domain recommendations."""
from __future__ import annotations

import re
from urllib.parse import urlparse

DIRECTORY_HOSTS = (
    'hubbiz.com',
    'hub.biz',
    'hubbiz.net',
    'yellowpages.com',
    'superpages.com',
    'manta.com',
    'chamberofcommerce.com',
    'showmelocal.com',
    'citysearch.com',
    'hotfrog.com',
    'merchantcircle.com',
    'dexknows.com',
    'bizapedia.com',
    'local.com',
)

MENU_AGGREGATOR_HOSTS = (
    'allmenus.com',
    'menupix.com',
    'restaurantji.com',
    'menupages.com',
    'menuism.com',
    'zmenu.com',
    'menucollectors.com',
    'singleplatform.com',
    'order.com',
)

BUILDER_SUBDOMAIN_HOSTS = (
    'weebly.com',
    'wixsite.com',
    'square.site',
    'godaddysites.com',
    'wordpress.com',
    'sites.google.com',
)

REVIEW_PLATFORM_HOSTS = (
    'yelp.com',
    'tripadvisor.com',
    'facebook.com',
    'instagram.com',
)

DELIVERY_PLATFORM_HOSTS = (
    'grubhub.com',
    'doordash.com',
    'ubereats.com',
    'postmates.com',
    'seamless.com',
)

ORDERING_PLATFORM_HOSTS = (
    'ordercounter.com',
    'toasttab.com',
    'syncgr.com',
    'clover.com',
    'popmenu.com',
    'chownow.com',
    'olo.com',
    'square.site',
    'ordering.',
)

REGISTRARS = {
    'cloudflare': {
        'id': 'cloudflare',
        'label': 'Cloudflare Registrar',
        'register_url': 'https://www.cloudflare.com/products/registrar/',
        'help_url': 'https://developers.cloudflare.com/registrar/get-started/register-domain/',
        'why': 'At-cost domains with fast DNS — pairs cleanly with Tablr/Vercel hosting.',
    },
    'porkbun': {
        'id': 'porkbun',
        'label': 'Porkbun',
        'register_url': 'https://porkbun.com/',
        'help_url': 'https://kb.porkbun.com/article/22-how-to-edit-dns-records',
        'why': 'Low renewal pricing and simple DNS for independent restaurants.',
    },
}


def _host(url: str) -> str:
    return (urlparse(url or '').netloc or '').lower().replace('www.', '')


def _host_matches(host: str, needles: tuple[str, ...]) -> bool:
    return any(n in host for n in needles)


def classify_source_site(target_url: str, primary_domain_reached: bool = False) -> dict:
    host = _host(target_url)
    if not host:
        return {
            'type': 'unknown',
            'label': 'Unknown source',
            'host': '',
            'needs_own_domain': True,
            'is_third_party': True,
        }

    if _host_matches(host, DIRECTORY_HOSTS):
        site_type = 'directory_listing'
        label = 'Business directory listing'
    elif _host_matches(host, MENU_AGGREGATOR_HOSTS):
        site_type = 'menu_aggregator'
        label = 'Menu aggregator / listing site'
    elif _host_matches(host, REVIEW_PLATFORM_HOSTS):
        site_type = 'review_platform'
        label = 'Review / social listing'
    elif _host_matches(host, DELIVERY_PLATFORM_HOSTS):
        site_type = 'delivery_marketplace'
        label = 'Delivery marketplace page'
    elif _host_matches(host, BUILDER_SUBDOMAIN_HOSTS):
        site_type = 'builder_subdomain'
        label = 'Website builder subdomain'
    elif primary_domain_reached:
        site_type = 'owned_site'
        label = 'Restaurant-owned website'
    else:
        site_type = 'third_party'
        label = 'Third-party source page'

    needs_own = site_type in {
        'directory_listing',
        'menu_aggregator',
        'review_platform',
        'delivery_marketplace',
        'builder_subdomain',
        'third_party',
    }
    return {
        'type': site_type,
        'label': label,
        'host': host,
        'needs_own_domain': needs_own,
        'is_third_party': site_type != 'owned_site',
    }


def is_third_party_host(host: str) -> bool:
    host = (host or '').lower().replace('www.', '')
    return _host_matches(
        host,
        DIRECTORY_HOSTS
        + MENU_AGGREGATOR_HOSTS
        + REVIEW_PLATFORM_HOSTS
        + DELIVERY_PLATFORM_HOSTS,
    )


def is_directory_listing_host(host: str) -> bool:
    """Directories and aggregators — profile extraction, no cross-domain crawls."""
    return is_third_party_host(host)


def is_ordering_platform_host(host: str) -> bool:
    """Live ordering apps — enable menu JSON/XHR probes, not HTML scraping."""
    host = (host or '').lower().replace('www.', '')
    return _host_matches(host, ORDERING_PLATFORM_HOSTS)


_JUNK_NAME_SLUGS = {
    'online', 'app', 'menu', 'preview', 'listing', 'business', 'store',
    'location', 'index', 'home', 'about', 'contact', 'www',
    # Marketplace chrome — never the venue name.
    'order', 'order.com', 'orders', 'get more orders', 'login', 'sign up',
    'myaccount', 'restaurants', 'account',
    'delivery', 'takeout', 'take out', 'pickup', 'pick up', 'catering',
    'order online', 'online ordering', 'restaurant info', 'information',
}


def _title_from_hyphen_slug(slug: str) -> str:
    slug = (slug or '').lower().strip('-')
    if slug in _JUNK_NAME_SLUGS or slug.isdigit() or len(slug) < 3:
        return ''
    words = [w for w in slug.split('-') if w and w not in {'menu', 'mi', 'www', 'app', 'online'}]
    if not words:
        return ''
    titled = []
    for i, word in enumerate(words):
        if i == 0 and word.endswith('s') and len(word) > 4 and word not in {
            'tacos', 'eggs', 'wings', 'fries', 'hours',
        }:
            titled.append(f"{word[:-1].capitalize()}'s")
        else:
            titled.append(word.capitalize())
    return ' '.join(titled)


def name_from_listing_host(target_url: str) -> str:
    """Hubbiz-style `{slug}.hub.biz` subdomains carry the real venue name."""
    host = _host(target_url)
    match = re.match(r'^([a-z0-9-]+)\.(?:hub\.biz|hubbiz\.com|hubbiz\.net)$', host)
    if not match:
        return ''
    return _title_from_hyphen_slug(match.group(1))


def name_from_listing_slug(target_url: str) -> str:
    """Turn allmenus/hub.biz/order.com path slugs into a readable restaurant name."""
    from_host = name_from_listing_host(target_url)
    if from_host:
        return from_host
    path = urlparse(str(target_url or '')).path
    # order.com/glue/{slug}-menu/706 or /order/restaurant/{slug}/706
    order_m = re.search(
        r'/(?:glue|order/restaurant)/([a-z0-9-]+?)(?:-menu)?(?:/\d+)?/?$',
        path,
        re.I,
    )
    if order_m:
        slug = (order_m.group(1) or '').lower().strip('-')
        slug = re.sub(r'-menu$', '', slug)
        titled = _title_from_hyphen_slug(slug)
        if titled:
            return titled
    match = re.search(r'/([0-9]+-)?([a-z0-9-]+)/menu', path, re.I)
    if not match:
        match = re.search(r'/([0-9]+-)?([a-z0-9-]+)/?$', path, re.I)
    if not match:
        return ''
    slug = (match.group(2) or '').lower().strip('-')
    if slug in _JUNK_NAME_SLUGS or slug in {'restaurant', 'restaurants', 'order'}:
        return ''
    return _title_from_hyphen_slug(slug)


def name_from_copyright(html_or_text: str) -> str:
    blob = str(html_or_text or '')
    match = re.search(
        r'copyright\s*(?:©|&copy;)?\s*(?:20\d{2}\s+)?(.{3,80}?)(?:\s*,?\s*all rights|\s*\||$)',
        blob,
        re.I,
    )
    if not match:
        return ''
    name = re.sub(r'\s+', ' ', match.group(1)).strip(' .,;:-')
    if len(name) < 4 or len(name) > 60:
        return ''
    if re.search(r'https?:|javascript|follow us', name, re.I):
        return ''
    return name


def name_looks_fused(name: str) -> bool:
    return any(len(re.sub(r'[^a-z]', '', word.lower())) >= 10 for word in str(name or '').split())


def clean_business_name(name: str, target_url: str = '', domain: str = '') -> str:
    n = re.sub(r'\s+', ' ', str(name or '').strip())
    if not n:
        return n
    m = re.search(r'(?:online\s+menu\s+for|menus?\s+for)\s+(.+?)(?:\s*[|–—-]\s*.+)?$', n, re.I)
    if m:
        n = m.group(1).strip()
    n = re.sub(r'^(?:online\s+menu\s+for|menus?\s+for)\s+', '', n, flags=re.I)
    n = re.sub(r'^(?:menu\s+preview|preview)\s*:\s*', '', n, flags=re.I)
    n = re.sub(r'\s+menu\s*[–-]\s*.+$', '', n, flags=re.I)
    n = re.sub(r'\s+(?:online\s+)?menu$', '', n, flags=re.I)
    n = re.sub(
        r'\s*[–|]\s*(?:allmenus|hubbiz|yelp|tripadvisor|grubhub|menupages|order\.com|order online).*$',
        '',
        n,
        flags=re.I,
    )
    n = re.sub(r'\s+menu\s*[-–|].*$', '', n, flags=re.I)
    # "The Grand Rapids Fishery Menu - Wyoming | Order Online" → venue only
    n = re.sub(r'\s*\|\s*order\s+online.*$', '', n, flags=re.I)
    if n.lower() in {'order', 'order.com', 'orders', 'order online', 'delivery', 'takeout', 'pickup'}:
        return name_from_listing_slug(target_url) or ''
    n = re.sub(r'\s*[–-]\s*[A-Za-z .\'-]+,\s*[A-Z]{2}\s+\d{5}.*$', '', n)
    n = re.sub(r'\s*\|\s*.+$', '', n)
    if re.search(r'^\d{1,5}\s+[A-Za-z]', n):
        return ''
    host = _host(target_url) or (domain or '').lower().replace('www.', '')
    if is_third_party_host(host) and n.lower().endswith(' menu'):
        n = n[:-5].strip()
    if re.fullmatch(r'[\d\s().-]+', n or ''):
        return ''
    if n.lower() in _JUNK_NAME_SLUGS or n.lower() in {'online menu', 'menu preview'}:
        return name_from_listing_slug(target_url) or ''
    return n.strip()


def slugify_business_name(name: str) -> str:
    s = re.sub(r"[''`]", '', str(name or '').lower())
    s = re.sub(r'[^a-z0-9]+', '', s)
    return s[:32]


def slugify_business_hyphen(name: str) -> str:
    s = re.sub(r"[''`]", '', str(name or '').lower())
    s = re.sub(r'[^a-z0-9]+', '-', s).strip('-')
    return s[:40]


def city_state_from_address(address: str) -> tuple[str, str]:
    m = re.search(r',\s*([A-Za-z .\'-]+),\s*([A-Z]{2})\b', str(address or ''))
    if not m:
        return '', ''
    city = re.sub(r'[^a-z0-9]+', '', m.group(1).lower())
    return city[:24], m.group(2).lower()


def recommend_launch_domain(business_name: str, address: str = '') -> dict:
    base = slugify_business_name(business_name)
    hyphen = slugify_business_hyphen(business_name)
    city, state = city_state_from_address(address)
    candidates = []

    def add(domain: str, pattern: str, score: int) -> None:
        d = domain.lower()
        if len(d) < 6 or d in {c['domain'] for c in candidates}:
            return
        candidates.append({'domain': d, 'pattern': pattern, 'score': score})

    if base and len(base) >= 4:
        add(f'{base}.com', 'brand_fused', 100)
    if hyphen and hyphen.replace('-', '') != base:
        add(f'{hyphen}.com', 'brand_hyphen', 90)
    if base and state and len(f'{base}{state}') <= 24:
        add(f'{base}{state}.com', 'brand_state', 85)
    if base and city and len(f'{base}{city}') <= 28:
        add(f'{base}{city}.com', 'brand_city', 80)
    if base and 'restaurant' not in base and len(base) < 18:
        add(f'{base}restaurant.com', 'brand_restaurant', 75)

    ranked = sorted(candidates, key=lambda c: -c['score'])
    primary = ranked[0]['domain'] if ranked else f'{base or "yourrestaurant"}.com'
    return {
        'primary': primary,
        'candidates': ranked[:5],
        'business_slug': base,
    }


def recommend_domain_registrar(source_site: dict) -> dict:
    needs_registration = bool(source_site.get('needs_own_domain'))
    if needs_registration:
        return {
            'action': 'register_new_domain',
            'primary': REGISTRARS['cloudflare'],
            'alternate': REGISTRARS['porkbun'],
            'note': 'Register the recommended domain, then point DNS to Tablr hosting.',
        }
    return {
        'action': 'keep_domain_update_dns',
        'primary': REGISTRARS['cloudflare'],
        'alternate': REGISTRARS['porkbun'],
        'note': 'Keep your current domain and update DNS records for Tablr hosting.',
    }


def build_site_intelligence(
    target_url: str,
    entities: dict,
    primary_domain_reached: bool = False,
) -> dict:
    source_site = classify_source_site(target_url, primary_domain_reached)
    contact = entities.get('contact') or {}
    business_name = clean_business_name(
        entities.get('name') or '',
        target_url,
        _host(target_url),
    )
    domain_rec = recommend_launch_domain(business_name, contact.get('address') or '')
    registrar = recommend_domain_registrar(source_site)

    rationale = {
        'directory_listing': 'This URL is a business-directory page, not the restaurant’s own website.',
        'menu_aggregator': 'This URL is a menu-aggregator listing. Register a standalone domain for the modern site.',
        'review_platform': 'This URL is a review-platform profile. Launch on a domain the restaurant owns.',
        'delivery_marketplace': 'This URL is a delivery-marketplace page. Build the brand on its own domain.',
        'builder_subdomain': 'This URL is a builder subdomain. Upgrade to a custom domain for the launch.',
        'owned_site': 'The restaurant already has its own domain. Modernize in place or migrate DNS.',
        'third_party': 'This source is third-party content. Recommend registering a dedicated domain.',
    }.get(source_site['type'], 'Recommend a dedicated domain for the modernized launch.')

    return {
        'source_site': source_site,
        'recommended_domain': domain_rec['primary'],
        'domain_candidates': domain_rec['candidates'],
        'registrar': registrar,
        'needs_registration': source_site['needs_own_domain'],
        'rationale': rationale,
        'clean_business_name': business_name,
    }
