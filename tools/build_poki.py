#!/usr/bin/env python3
"""Package NEON HEAT for Poki: python3 tools/build_poki.py -> dist/neon-heat-poki.zip

Same game as the website, plus the Poki SDK script tag, minus the test hook and share tags.
"""
import pathlib
import re
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
SDK = '  <script src="https://game-cdn.poki.com/scripts/v2/poki-sdk.js"></script>\n'


def cut(text, pattern):
    text, n = re.subn(pattern, '', text, flags=re.S)
    if n != 1:
        raise SystemExit(f'build failed: expected one match for {pattern!r}, found {n}')
    return text


html = cut((ROOT / 'index.html').read_text(), r'  <!-- share:start -->.*?<!-- share:end -->\n')
if html.count('</head>') != 1:
    raise SystemExit('build failed: no </head> in index.html')
html = html.replace('</head>', SDK + '</head>')
js = cut((ROOT / 'game.js').read_text(), r'// debug:start.*?// debug:end\n')

out = ROOT / 'dist' / 'neon-heat-poki.zip'
out.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    z.writestr('index.html', html)
    z.writestr('game.js', js)
    for name in ('style.css', 'icon.svg', 'icon.png'):
        z.write(ROOT / name, name)
print(f'{out.relative_to(ROOT)}: {out.stat().st_size / 1024:.0f} KB')
