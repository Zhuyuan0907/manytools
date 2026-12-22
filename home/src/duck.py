"""The drawings of the look with the duck (assets/duck.css): BIG, the three things on the table, and TOOL, one picture for
each tool: the same photo, film or sheet, and what the tool does to it. build.py puts them into the page."""
# One hand: things lying on a table, seen from above; flat colours, two or three tones to a thing; one hard shadow to the
# lower right in a darker yellow. A file keeps its own colours; what is DONE to it is the red thing.
W='#fff'; W2='#dfe5e8'; W3='#b9c3c9'; INK='#211a12'; FILM='#2b2320'; SKY='#58b4ea'; GRASS='#3f9a57'; OR='#ff8a1c'; OR2='#d9640a'
RED='#e33d28'; RED2='#ae2414'; ST='#cdd5da'; ST2='#8d9aa3'; SH='#e9b51c'; LINE='#aeb9c0'

def g(t, s): return f'<g transform="{t}">{s}</g>'
def r(x, y, w, h, f, rx=0): return f'<rect x="{x:g}" y="{y:g}" width="{w:g}" height="{h:g}" fill="{f}"' + (f' rx="{rx:g}"' if rx else '') + '/>'
def c(x, y, rad, f): return f'<circle cx="{x:g}" cy="{y:g}" r="{rad:g}" fill="{f}"/>'
def p(d, f, extra=''): return f'<path d="{d}" fill="{f}"{extra}/>'
def txt(x, y, size, s, f, font='', extra=''): return f'<text x="{x:g}" y="{y:g}" font-size="{size:g}" fill="{f}" text-anchor="middle"{extra}>{s}</text>'

# the duck: a call duck (柯爾鴨), round head, short beak; stands in a box of 100 × 100, feet at y 98
def duck(legs=(44, 58), wing=True):
    L = ''.join(p(f'M{x-2.4} 84h4.8v9.5l8 3.2q.8 2-1.4 2h-11.4z', OR2 if i else OR) for i, x in enumerate(legs))
    body = p('M41 33C41 44 37 50 27 51.5C18 53 9 51 3.5 43.5C-1 62 10 88 45 88C73 88 87 74 84.5 57C83.500 50 80 46 80 38Z', W)
    head = f'<ellipse cx="60" cy="27.500" rx="22.500" ry="21" fill="{W}"/>'
    w = p('M24 63C34 52 56 55 65 63C62 76 42 82 29 75C22 71 21 66.500 24 63Z', W2) if wing else ''
    beak = p('M72 18C84 19 97 25 98.500 30C99.500 34 90 36 72 35Z', OR) + p('M72 33C86 34.500 95 33.500 98.700 31.200C99 37.500 87 41 72 40Z', OR2)
    return L + body + w + beak + head + c(68, 23, 3.500, INK)

# what the camera saw: sky, grass, the duck (100 × 100), stretched to the box it gets
def scene(x, y, w, h, dx=0, dy=0, k=.86, legs=(44, 58), keep=False, sky=SKY, bird=True):
    a = '' if keep else ' preserveAspectRatio="none"'
    return f'<svg x="{x:g}" y="{y:g}" width="{w:g}" height="{h:g}" viewBox="0 0 100 100"{a}>' + r(-60, 0, 220, 100, sky) + r(-60, 78, 220, 30, GRASS) + (g(f'translate({7+dx} {9+dy}) scale({k})', duck(legs)) if bird else '') + '</svg>'

# a print: white paper, the picture, a wide lower edge to write on
def print_(x, y, w, h, rot=0, sh=5, inner='', legs=(44, 58), foot=.21, side=.075, bird=True, blank=''):
    s = w * side; ph = h * (1 - foot) - s
    t = f'rotate({rot} {x+w/2:g} {y+h/2:g})'
    return (g(f'translate({sh} {sh}) {t}', r(x, y, w, h, SH, 3)) if sh else '') + g(t, r(x, y, w, h, W, 3) + (r(x + s, y + s, w - 2 * s, ph, blank) if blank else scene(x + s, y + s, w - 2 * s, ph, legs=legs, bird=bird)) + inner)

# film: dark, holes on both edges that show the table, frames in between
def film_path(x, y, w, h, n, hole=None):
    hw, hh = hole or (h * .085, h * .085); step = w / n
    d = f'M{x:g} {y:g}h{w:g}v{h:g}h{-w:g}z'
    for i in range(n):
        for yy in (y + h * .055, y + h - h * .055 - hh):
            d += f'M{x + step * (i + .5) - hw / 2:.2f} {yy:.2f}h{hw:.2f}v{hh:.2f}h{-hw:.2f}z'
    return d
STEPS = [(-9, (38, 60)), (0, (46, 54)), (9, (38, 62))]
def film(x, y, w, h, frames, n=None, sh=5, first=0, squash=False, skip=0, blank=None):
    fw = w / frames; pad = h * .19; gap = fw * .05
    n = n or round(w / (h * .19))
    s = r(x + sh, y + sh, w, h, SH) if sh else ''
    s += f'<path fill-rule="evenodd" d="{film_path(x, y, w, h, n)}" fill="{FILM}"/>'
    for i in range(skip, frames):
        dx, legs = STEPS[(i + first) % 3]
        if blank:
            s += r(x + fw * i + gap, y + pad, fw - 2 * gap, h - 2 * pad, blank[0]) + txt(x + fw * (i + .5), y + h * .5 + 10, 28, blank[1], '#fff')
            continue
        s += scene(x + fw * i + gap, y + pad, fw - 2 * gap, h - 2 * pad, dx=dx, legs=legs, keep=not squash)
    return s

# a sheet: a title, a small photo like on a form, lines
def lines(x, y, w, h, photo=True, n=4, top=0):
    m = w * .11; y += h * top; s = r(x + m, y + h * .1, w * .36, h * .045, INK)
    s += r(x + m, y + h * .185, w * .28, h * .028, LINE) + r(x + m, y + h * .245, w * .33, h * .028, LINE)
    if photo: s += scene(x + w - m - w * .3, y + h * .1, w * .3, h * .235, k=.9)
    for i in range(n): s += r(x + m, y + h * (.42 + i * .1), (w - 2 * m) * (1 if i != 2 else .62), h * .034, LINE)
    return s
def sheet(x, y, w, h, rot=0, sh=5, inner='', **k):
    t = f'rotate({rot} {x+w/2:g} {y+h/2:g})'
    return (g(f'translate({sh} {sh}) {t}', r(x, y, w, h, SH, 2)) if sh else '') + g(t, r(x, y, w, h, W, 2) + lines(x, y, w, h, **k) + inner)

# the clamp: presses what lies between y 98 and y 160
def clamp(what):
    screw = r(97, 26, 12, 64, ST) + ''.join(r(97, y, 12, 3, ST2) for y in range(64, 88, 6))
    frame = 'M12 58Q12 34 36 34H120Q130 34 130 44V50Q130 60 120 60H52Q46 60 46 66V154Q46 160 52 160H134Q144 160 144 170V180Q144 190 134 190H36Q12 190 12 166Z'
    return p(frame, SH, ' transform="translate(5 5)"') + what + p(frame, RED) + p('M12.500 172Q18 178 36 178H143.800Q144 190 134 190H36Q14 190 12.500 172ZM130 50Q130 60 120 60H52Q46 60 46 66V154L40 160V64Q40 54 50 54H129Q130 53 130 50Z', RED2) + screw + r(88, 30, 30, 34, RED2, 4) + r(64, 14, 78, 11, ST2, 5.5) + r(94, 9, 18, 20, ST, 3) + r(76, 88, 54, 11, ST2, 3)

# scissors, points to the left, crossing at the pivot (0, 0)
def scissors():
    blade = 'M-72 -7L4 -9Q12 -8 12 0Q12 8 4 9Q-30 8 -72 -7Z'
    grip = 'M6 -6L34 2C40 -10 62 -12 72 2C82 18 70 36 52 34C38 32 30 22 30 14L2 6ZM42 12C42 20 50 26 58 24C66 21 67 12 62 6C56 0 42 2 42 12Z'
    one = lambda a, m, f, b: g(f'rotate({a}) scale(1 {m})', p(blade, b) + p(grip, f, ' fill-rule="evenodd"'))
    return one(-17, -1, RED2, ST2) + one(17, 1, RED, ST) + c(0, 0, 4, INK)

def reel(x, y, R):
    import math
    s = c(x + 5, y + 5, R, SH) + c(x, y, R, ST) + c(x, y, R * .93, W)
    for i in range(5):
        a = math.radians(-90 + 72 * i); s += c(x + R * .57 * math.cos(a), y + R * .57 * math.sin(a), R * .235, FILM)
    return s + c(x, y, R * .2, ST) + c(x, y, R * .085, FILM)

def clip(x, y, w=64):   # a binder clip on the upper edge, seen from the front
    k = w / 64
    return g(f'translate({x} {y}) scale({k})', f'<path d="M22 14C16 -6 20 -20 32 -20C44 -20 48 -6 42 14" fill="none" stroke="{ST2}" stroke-width="4.500"/>' + p('M6 0H58L64 26Q64 30 60 30H4Q0 30 0 26Z', INK) + r(1, 24, 62, 6, '#4a3f33', 2))


def disc(x, y, R, ring=RED, rw=9, sh=5):   # a round picture of the duck's head, in a ring
    return (c(x + sh, y + sh, R + rw, SH) if sh else '') + c(x, y, R + rw, ring) + f'<svg x="{x-R}" y="{y-R}" width="{2*R}" height="{2*R}" viewBox="0 0 100 100"><clipPath id="rd"><circle cx="50" cy="50" r="50"/></clipPath><g clip-path="url(#rd)">{r(0,0,100,100,SKY)}{g("translate(-34 14) scale(1.3)", duck())}</g></svg>'

def arrow_down(x, y, w, h, f=RED):
    return p(f'M{x-w*.22:g} {y:g}h{w*.44:g}v{h*.42:g}h{w*.28:g}L{x:g} {y+h:g}L{x-w*.5:g} {y+h*.42:g}h{w*.28:g}z', f)

def turn(x, y, k=1, rot=0):   # a bent arrow: this becomes that
    return g(f'translate({x} {y}) rotate({rot}) scale({k})', p('M-34 20C-34 -12 -8 -26 14 -20V-36L46 -8L14 18V2C0 -4 -14 4 -14 20Z', RED))

def pencil(x, y, rot, L=112):
    return g(f'translate({x} {y}) rotate({rot})', p(f'M0 0L22 -11H{L}V11H22Z', SH, ' transform="translate(1 7)"') + p('M0 0L22 -11V11Z', '#f3d3a4') + p('M0 0L8 -4V4Z', INK) + r(22, -11, L - 40, 22, RED) + r(22, 3, L - 40, 8, RED2) + r(L - 18, -11, 8, 22, ST) + p(f'M{L-10} -11H{L-2}Q{L+4} -11 {L+4} -5V5Q{L+4} 11 {L-2} 11H{L-10}Z', '#f59a8c'))

def loupe(x, y, R, inner):
    a = 'rotate(45)'
    h = r(R + 2, -9, 18, 18, ST2) + r(R + 16, -12, 44, 24, RED, 10)
    return (g(f'translate({x+5} {y+5})', c(0, 0, R + 9, SH) + g(a, r(R, -12, 60, 24, SH, 10))) +
            g(f'translate({x} {y})', g(a, h) + c(0, 0, R + 9, RED) + c(0, 0, R, '#fff') + inner))

def star(x, y, R, f=RED):
    import math
    return p('M' + 'L'.join(f'{x + (R if i % 2 == 0 else R*.46) * math.sin(math.pi*i/5):.1f} {y - (R if i % 2 == 0 else R*.46) * math.cos(math.pi*i/5):.1f}' for i in range(10)) + 'Z', f)

def stamp(x, y, rot=0):   # a rubber stamp, from the side
    shape = 'M-13 -62A19 19 0 1 1 13 -62C9 -50 9 -40 14 -28H34Q40 -28 40 -22V-8H-40V-22Q-40 -28 -34 -28H-14C-9 -40 -9 -50 -13 -62Z'
    return g(f'translate({x} {y}) rotate({rot})', p(shape, SH, ' transform="translate(5 5)"') + p(shape, RED) + r(-40, -16, 80, 8, RED2) + r(-36, -8, 72, 7, INK, 2))

def ring(x, y, R):   # the arcade cabinet's round screen: eight buttons round it, notes flying outwards
    import math
    def arc(a, r0, r1, half, f, dx=0):
        P = lambda rr, d: (x + dx + rr * math.cos(math.radians(a + d)), y + dx + rr * math.sin(math.radians(a + d)))
        (x0, y0), (x1, y1), (x2, y2), (x3, y3) = P(r0, -half), P(r1, -half), P(r1, half), P(r0, half)
        return f'<path d="M{x0:.1f} {y0:.1f}L{x1:.1f} {y1:.1f}A{r1:g} {r1:g} 0 0 1 {x2:.1f} {y2:.1f}L{x3:.1f} {y3:.1f}A{r0:g} {r0:g} 0 0 0 {x0:.1f} {y0:.1f}Z" fill="{f}" stroke="{f}" stroke-width="{R*.05:g}" stroke-linejoin="round"/>'
    A = [22.5 + 45 * i for i in range(8)]
    s = c(x + 5, y + 5, R * .9, SH) + ''.join(arc(a, R * .84, R * .97, 15, SH, 5) for a in A)
    s += c(x, y, R * .9, ST2) + ''.join(arc(a, R * .84, R * .97, 15, W) for a in A) + c(x, y, R * .8, ST) + c(x, y, R * .75, '#26305c')
    for a in A: s += c(x + R * .64 * math.cos(math.radians(a)), y + R * .64 * math.sin(math.radians(a)), R * .022, '#fff')
    def note(a, d, f):
        a = math.radians(a); X, Y = x + R*d*math.cos(a), y + R*d*math.sin(a)
        return c(X, Y, R * .16, f) + c(X, Y, R * .08, '#26305c')
    return s + note(-112.5, .46, '#ff7fa8') + note(22.5, .5, '#ff7fa8') + note(157.5, .42, '#ff7fa8') + star(x + R*.1, y - R*.02, R*.2, '#6fd0f5')

def film_v(x, y, w, h):   # a piece of film hanging down
    return g(f'translate({x+w} {y}) rotate(90)', p(f'M0 0h{h}v{w}h{-h}z', SH, ' transform="translate(5 -5)"') + f'<path fill-rule="evenodd" d="{film_path(0, 0, h, w, 7)}" fill="{FILM}"/>') + scene(x + w * .19, y + 22, w * .62, h - 32, keep=True)

def note(f): return g('rotate(-18 126 178)', f'<ellipse cx="126" cy="178" rx="19" ry="14.500" fill="{f}"/>') + g('rotate(-18 176 166)', f'<ellipse cx="176" cy="166" rx="19" ry="14.500" fill="{f}"/>') + p('M133 116L194 101V166H183V126L144 135.500V178H133Z', f)
BIG = {
 'video': film(66, 122, 192, 72, 3, n=16, sh=5, skip=1) + reel(82, 96, 82),
 'photo': print_(8, 6, 152, 184, -4),
 'pdf': sheet(0, 32, 128, 164, 0, sh=5, top=.09) + clip(32, 22),
}
def crop():
    x, y, w, h = 6, 6, 160, 184
    s = w * .075
    ph = h * .79 - s
    X, Y, R = x + s + 78, y + s + 54, 40
    sc = scene(x + s, y + s, w - 2 * s, ph)
    m = ''.join(g(f'translate({X} {Y}) rotate({q})', p('M-50 -26V-44Q-50 -50 -44 -50H-26V-42H-42V-26Z', '#fff')) for q in (0, 90, 180, 270))
    return print_(x, y, w, h, 0) + r(x + s, y + s, w - 2 * s, ph, '#26343f" fill-opacity=".5') + f'<clipPath id="cr"><circle cx="{X}" cy="{Y}" r="{R}"/></clipPath><g clip-path="url(#cr)">{sc}</g>' + m


TOOL = {
 # 壓縮: pressed flat
 'video': clamp(film(48, 99, 116, 61, 1, n=9, sh=5, squash=True)),
 'image': clamp(print_(50, 99, 116, 61, 0, 5)),
 'pdf': clamp(r(57, 104, 108, 61, SH, 2) + r(52, 99, 108, 61, W, 2) + r(60, 106, 30, 5, INK) + ''.join(r(60, y, wd, 3.500, LINE) for y, wd in ((118, 30), (126, 26), (134, 30), (142, 18))) + scene(97, 106, 55, 46)),
 # 轉檔: this becomes that
 'convert': film(2, 8, 104, 76, 1, n=7, blank=(W3, 'MOV')) + film(76, 86, 120, 84, 1, n=8) + r(118, 152, 78, 38, W, 5) + txt(157, 181, 28, 'MP4', RED) + turn(140, 50, .8, 38) + g('translate(-42 60) scale(.62)', note(INK)),
 'format': print_(4, 6, 98, 114, 0, 5, txt(53, 115, 24, 'HEIC', '#5f6b75') + txt(53, 76, 58, '?', '#fff'), blank=W3) + print_(92, 72, 100, 120, 0, 5, txt(142, 187, 24, 'JPG', RED)) + turn(132, 40, .8, 38),
 # 剪輯: scissors through the film
 'cut': g('rotate(-7 60 120)', film(2, 104, 84, 74, 1, n=6)) + g('rotate(5 150 120)', film(106, 104, 92, 74, 1, n=6, first=2)) + g('translate(97 92) rotate(-90) scale(.98)', scissors()),
 # 下載: out of an address, down
 'download': g('translate(100 0)', film_v(-36, 34, 72, 100)) + r(15, 13, 180, 42, SH, 21) + r(10, 8, 180, 42, W, 21) + txt(100, 37, 22, 'https://', '#5f6b75') + arrow_down(100, 130, 92, 60),
 'maimai': film(56, 134, 140, 60, 2, n=11, skip=1) + ring(82, 86, 81),
 # 裁頭貼: the head, cut out round
 'crop': crop(),
 # 查 Gravatar: an address, and whose face it is
 'avatar': disc(100, 62, 50, W, 7) + r(21, 91, 168, 104, SH, 5) + r(16, 86, 168, 104, W, 5) + p('M16 91Q16 86 21 86H179Q184 86 184 91L100 146Z', W2) + txt(100, 176, 74, '@', RED),
 # 挑照片: the one that is taken out
 'pick': g('translate(100 236)', ''.join(g(f'rotate({a})', print_(-35, -172, 70, 86, 0, 4, bird=False)) for a in (-23, 23)) + print_(-47, -226, 94, 116, 0, 5)) + star(56, 24, 25),
 # 改檔名: written on the edge
 'rename': print_(14, 6, 150, 184, 0, 5, txt(62, 180, 28, '竺原', INK)) + pencil(92, 178, -42),
 # 看參數: read off with a loupe
 'exif': print_(4, 4, 150, 182, 0) + loupe(114, 118, 42, txt(0, 10, 27, 'f/2.8', INK)),
 # 拆分・合併: one becomes two
 'split': '', 'watermark': sheet(8, 6, 130, 184, 0, 5, g('translate(73 96) rotate(-24)', f'<rect x="-60" y="-19" width="120" height="38" rx="4" fill="#fff" stroke="{RED}" stroke-width="5"/>' + txt(0, 7, 18.500, '僅供租屋使用', RED))) + stamp(152, 190),
}
def half(top):
    zig = [(130, 84), (114, 70), (98, 86), (82, 70), (65, 86), (49, 70), (32, 86), (16, 70), (0, 84)]
    if top: d = 'M0 0H130L' + 'L'.join(f'{x} {y}' for x, y in zig) + 'Z'
    else: d = 'M0 164V84L' + 'L'.join(f'{x} {y}' for x, y in reversed(zig)) + 'V164Z'
    n = 'ht' if top else 'hb'
    return p(d, SH, ' transform="translate(5 5)"') + p(d, W) + f'<clipPath id="{n}"><path d="{d}"/></clipPath><g clip-path="url(#{n})">{lines(0, 0, 130, 164)}</g>'
TOOL['split'] = g('rotate(-5 46 100)', sheet(4, 34, 84, 122, 0, 5, n=4)) + g('rotate(5 154 100)', r(117, 39, 84, 122, SH, 2) + r(112, 34, 84, 122, W, 2) + ''.join(r(121, y, wd, 4.200, LINE) for y, wd in ((48, 66), (60, 66), (72, 40), (90, 66), (102, 66), (114, 66), (126, 30)))) + ''.join(r(97, y, 6, 14, RED, 3) for y in range(14, 190, 23))
VB = {'video': 258, 'photo': 170, 'pdf': 128}
# every drawing starts at the left edge its name starts at
for k, d in {'video': 12, 'image': 12, 'pdf': 12, 'convert': 4, 'format': 4, 'download': 10, 'crop': 6, 'avatar': 16, 'pick': 1, 'rename': 14, 'exif': 4, 'split': 0, 'watermark': 8}.items():
    TOOL[k] = g(f'translate({-d} 0)', TOOL[k])
