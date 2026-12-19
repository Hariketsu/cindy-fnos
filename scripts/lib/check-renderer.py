"""Validate the Vite entry and its direct dependencies before invoking fnpack."""
import sys
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

WEB = Path(sys.argv[1])
BASE = '/app/cindy/'


def require_file(asset):
    target = WEB / asset
    if not target.is_file() or not target.stat().st_size:
        sys.exit(f'Missing or empty Host renderer file: {asset}')


class Renderer(HTMLParser):
    inert_depth = 0
    has_entry = False

    def handle_starttag(self, tag, attrs):
        if tag in ('template', 'noscript'):
            self.inert_depth += 1
        if self.inert_depth or tag not in ('script', 'link', 'base'):
            return
        # HTML uses the first occurrence of a duplicate attribute.
        attributes = dict(reversed(attrs))
        key = 'src' if tag == 'script' else 'href'
        if key not in attributes:
            return
        url = (attributes[key] or '').strip()
        if tag == 'base':
            # Even /app/cindy/... resolves against the origin of the document base.
            if url.startswith('//') or '\\' in url or urlsplit(url).scheme:
                sys.exit(f'External document base overrides CINDY_WEB_BASE={BASE}')
            return
        if tag == 'link' and url.startswith('data:'):
            return
        asset = unquote(urlsplit(url).path[len(BASE):])
        if (not url.startswith(BASE) or '\\' in asset
                or any(part in ('', '.', '..') for part in asset.split('/'))):
            sys.exit(f'Expected CINDY_WEB_BASE={BASE} for <{tag} {key}="{url}">')
        require_file(asset)
        if (tag == 'script' and asset.startswith('assets/') and asset.endswith(('.js', '.mjs'))
                and (attributes.get('type') or '').lower() in ('', 'module', 'text/javascript', 'application/javascript')):
            self.has_entry = True

    def handle_endtag(self, tag):
        if tag in ('template', 'noscript') and self.inert_depth:
            self.inert_depth -= 1


# The Host adds the shim tag when serving the page. It need not occur in index.html.
require_file('shim.js')
require_file('index.html')
parser = Renderer()
parser.feed((WEB / 'index.html').read_text(encoding='utf-8'))
parser.close()
if not parser.has_entry:
    sys.exit(f'No renderer entry script in index.html. Rebuild Host with CINDY_WEB_BASE={BASE}.')
