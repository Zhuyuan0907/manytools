#!/usr/bin/env python3
"""The home page: the table below + page.html + the drawings -> ../index.html, ../assets/logo.svg (the favicon), and two small
fonts with only the characters the page uses -> /fonts/home/.
    python3 home/src/build.py           after changing a word or adding a tool (needs the fonts, see below)
    python3 home/src/build.py quick     the page alone (it stops when a character is new; needs fonttools too)
One page, two looks; which one a visitor sees is settled in page.html's first script:
    box   a toolbox, every tool a real one           drawings: box.mjs    layout: ../assets/box.css
    duck  three things on a table, the tools inside  drawings: duck.py    layout: ../assets/duck.css
What both share: ../assets/home.css, ../assets/home.js. Which files a tool takes, its address, 拍攝, 「新」: /shared/tools.js.
A new tool: its line in the table here, and a drawing under its id in box.mjs and in duck.py.
The fonts themselves (39 MB) are not in the repository. ZT_FONTS (default: server/data/home-fonts) needs, under the SIL Open
Font License 1.1 (its text in /fonts/home/licences):
    ChironGoRoundTC-900H.otf, ChironGoRoundTC-600SB.otf     github.com/chiron-fonts/chiron-go-round-tc
and Python's fonttools and brotli (or a copy of them in ZT_FONTS/pylib)."""
import glob, hashlib, json, os, re, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__)); HOME = os.path.dirname(HERE); ROOT = os.path.dirname(HOME)
FONTS = os.path.join(os.environ.get('ZT_FONTS', ROOT + '/server/data/home-fonts'), ''); PYLIB = FONTS + 'pylib'
import duck

# A kind of file: id (as in tools.js), its word, then its tools:
#   id in tools.js, name on the page, full name (read out), one fact. A name may stand twice for two things one tool does; then
#   the fifth field says which: it goes into the address (/pdf#split) and is the drawing's id.
# In a name or a fact: long = not where it's narrow, h-key / h-touch = with a mouse / a finger.
KINDS = [
    ('video', '影片', [
        ('video', '壓縮', '影片壓縮', '傳不出去就壓小'),
        ('convert', '轉檔', '影片轉檔', '轉成 MP4、MP3、GIF'),
        ('cut', '剪輯', '影片剪輯', '剪幾段，接起來'),
        ('download', '下載', '影音下載', '貼 YouTube、Spotify 連結'),
        ('maimai', 'maimai', 'maimai 剪輯', '整段錄影，一首一支')]),
    ('photo', '照片', [
        ('image', '壓縮', '照片壓縮', '壓到你要的大小'),
        ('format', '轉檔', '照片轉檔', 'HEIC 轉成 JPG'),
        ('crop', '裁頭貼', '裁頭貼', '裁成圓形或方形'),
        ('avatar', '<i class="long">查 </i>Gravatar', '查 Gravatar 頭貼', '用 Email 找頭貼'),
        ('pick', '挑照片', '挑照片', '幾千張，用<i class="h-key">鍵盤</i><i class="h-touch">手指</i>挑'),
        ('rename', '改檔名', '照片改檔名', '整批一次改好'),
        ('exif', '看參數', '看參數', '光圈、快門、ISO')]),
    ('pdf', 'PDF', [
        ('pdf', '壓縮', 'PDF 壓縮', '也能拿掉密碼'),
        ('pdf', '拆分<i class="long">・</i>合併', 'PDF 拆分、合併', '拆開，或接起來', 'split'),
        ('watermark', '浮水印', 'PDF 浮水印', '寫上用途')]),
]
# characters a next tool may need
SPARE = '輪子包圖直接拖進來先不用支新換一個檔案放開到哪字上就做件事要什麼收這種還不會處理次好沒有找張部份聲音合併旋錄字幕去背'

ZT = json.loads(subprocess.run(['node', '-p', 'JSON.stringify(require(process.argv[1]).byId)', ROOT + '/shared/tools.js'], capture_output=True, check=True, text=True).stdout)
BOX = json.loads(subprocess.run(['node', HERE + '/box.mjs'], capture_output=True, check=True, text=True).stdout)
short = lambda d: re.sub(r'(\.\d*?[1-9])0+(?=\D)|\.0+(?=\D)', r'\1', d)   # (12.500 -> 12.5)

symbols = ''.join(f'<symbol id="o-{k}" viewBox="0 0 {duck.VB[k]} 200">{short(d)}</symbol>\n' for k, d in duck.BIG.items())
def tool(i, n, full, fact, do=''):
    global symbols
    t = ZT[i]; k = do or i; at = f'#{do}' if do else ''; cls = ' '.join(c for c, on in (('ph', t.get('photo')), ('desk', t.get('desk'))) if on)
    said = re.sub('<[^>]+>', '', re.sub(r'<i class="h-touch">.*?</i>', '', fact)); art, place = BOX[k]
    symbols += f'<symbol id="t-{k}" viewBox="0 0 200 200">{short(duck.TOOL[k])}</symbol>\n'
    return (f'        <li{f" class={chr(34)}{cls}{chr(34)}" if cls else ""}><a class="tool" href="{t["path"]}{at}" data-local="{t["local"]}{at}" data-tool="{i}" data-pic="{k}" aria-label="{full}，{said}">'
            + f'<span class="pic" aria-hidden="true"><svg class="place" viewBox="-8 4 116 222">{short(place)}</svg><svg class="art" viewBox="-8 4 116 222">{short(art)}</svg><svg class="pd" viewBox="0 0 200 200"><use href="#t-{k}"/></svg></span>'
            + f'<b class="n">{n}</b><span class="fact">{fact}</span></a></li>\n')
kinds = ''
for gid, noun, tools in KINDS:
    kinds += (f'      <section class="kind k-{gid}" data-kind="{gid}" style="--n:{len(tools)};--w:{duck.VB[gid]}" aria-labelledby="k-{gid}">\n'
              f'        <h2 id="k-{gid}"><span class="face"><svg class="obj" aria-hidden="true"><use href="#o-{gid}"/></svg><span class="label">{noun}</span></span></h2>\n'
              f'        <ul class="tools" id="l-{gid}">\n' + ''.join(tool(*t) for t in tools) + '        </ul>\n      </section>\n')
LOGO = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M20 22V15a5 5 0 0 1 5-5h14a5 5 0 0 1 5 5v7" fill="none" stroke="#1d2a44" stroke-width="6"/>'
        '<path d="M8 20H56A5 5 0 0 1 61 25V52A5 5 0 0 1 56 57H8A5 5 0 0 1 3 52V25A5 5 0 0 1 8 20Z" fill="#ffc928"/><path d="M3 34H61V40H3Z" fill="#e8a900"/><path d="M26 30H38V44H26Z" fill="#dd3826"/></svg>\n')
open(HOME + '/assets/logo.svg', 'w').write(LOGO)
page = open(HERE + '/page.html').read().replace('{{SYMBOLS}}\n', symbols).replace('{{KINDS}}', kinds)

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
