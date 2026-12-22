#!/usr/bin/env python3
"""The home page: the table below + page.html + the drawings of cakes.py -> ../index.html, ../assets/logo.svg (the favicon),
and three small fonts with only the characters the page uses -> /fonts/home/.
    python3 home/src/build.py           after changing a word or adding a tool (needs the fonts, see below)
    python3 home/src/build.py quick     the page alone (it stops when a character is new; needs the first font too)
Layout: ../assets/home.css · the filling behind the lists: ../assets/filling.js · behaviour: ../assets/home.js · which files a
tool takes, its address, 拍攝, 「新」: /shared/tools.js.
The fonts themselves (35 MB) are not in the repository. ZT_FONTS (default: server/data/home-fonts) needs, all three under the
SIL Open Font License 1.1 (texts in /fonts/home/licences):
    MantouSans-Regular.ttf        github.com/mant0u0/MantouSans                 the title, and the words on the cakes
    MaokenAssortedSans-TC.otf     github.com/Skr-ZERO/MaokenAssortedSans-TC     the tools' names
    ChironGoRoundTC-600SB.otf     github.com/chiron-fonts/chiron-go-round-tc    everything small
and Python's fonttools and brotli (or a copy of them in ZT_FONTS/pylib)."""
import glob, hashlib, json, os, re, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__)); HOME = os.path.dirname(HERE); ROOT = os.path.dirname(HOME)
import cakes
from cakes import f1, FONTS, PYLIB

# A kind of file: id (as in tools.js), its word, the open cake, the closed cake, then one or two columns of tools:
#   id in tools.js, name on the page, full name (read out), one fact. A name may stand twice for two things one tool does; then
#   the fifth field says which: it goes into the address (/pdf#split).
# In a fact: d-desk = not on phones, d-wide = not where it's narrow, v-all = not in 拍攝, h-key / h-touch = with a mouse / a finger.
KINDS = [
    ('video', '影片', cakes.bean(), cakes.whole('video', '影片'), [
        ('video', '壓縮', '影片壓縮', '影片傳不出去就壓小'),
        ('convert', '轉檔', '影片轉檔', '影音 → MP4、MP3<i class="d-desk">、GIF</i>'),
        ('cut', '剪輯', '影片剪輯', '剪幾段，接起來'),
        ('download', '下載', '影音下載', '貼 YouTube、Spotify<i class="d-wide"> 連結</i>'),
        ('maimai', 'maimai', 'maimai 剪輯', '整段錄影，一首一支')]),
    ('photo', '照片', cakes.custard(), cakes.whole('photo', '照片'), [
        ('image', '壓縮', '照片壓縮', '壓到你要的大小'),
        ('format', '轉檔', '照片轉檔', 'HEIC<i class="d-wide">、WebP</i> → JPG<i class="d-desk v-all">、PNG</i>'),
        ('crop', '裁頭貼', '裁頭貼', '裁成圓形或方形'),
        ('avatar', '查 Gravatar', '查 Gravatar 頭貼', '用 Email 找頭貼')], [
        ('pick', '挑照片', '挑照片', '幾千張，用<i class="h-key">鍵盤</i><i class="h-touch">手指</i>挑'),
        ('rename', '改檔名', '照片改檔名', 'IMG_4678 → 竺原-4678'),
        ('exif', '看參數', '看參數', '光圈、快門、ISO')]),
    ('pdf', 'PDF', cakes.taro(), cakes.whole('pdf', 'PDF'), [
        ('pdf', '壓縮', 'PDF 壓縮', '變小，也能拿掉密碼'),
        ('pdf', '拆分', 'PDF 拆分', '拆開、合併都行', 'split'),
        ('watermark', '浮水印', 'PDF 浮水印', '蓋上「僅供租屋使用」')]),
]
# kerning by hand: how much closer (em) a character stands to the next one, on top of the -.05em every name has
KERN = {'下載': -.07, '改檔': -.02, '檔名': -.05, '看參': -.05, '參數': -.01, '拆分': -.06, '水印': -.02, '浮水': -.05, '照片': -.05, '頭貼': -.02}
# characters the scripts set in the names' font, and some a next tool may need
SPARE = '輪子餡包圖直接拖進來先不用支'\
    '新換一個檔案放開到哪字上就做件事要什麼收這種還不會處理次好沒有找張部份聲音合併旋錄字幕去背'

svg = lambda d, vb, cls, feet=(): f'<svg class="{cls}" viewBox="{" ".join(map(f1, vb))}"' + (f' data-feet="{" ".join(map(f1, feet))}"' if feet else '') + f' aria-hidden="true">{d}</svg>'
alone = lambda s: re.sub(r'<svg class="\w+"', '<svg xmlns="http://www.w3.org/2000/svg"', s, count=1).replace(' aria-hidden="true"', '')
ZT = json.loads(subprocess.run(['node', '-p', 'JSON.stringify(require(process.argv[1]).byId)', ROOT + '/shared/tools.js'], capture_output=True, check=True, text=True).stdout)

def name(n):
    out = ''
    for w in re.findall(r'[A-Za-z]+|\s|.', n):
        out += '<i class="sp"> </i>' if w == ' ' else f'<span class="{"az" if w[0] < "a" else "lo"}">{w}</span>' if re.match('[A-Za-z]', w) else w
    for pair, em in KERN.items(): out = out.replace(pair, f'<i style="letter-spacing:{em - .05:.2f}em">{pair[0]}</i>{pair[1]}')
    return out
def tool(i, n, full, fact, do=''):
    said = re.sub('<[^>]+>', '', re.sub(r'<i class="h-touch">.*?</i>', '', fact)).replace(' → ', ' 改成 ' if i == 'rename' else ' 轉成 ')
    fact = re.sub(r'(?<=[A-Za-z0-9])((?:<i class="[^"]+">)?)、(?=[A-Za-z])', r'\1<i class="c">、</i>', fact); at = f'#{do}' if do else ''
    t = ZT[i]; cls = ' '.join(c for c, on in (('ph', t.get('photo')), ('desk', t.get('desk'))) if on)
    return (f'        <li{f" class={chr(34)}{cls}{chr(34)}" if cls else ""}><a class="tool" href="{t["path"]}{at}" data-local="{t["local"]}{at}" data-tool="{i}"'
            + f' aria-label="{full}，{said}"><b><span class="n">{name(n)}</span></b><span class="fact">{fact}</span></a></li>\n')
groups = ''
for gid, noun, cut, shut, *lists in KINDS:
    groups += (f'    <section class="kind k-{gid}" data-kind="{gid}" aria-labelledby="k-{gid}">\n      <h2 id="k-{gid}"><span class="vh">{noun}</span>\n{svg(*cut[:2], "cake cut", cut[2])}\n{svg(*shut[:2], "cake shut")}\n      </h2>\n      <div class="lists">'
               + ''.join(f'<ul class="l{j}">\n' + ''.join(tool(*t) for t in l) + '      </ul>' for j, l in enumerate(lists)) + '</div>\n    </section>\n')
mark = svg(*cakes.mark(), 'mark'); open(HOME + '/assets/logo.svg', 'w').write(alone(svg(*cakes.icon(), 'icon')))
page = open(HERE + '/page.html').read().replace('{{GROUPS}}', groups).replace('{{MARK}}', mark).replace('{{SHELL}}', svg(*cakes.shell(), 'shell'))

# ---- the characters each face sets ----
body = re.sub(r'<(style|script|svg)\b.*?</\1>', '', page.split('<body>')[1], flags=re.S); js = re.sub(r'/\*[\s\S]*?\*/|//[^\n]*', '', open(HOME + '/assets/home.js').read())
txt = lambda pat: ''.join(re.sub('<[^>]+>', '', m) for m in re.findall(pat, body, flags=re.S)); AZ = ''.join(map(chr, range(32, 127))); cjk = ''.join(c for c in js if ord(c) > 0x2000)
sets = {'title': ('MantouSans-Regular.ttf', '拍攝小工具箱ㄉ'),
        'name': ('MaokenAssortedSans-TC.otf', txt(r'<b>.*?</b>') + txt(r'<nav.*?</nav>') + txt(r'<strong.*?</strong>') + txt(r'<button.*?</button>') + txt(r'<p class="brand".*?</p>') + cjk + SPARE + AZ),
        'text': ('ChironGoRoundTC-600SB.otf', re.sub('<[^>]+>', '', body) + cjk + ''.join(t['name'] for t in ZT.values()) + AZ + '，。、？「」（）・○→…')}
sys.path.insert(0, PYLIB); from fontTools.ttLib import TTFont
if 'quick' in sys.argv:
    for k, (_, chars) in sets.items():
        cm = TTFont(glob.glob(f'{ROOT}/fonts/home/{k}.*.woff2')[0]).getBestCmap(); new = ''.join(c for c in sorted(set(chars)) if c > ' ' and ord(c) not in cm)
        if new: sys.exit(f'New characters for the {k} font: {new} - run build.py without "quick".')
else:
    out = ROOT + '/fonts/home/'; css = open(HOME + '/assets/home.css').read()
    for k, (src, chars) in sets.items():
        chars = ''.join(sorted(set(chars) - set('\n\t'))); tmp = f'{out}{k}.woff2'
        subprocess.run([sys.executable, '-m', 'fontTools.subset', FONTS + src, '--text=' + chars, '--flavor=woff2', '--no-hinting', '--desubroutinize', '--name-IDs=', '--layout-features=', '--no-recalc-timestamp', '--output-file=' + tmp], check=True, env={**os.environ, 'PYTHONPATH': PYLIB})
        h = hashlib.sha256(open(tmp, 'rb').read()).hexdigest()[:8]; new = f'{k}.{h}.woff2'          # the address changes with the file: browsers keep it for good
        for f in glob.glob(f'{out}{k}.*.woff2'): os.remove(f)
        os.rename(tmp, out + new); css = re.sub(rf'/fonts/home/{k}[.\w]*\.woff2', '/fonts/home/' + new, css)
        cm = TTFont(FONTS + src, lazy=True).getBestCmap(); print(k, len(chars), 'characters', os.path.getsize(out + new) // 1024, 'KB', 'missing:', ''.join(c for c in chars if ord(c) not in cm) or 'none')
    open(HOME + '/assets/home.css', 'w').write(css)
page = page.replace('{{PRELOAD}}', '\n'.join(f'<link rel="preload" href="/fonts/home/{os.path.basename(glob.glob(f"{ROOT}/fonts/home/{k}.*.woff2")[0])}" as="font" type="font/woff2" crossorigin>' for k in ('title', 'name')))
open(HOME + '/index.html', 'w').write(page); print('index.html', len(page.encode()) // 1024, 'KB')
