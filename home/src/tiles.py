"""The home page's pictures: one tile for each tool, its own colour (the one its page has) and on it what goes in and what comes
out — a big film and a small one, HEIC and JPG, an envelope and a face. The photos are all of the same duck, who also stands on
the hill at the foot of the page. build.py puts them into the page.
A tile is 176 × 132: what goes in stands around x 41, an arrow at 90, what comes out around x 134. Flat colours, one hard shadow
to the lower right in a darker shade of the tile, words only where they are the point (at least 17 high, so they can be read)."""
W = '#fff'; INK = '#1f2733'; SKY = '#6cc3f2'; GRASS = '#4ea765'; OR = '#ff8a1c'; OR2 = '#dd650a'; RED = '#e23b2e'; WING = '#dce4ea'; LINE = '#b7c3cf'

def rgb(h): h = h if len(h) == 7 else '#' + ''.join(x * 2 for x in h[1:]); return [int(h[i:i + 2], 16) for i in (1, 3, 5)]
def mix(a, b, t): return '#' + ''.join(f'{round(x + (y - x) * t):02x}' for x, y in zip(rgb(a), rgb(b)))
def r(x, y, w, h, f, rx=0, more=''): return f'<rect x="{x:g}" y="{y:g}" width="{w:g}" height="{h:g}" fill="{f}"' + (f' rx="{rx:g}"' if rx else '') + f'{more}/>'
def c(x, y, rad, f, more=''): return f'<circle cx="{x:g}" cy="{y:g}" r="{rad:g}" fill="{f}"{more}/>'
def p(d, f, more=''): return f'<path d="{d}" fill="{f}"{more}/>'
def ln(d, s, w, more=''): return f'<path d="{d}" fill="none" stroke="{s}" stroke-width="{w:g}" stroke-linecap="round" stroke-linejoin="round"{more}/>'
def g(t, s, cls=''): return f'<g{f" class={chr(34)}{cls}{chr(34)}" if cls else ""}{f" transform={chr(34)}{t}{chr(34)}" if t else ""}>{s}</g>'
def tx(x, y, size, s, f, more=''): return f'<text x="{x:g}" y="{y:g}" font-size="{size:g}" fill="{f}" text-anchor="middle"{more}>{s}</text>'

# the duck: a call duck (柯爾鴨), round head, short beak; stands in a box of 100 × 100, feet at y 98
def duck():
    legs = ''.join(p(f'M{x-2.4} 84h4.8v9.5l8 3.2q.8 2-1.4 2h-11.4z', OR2 if i else OR) for i, x in enumerate((44, 58)))
    return (legs + p('M41 33C41 44 37 50 27 51.5C18 53 9 51 3.5 43.5C-1 62 10 88 45 88C73 88 87 74 84.5 57C83.5 50 80 46 80 38Z', W)
            + p('M24 63C34 52 56 55 65 63C62 76 42 82 29 75C22 71 21 66.5 24 63Z', WING)
            + p('M72 18C84 19 97 25 98.5 30C99.5 34 90 36 72 35Z', OR) + p('M72 33C86 34.5 95 33.5 98.7 31.2C99 37.5 87 41 72 40Z', OR2)
            + f'<ellipse cx="60" cy="27.5" rx="22.5" ry="21" fill="{W}"/>' + c(68, 23, 3.5, INK))
DEFS = f'<symbol id="duck" viewBox="0 0 100 100">{duck()}</symbol>'
def bird(x, y, s): return f'<use href="#duck" x="{x:g}" y="{y:g}" width="{s:g}" height="{s:g}"/>'

# what the camera saw; its middle, however wide the frame
def scene(x, y, w, h, k=.94, sky=SKY, grass=GRASS):
    s = min(w, h) * k; return r(x, y, w, h, sky) + r(x, y + h * .8, w, h * .2, grass) + bird(x + (w - s) / 2, y + h * .93 - s, s)

class Tile:
    def __init__(self, col): self.t = col; self.d = mix(col, '#000000', .22); self.l = mix(col, W, .84); self.m = mix(col, W, .45)
    def sh(self, x, y, w, h, rx=5, o=4): return r(x + o, y + o, w, h, self.d, rx)
    def arrow(self, x=90, y=66): return g('', ln(f'M{x-7} {y}H{x+6}M{x} {y-7}L{x+7} {y}L{x} {y+7}', W, 5.5), 'to')
    def film(self, x, y, w, h, f=W, play=None):   # a clip: holes on both sides, a play sign
        e = w * .16; n = 3; hh = h / n * .42
        holes = ''.join(r(xx, y + h * (i + .5) / n - hh / 2, e * .46, hh, self.t, 1) for i in range(n) for xx in (x + e * .3, x + w - e * .76)); k = min(w, h) * .23; cx = x + w / 2; cy = y + h / 2
        return self.sh(x, y, w, h) + r(x, y, w, h, f, 5) + holes + p(f'M{cx-k*.75:g} {cy-k:g}L{cx+k:g} {cy:g}L{cx-k*.75:g} {cy+k:g}Z', play or self.t, f' stroke="{play or self.t}" stroke-width="{k*.35:g}" stroke-linejoin="round"')
    def photo(self, x, y, w, h, b=4, foot=0, **k): return self.sh(x, y, w, h, 4) + r(x, y, w, h, W, 4) + scene(x + b, y + b, w - 2 * b, h - 2 * b - foot, **k)
    def page(self, x, y, w, h, n=4, title=True): # a sheet with a turned corner
        k = w * .26; s = p(f'M{x+4:g} {y}H{x+w-k:g}L{x+w:g} {y+k:g}V{y+h-4:g}Q{x+w:g} {y+h:g} {x+w-4:g} {y+h:g}H{x+4:g}Q{x:g} {y+h:g} {x:g} {y+h-4:g}V{y+4:g}Q{x:g} {y:g} {x+4:g} {y:g}Z', W)
        s = g('translate(4 4)', s.replace(f'fill="{W}"', f'fill="{self.d}"')) + s + p(f'M{x+w-k:g} {y:g}V{y+k-2:g}Q{x+w-k:g} {y+k:g} {x+w-k+2:g} {y+k:g}H{x+w:g}Z', self.m)
        top = y + k + h * .1; gap = (h - k - h * .1 - w * .16 - 2.4) / max(n - 1, 1)
        for i in range(n): s += r(x + w * .16, top + gap * i - 2.4, w * (.68 if i % 2 == 0 or n < 3 else .5), 4.8, LINE, 2.4)
        return s
    def tag(self, x, y, s, size=18, f=W): return tx(x, y, size, s, f)

C = {'video': '#2c6be0', 'convert': '#d87a10', 'cut': '#4a54d2', 'download': '#d9372f', 'maimai': '#dd3f68', 'pdf': '#17935a', 'watermark': '#118c9c',
     'image': '#ea6a1a', 'format': '#1c86c9', 'pick': '#9a45bf', 'rename': '#66941a', 'exif': '#bf8a0c', 'crop': '#d63d89', 'avatar': '#7350e0'}
T = {k: Tile(v) for k, v in C.items()}
def draw(k):
    t = T[k]; out = lambda s: g('', s, 'out')   # (what comes out: it pops up once when the tool is pointed at)
    if k == 'video': return t.film(12, 27, 60, 54) + t.tag(42, 111, '50 MB') + t.arrow(y=60) + out(t.film(111, 41, 38, 34)) + t.tag(130, 111, '5 MB')
    if k == 'convert': return t.film(13, 22, 56, 51) + t.tag(41, 106, 'MOV', 21) + t.arrow(y=52) + out(t.film(106, 22, 56, 51)) + t.tag(134, 106, 'MP4', 21)
    if k == 'cut':
        strip = lambda x, w, n, f: t.sh(x, 54, w, 58, 5) + r(x, 54, w, 58, f, 5) + ''.join(r(x + (w + 6.5 - 13 * n) / 2 + i * 13, y, 6.5, 7, t.t, 1.5) for i in range(n) for y in (60, 99))
        play = p('M112 70L129 83L112 96Z', t.t, f' stroke="{t.t}" stroke-width="5" stroke-linejoin="round"')
        blades = ln('M77 40L61 76M49 40L65 76', W, 7) + ''.join(f'<circle cx="{x}" cy="29" r="10" fill="none" stroke="{W}" stroke-width="6.5"/>' for x in (45, 81))
        return strip(13, 42, 3, t.m) + strip(73, 90, 7, W) + play + g('', ''.join(ln(d, t.t, 14) for d in ('M77 40L61 76', 'M49 40L65 76')) + blades, 'snip')
    if k == 'download':
        ring = lambda x: f'<rect x="{x}" y="-10.5" width="35" height="21" rx="10.5" fill="none" stroke="{W}" stroke-width="7.5"/>'
        return g('translate(42 66) rotate(-45)', ring(-32) + ring(-3)) + t.arrow(y=66) + out(t.film(105, 22, 56, 51) + ln('M133 86V108M122 98L133 109L144 98', W, 6.5))
    if k == 'maimai':
        ring = t.sh(12, 17, 58, 96, 9) + r(12, 17, 58, 96, W, 9) + r(20, 25, 42, 11, t.m, 3) + c(41, 73, 24, t.t) + c(41, 73, 16, W) + ''.join(c(41 + 20 * x, 73 + 20 * y, 3, W) for x, y in ((.38, .92), (.92, .38), (.92, -.38), (.38, -.92), (-.38, -.92), (-.92, -.38), (-.92, .38), (-.38, .92))) + p('M37 65L50 73L37 81Z', t.t, f' stroke="{t.t}" stroke-width="2" stroke-linejoin="round"')
        song = lambda y: t.sh(107, y, 56, 26, 5) + r(107, y, 56, 26, W, 5) + p(f'M116 {y+7}L126 {y+13}L116 {y+19}Z', t.t, f' stroke="{t.t}" stroke-width="2" stroke-linejoin="round"') + r(133, y + 7, 23, 4.6, LINE, 2.3) + r(133, y + 14.5, 15, 4.6, LINE, 2.3)
        return ring + t.arrow(y=65) + out(song(17) + song(52) + song(87))
    if k == 'pdf': return t.page(13, 26, 56, 78, 5) + t.arrow(y=65) + out(t.page(108, 15, 38, 48, 3) + t.page(124, 70, 38, 48, 3))
    if k == 'watermark': return t.page(13, 26, 56, 78, 5) + t.arrow(y=65) + t.page(109, 26, 56, 78, 5) + out(g('translate(3 0) rotate(-20 134 76)', r(107, 60, 54, 32, W, 5, f' stroke="{RED}" stroke-width="4"') + tx(134, 84.4, 22, '機密', RED)))
    if k == 'image': return t.photo(11, 20, 61, 61) + t.tag(41.5, 111, '9 MB') + t.arrow(y=60) + out(t.photo(111, 39, 38, 38, 3)) + t.tag(130, 111, '1 MB')
    if k == 'format': return t.photo(13, 18, 56, 56) + t.tag(41, 106, 'HEIC', 21) + t.arrow(y=50) + out(t.photo(106, 18, 56, 56)) + t.tag(134, 106, 'JPG', 21)
    if k == 'pick':
        pile = ''.join(g(f'rotate({a} 41 68)', t.sh(16, 40, 48, 52, 4, 3) + r(16, 40, 48, 52, f, 4) + r(20, 44, 40, 38, m)) for a, f, m in ((-19, t.l, t.m), (15, t.l, t.m))) + g('rotate(-3 41 68)', t.photo(17, 41, 48, 52, foot=6))
        star = 'M0 -15L4.4 -5.6L14.6 -4.3L7 2.7L9 12.9L0 7.8L-9 12.9L-7 2.7L-14.6 -4.3L-4.4 -5.6Z'
        return pile + t.arrow(y=66) + t.photo(104, 36, 54, 62, foot=8) + out(g('translate(154 92) scale(1.1)', p(star, '#ffd23c', f' stroke="{t.t}" stroke-width="7" stroke-linejoin="round" paint-order="stroke"')))
    if k == 'rename': return t.photo(16, 16, 50, 50) + t.sh(6, 79, 70, 31, 6, 3) + r(6, 79, 70, 31, t.l, 6) + tx(41, 100.5, 17, 'IMG_01', t.d) + t.arrow(y=44) + t.photo(109, 16, 50, 50) + out(t.sh(99, 79, 70, 31, 6, 3) + r(99, 79, 70, 31, W, 6) + tx(134, 101.5, 19, '小鴨1', INK))
    if k == 'exif': return t.photo(11, 35, 59, 63) + t.arrow(y=66) + out(t.sh(105, 17, 59, 98, 7) + r(105, 17, 59, 98, W, 7) + tx(134.5, 41, 18, 'f/2.8', INK) + tx(134.5, 72.5, 18, '1/250', INK) + tx(134.5, 104, 18, '400', INK) + r(112, 49.5, 45, 2.6, LINE, 1) + r(112, 81, 45, 2.6, LINE, 1))
    round_ = lambda i, s: f'<clipPath id="{i}"><circle cx="134" cy="66" r="27.5"/></clipPath>' + out(g('translate(137 66) scale(.92) translate(-134 -66)', c(138, 70, 32.5, t.d) + c(134, 66, 32.5, W) + f'<g clip-path="url(#{i})">{s}</g>'))
    if k == 'crop': return t.photo(11, 34, 60, 64) + f'<circle cx="47" cy="57" r="21" fill="none" stroke="{t.t}" stroke-width="4.5" stroke-dasharray="7.5 5.7"/>' + t.arrow(y=66) + round_('cp', r(104, 36, 60, 60, SKY) + bird(82, 42, 76))
    if k == 'avatar':
        env = t.sh(9, 36, 63, 50, 6) + r(9, 36, 63, 50, W, 6) + ln('M14 42L40.5 63L67 42', t.t, 4.5) + c(40.5, 81, 21, t.t) + tx(40.5, 90, 28, '@', W)
        man = r(104, 36, 60, 60, '#ffd23c') + p('M105 100C106 83 121 79 134 79S162 83 163 100Z', RED) + c(134, 63, 14.5, '#ffd9b8') + p('M118 63C116 47 125 44 134 44S152 47 150 63C149 56 144 54 134 54S119 56 118 63Z', INK)
        return env + t.arrow(y=66) + round_('av', man)
TILE = {k: r(0, 0, 176, 132, C[k], 19) + draw(k) for k in C}
