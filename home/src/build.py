#!/usr/bin/env python3
"""The home page: the table below + page.html + the pictures (tiles.py) -> ../index.html, ../assets/logo.svg (the favicon),
and two small fonts with only the characters the page uses -> /fonts/home/.
    python3 home/src/build.py           after changing a word or adding a tool (needs the fonts, see below)
    python3 home/src/build.py quick     the page alone (it stops when a character is new; needs fonttools too)
Layout: ../assets/home.css, behaviour: ../assets/home.js. Which files a tool takes, its address, 拍攝, 「新」: /shared/tools.js.
A new tool: its line in the table here, and a picture and a colour under its id in tiles.py.
The fonts themselves (39 MB) are not in the repository. ZT_FONTS (default: server/data/home-fonts) needs, under the SIL Open
Font License 1.1 (its text in /fonts/home/licences):
    ChironGoRoundTC-900H.otf, ChironGoRoundTC-600SB.otf     github.com/chiron-fonts/chiron-go-round-tc
and Python's fonttools and brotli (or a copy of them in ZT_FONTS/pylib)."""
import glob, hashlib, json, os, re, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__)); HOME = os.path.dirname(HERE); ROOT = os.path.dirname(HOME)
FONTS = os.path.join(os.environ.get('ZT_FONTS', ROOT + '/server/data/home-fonts'), ''); PYLIB = FONTS + 'pylib'
import tiles

# A kind of file: id (as in tools.js), its word, then its tools:  id in tools.js, name, the name read out, one fact.
# In a name or a fact: long = not where it's narrow, h-key / h-touch = with a mouse / a finger.
# 影片 and PDF fill the first row of seven, 照片 the second (拍攝: one row of five). With more, a computer's page would scroll:
# then --cols and the 1440 × 789 in --u (home.css) need new numbers.
KINDS = [
    ('video', '影片', [
        ('video', '影片壓縮', '影片壓縮', '傳不出去就壓小'),
        ('convert', '影片轉檔', '影片轉檔', '轉成 MP4、MP3、GIF'),
        ('cut', '影片剪輯', '影片剪輯', '剪幾段，接起來'),
        ('download', '影音下載', '影音下載', '貼 YouTube、Spotify 連結'),
        ('maimai', 'maimai 剪輯', 'maimai 剪輯', '整段錄影，一首一支')]),
    ('pdf', 'PDF', [
        ('pdf', '<i class="long">PDF </i>壓縮・拆分', 'PDF 壓縮・拆分', '也能合併、拿掉密碼'),
        ('watermark', 'PDF 浮水印', 'PDF 浮水印', '寫上用途')]),
    ('photo', '照片', [
        ('image', '照片壓縮', '照片壓縮', '壓到你要的大小'),
        ('format', '照片轉檔', '照片轉檔', 'HEIC 轉成 JPG'),
        ('pick', '照片挑選', '照片挑選', '幾千張，用<i class="h-key">鍵盤</i><i class="h-touch">手指</i>挑'),
        ('rename', '照片改名', '照片改名', '整批一次改好'),
        ('exif', '照片參數', '照片參數', '光圈、快門、ISO'),
        ('crop', '頭貼裁切', '頭貼裁切', '裁成圓形或方形'),
        ('avatar', 'Gravatar<i class="long"> 頭貼</i>', 'Gravatar 頭貼', '用 Email 找頭貼')]),
]
# characters a next tool may need
SPARE = '輪子包圖直接拖進來先不用支新換一個檔案放開到哪字上就做件事要什麼收這種還不會處理次好沒有找張部份聲音合併旋錄字幕去背'

ZT = json.loads(subprocess.run(['node', '-p', 'JSON.stringify(require(process.argv[1]).byId)', ROOT + '/shared/tools.js'], capture_output=True, check=True, text=True).stdout)
short = lambda d: re.sub(r'(\.\d*?[1-9])0+(?=\D)|\.0+(?=\D)', r'\1', d)   # (12.500 -> 12.5)

def tool(first, i, name, full, fact):
    t = ZT[i]; cls = ' '.join(c for c, on in (('ph', t.get('photo')), ('desk', t.get('desk'))) if on)
    said = re.sub('<[^>]+>', '', re.sub(r'<i class="h-touch">.*?</i>', '', fact))
    return (f'        <li{f" class={chr(34)}{cls}{chr(34)}" if cls else ""}{f" data-first={chr(34)}{first}{chr(34)}" if first else ""}><a class="tool" href="{t["path"]}" data-local="{t["local"]}" data-tool="{i}" aria-label="{full}，{said}">'
            + f'<svg class="pic" viewBox="0 0 176 132" aria-hidden="true">{short(tiles.TILE[i])}</svg><b class="n">{name}</b><span class="fact">{fact}</span></a></li>\n')
kinds = ''
for gid, noun, ts in KINDS:
    kinds += (f'      <section class="kind k-{gid}" data-kind="{gid}" aria-labelledby="k-{gid}">\n        <h2 class="vh" id="k-{gid}">{noun}</h2>\n        <ul class="tools">\n'
              + ''.join(tool('' if n else noun, *t) for n, t in enumerate(ts)) + '        </ul>\n      </section>\n')
for what, n, most in (('全部', sum(len(ts) for *_, ts in KINDS), 14), ('拍攝', sum(bool(ZT[t[0]].get('photo')) for *_, ts in KINDS for t in ts), 5)):
    if n > most: print(f'{what} has {n} tools and room for {most}: see the comment above KINDS')
LOGO = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M20 22V15a5 5 0 0 1 5-5h14a5 5 0 0 1 5 5v7" fill="none" stroke="#1d2a44" stroke-width="6"/>'
        '<path d="M8 20H56A5 5 0 0 1 61 25V52A5 5 0 0 1 56 57H8A5 5 0 0 1 3 52V25A5 5 0 0 1 8 20Z" fill="#ffc928"/><path d="M3 34H61V40H3Z" fill="#e8a900"/><path d="M26 30H38V44H26Z" fill="#dd3826"/></svg>\n')
open(HOME + '/assets/logo.svg', 'w').write(LOGO)
page = open(HERE + '/page.html').read().replace('{{DEFS}}', short(tiles.DEFS)).replace('{{KINDS}}', kinds)

# ---- the characters each face sets ----
flat = lambda s: re.sub('<[^>]+>', '', s)
body = re.sub(r'<(style|script)\b.*?</\1>', '', page.split('<body>')[1], flags=re.S); words = re.sub(r'<svg\b.*?</svg>', '', body, flags=re.S)
drawn = ''.join(flat(m) for m in re.findall(r'<text\b.*?</text>', body, flags=re.S)); js = re.sub(r'/\*[\s\S]*?\*/|//[^\n]*', '', open(HOME + '/assets/home.js').read())
txt = lambda pat: ''.join(flat(m) for m in re.findall(pat, words, flags=re.S)); AZ = ''.join(map(chr, range(32, 127))); cjk = ''.join(c for c in js if ord(c) > 0x2000)
sets = {'name': ('ChironGoRoundTC-900H.otf', txt(r'<h1.*?</h1>') + txt(r'<h2.*?</h2>') + txt(r'<b class="n">.*?</b>') + txt(r'<nav.*?</nav>') + txt(r'<button.*?</button>') + drawn + cjk + SPARE + AZ),
        'text': ('ChironGoRoundTC-600SB.otf', flat(words) + drawn + cjk + ''.join(t['name'] for t in ZT.values()) + AZ + '，。、？「」（）・→…')}
sys.path.insert(0, PYLIB); from fontTools.ttLib import TTFont
if 'quick' in sys.argv:
    for k, (_, chars) in sets.items():
        cm = TTFont(glob.glob(f'{ROOT}/fonts/home/{k}.*.woff2')[0]).getBestCmap(); new = ''.join(c for c in sorted(set(chars)) if c > ' ' and ord(c) not in cm)
        if new: sys.exit(f'New characters for the {k} font: {new} - run build.py without "quick".')
else:
    out = ROOT + '/fonts/home/'; css = open(HOME + '/assets/home.css').read()
    for k, (src, chars) in sets.items():
        chars = ''.join(sorted(set(chars) - set('\n\t'))); tmp = f'{out}{k}.woff2'
        subprocess.run([sys.executable, '-m', 'fontTools.subset', FONTS + src, '--text=' + chars, '--flavor=woff2', '--no-hinting', '--desubroutinize', '--name-IDs=', '--layout-features=', '--no-recalc-timestamp', '--output-file=' + tmp], check=True, env={**os.environ, 'PYTHONPATH': PYLIB}, stderr=subprocess.DEVNULL)
        h = hashlib.sha256(open(tmp, 'rb').read()).hexdigest()[:8]; new = f'{k}.{h}.woff2'          # the address changes with the file: browsers keep it for good
        for f in glob.glob(f'{out}{k}.*.woff2'): os.remove(f)
        os.rename(tmp, out + new); css = re.sub(rf'/fonts/home/{k}[.\w]*\.woff2', '/fonts/home/' + new, css)
        cm = TTFont(FONTS + src, lazy=True).getBestCmap(); print(k, len(chars), 'characters', os.path.getsize(out + new) // 1024, 'KB', 'missing:', ''.join(c for c in chars if ord(c) not in cm) or 'none')
    open(HOME + '/assets/home.css', 'w').write(css)
page = page.replace('{{PRELOAD}}', '\n'.join(f'<link rel="preload" href="/fonts/home/{os.path.basename(glob.glob(f"{ROOT}/fonts/home/{k}.*.woff2")[0])}" as="font" type="font/woff2" crossorigin>' for k in sets))
open(HOME + '/index.html', 'w').write(page); print('index.html', len(page.encode()) // 1024, 'KB')
