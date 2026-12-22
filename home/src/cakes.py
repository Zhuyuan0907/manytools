# Draws the wheel cakes from one plan, as they lie on a counter: a drum seen from 33 degrees above, two baked halves with the
# seam between them. The front may be gone (cut with a knife, pulled apart, bitten); then the filling comes out of the hole.
# Flat colours, no outlines. Every drawing is in the same units: the cake is 200 wide, the middle of its top at 0,0, its foot at y 121.
#   python3 cakes.py > sheet.html   all drawings, large
import math, os, sys
FONTS = os.environ.get('ZT_FONTS', os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../server/data/home-fonts')) + '/'; PYLIB = FONTS + 'pylib'
sys.path.insert(0, PYLIB)
if not all(os.path.exists(FONTS + f) for f in ('MantouSans-Regular.ttf', 'MaokenAssortedSans-TC.otf', 'ChironGoRoundTC-600SB.otf')): sys.exit(f'The three fonts are not in {FONTS} (they are too large for the repository): home/src/build.py says at its top where they come from. Another folder: ZT_FONTS=...')
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
R, K, H = 100, .55, 66          # radius, how flat a circle looks from here, height
C = dict(top='#e39c43', ring='#d78c34', rim='#f4c275', side='#f8dc9c', low='#f0c884', foot='#e7b768', seam='#fff1cd', gap='#c98a3c', skin='#d4923f', sponge='#fdeabb', brand='#5b260c')
rad, pi = math.radians, math.pi
f1 = lambda v: ('%.1f' % v).rstrip('0').rstrip('.').replace('-0', '0') if abs(v) < .05 else ('%.1f' % v).rstrip('0').rstrip('.')
pt = lambda p: f1(p[0]) + ' ' + f1(p[1])
lin = lambda a, b, n: [a + (b - a) * i / (n - 1) for i in range(n)]
path = lambda d, fill, extra='': f'<path fill="{fill}" d="{d}"{extra}/>'
def poly(ps):          # corner to corner, written as steps in tenths: short
    q = [(round(x, 1), round(y, 1)) for x, y in ps]; q = [q[0]] + [b for a, b in zip(q, q[1:]) if a != b]; n = lambda v: f1(v).replace('0.', '.') if abs(v) < 1 else f1(v)
    step = [n(b[i] - a[i]) for a, b in zip(q, q[1:]) for i in (0, 1)]
    return 'M' + pt(q[0]) + 'l' + ''.join(v if v[0] == '-' or not i else ' ' + v for i, v in enumerate(step)) + 'z'
inside = lambda clip, name, what: f'<clipPath id="{name}"><path d="{clip}"/></clipPath><g clip-path="url(#{name})">{what}</g>'
def curve(ps):          # a smooth closed line through all points, however far apart they are (filling.js has the same)
    n = len(ps); d = 'M' + pt(ps[0])
    def way(a, c): x, y = c[0] - a[0], c[1] - a[1]; l = math.hypot(x, y) or 1; return x / l, y / l
    for i in range(n):
        a, b, c, e = ps[i - 1], ps[i], ps[(i + 1) % n], ps[(i + 2) % n]; h = math.dist(b, c) * .36; u, v = way(a, c), way(b, e)
        d += 'C' + ' '.join(map(pt, ((b[0] + u[0] * h, b[1] + u[1] * h), (c[0] - v[0] * h, c[1] - v[1] * h), c)))
    return d + 'Z'

# ---- the round cake: angle a (0 = right, 90 = towards us), t = 0 at the top edge, 1 at the foot ----
rr = lambda a: 1 + .008 * math.sin(2 * a + 1.1) + .005 * math.sin(3 * a + .4)          # no wheel cake is a perfect circle
def F(t):          # the wall from top to foot: a tight round edge, then straight, fullest at the seam
    e = lambda x, w, d: d * (1 - math.sqrt(max(0, 1 - max(0, 1 - x / w) ** 2)))
    return 1 - e(t, .11, .045) - e(1 - t, .16, .07) + .005 * math.sin(pi * t)
def at(a, t, r=1.0): q = R * r * F(t) * rr(a); return (q * math.cos(a), q * math.sin(a) * K + t * H)
def rim(a): q = R * F(0) * rr(a); return (q * math.cos(a), q * math.sin(a))          # in plan (x to the right, z towards us)
ring = lambda t, r=1.0, a0=0, a1=2 * pi, n=80: [at(a, t, r) for a in lin(a0, a1, n)]
def band(a0, a1, t0, t1):          # a piece of the wall
    A = lin(a0, a1, max(3, int(abs(a0 - a1) / .08))); T = lin(t0, t1, 9)
    return poly([at(a, t0) for a in A] + [at(a1, t) for t in T] + [at(a, t1) for a in A[::-1]] + [at(a0, t) for t in T[::-1]])
SEAM = {'影片': 0, '照片': 2.1, 'PDF': 4}; seam = 0          # every cake has a seam of its own
def wall(a0, a1, t0=0):          # bands on top of each other round off the edges; the batter that ran out between the halves makes the seam
    o = '' if t0 else ''.join(path(band(a0, a1, t, .56), C['side']) for t in (0, .035, .11)) + path(band(a0, a1, 0, .045), C['rim'])
    o += ''.join(path(band(a0, a1, .5, t), C['low']) for t in (.84, .9, .95, .98, 1))
    A = lin(a0, a1, max(5, int(abs(a0 - a1) / .05))); s = lambda a: .45 + .55 * math.sin(a)
    S = [a for a in A if math.sin(a) > .62]          # the shade at the foot, thin at both ends
    if S: o += path(poly([at(a, .975 - .085 * ((math.sin(a) - .62) / .38) ** .8) for a in S] + [at(a, .975) for a in S[::-1]]), C['foot'])
    if t0: return o
    low = lambda a, d, m: .5 + s(a) * (d + m * math.sin(a * 7 + 1 + seam) + m * .6 * math.sin(a * 16 + 2 + seam * 1.7))
    line = lambda up, d, m, c: path(poly([at(a, .5 - up * s(a)) for a in A] + [at(a, low(a, d, m)) for a in A[::-1]]), c)
    return o + line(0, .1, .022, C['gap']) + line(.045, .045, .012, C['seam'])

font = TTFont(FONTS + 'MantouSans-Regular.ttf'); gs = font.getGlyphSet(); cmap = font.getBestCmap(); upm = font['head'].unitsPerEm
def word(s, size, cx, base, sy=.86, gap=0, fill=C['brand']):          # burnt in with an iron, lying on the top like the top does
    k = size / upm; w = sum(gs[cmap[ord(c)]].width * k + gap for c in s) - gap; x = cx - w / 2; out = []
    for c in s:
        g = gs[cmap[ord(c)]]; pen = SVGPathPen(gs, ntos=f1); g.draw(TransformPen(pen, (k, 0, 0, k * -sy, x, base))); out.append(pen.getCommands()); x += g.width * k + gap
    return path(''.join(out), fill)
WORD = {'影片': (70, 0, 14, .86, 2), '照片': (70, 0, 14), 'PDF': (51, 0, 13, 1)}          # the same place on the open and the closed cake
burnt = lambda s: word(s, *WORD.get(s, (70, 0, 14)))

# ---- the broken edge: a line in plan from the wall on the left (angle aL) to the wall on the right (aR) ----
def line(aL, aR, bend=lambda t: 0, n=80):
    s, e = rim(aL), rim(aR); dx, dz = e[0] - s[0], e[1] - s[1]; L = math.hypot(dx, dz)
    return [(s[0] + dx * t - dz / L * bend(t), s[1] + dz * t + dx / L * bend(t)) for t in lin(0, 1, n)]
def mouth(cx, cz, r, marks, bump):          # the arc of a mouth, a round dent for every tooth; the outer two begin and end in the middle of a dent
    A = [i / 1440 * 2 * pi - pi / 2 for i in range(1441)]; hit = [a for a in A if math.dist(rim(a), (cx, cz)) < r + bump * .95]; aR, aL = min(hit), max(hit)
    b = lambda a: math.atan2(rim(a)[1] - cz, rim(a)[0] - cx) % (2 * pi); u, full, q = b(aL), b(aR) - b(aL), []
    for i, w in enumerate(marks):
        for t in lin(0, 1, 16)[(1 if q else 0):]:
            h = .42 + .58 * t if i == 0 else .58 * t if i == len(marks) - 1 else t; d = r + bump * math.sin(pi * h) ** .7; q.append((cx + d * math.cos(u + full * w * t), cz + d * math.sin(u + full * w * t)))
        u += full * w
    q[0], q[-1] = rim(aL), rim(aR); return q, aL, aR
def soften(q, aL, aR, r):          # baked dough has no sharp corners: round off where the broken edge meets the wall
    def end(q, a, d):
        c = q[0]; i = next(i for i, p in enumerate(q) if math.dist(p, c) > r); s = rim(a + d); e = q[i]
        return [tuple((1 - t) ** 2 * s[k] + 2 * t * (1 - t) * c[k] + t * t * e[k] for k in (0, 1)) for t in lin(0, 1, 9)] + q[i + 1:]
    q = end(q, aL, r / 95); return end(q[::-1], aR, -r / 95)[::-1], aL + r / 95, aR - r / 95

def cake(name, say, q=None, aL=0, aR=0, fill='', shade='', skirt=(9, 10), belly=(0, .08, .42), more=''):
    """q: the broken edge; none = a whole cake. skirt: how thick the dough shows (at the sides, at the top).
    belly: how far the filling leans out over the crust on its way down. more: what lies in the filling.
    Everything about the hole hangs on q, so crust, wall and top always end in the same points."""
    global seam; seam = SEAM.get(say, 0)
    o = []; top = ring(0)
    if q:
        def cut(p, h):          # a point of the broken face, h below the top: near the wall it follows the wall
            a = math.atan2(p[1], p[0]); k = (math.hypot(*p) / math.hypot(*rim(a))) ** 9; f = 1 + (F(max(0, min(1, h / H))) / F(0) - 1) * k
            return p[0] * f, p[1] * f * K + h
        deep = lambda p: math.hypot(*rim(math.atan2(p[1], p[0]))) - math.hypot(*p)
        def inner(d, m): i = [i for i, p in enumerate(q) if deep(p) >= d and p[0] - q[0][0] >= m and q[-1][0] - p[0] >= m]; return q[i[0]:i[-1] + 1]
        T = lin(0, 1, 20)
        back = poly([at(aL + .08, t) for t in T[:0:-1]] + [cut(p, -min(1.5, deep(p) / 3)) for p in q] + [at(aR - .08, t) for t in T[1:]] + [cut(p, H) for p in q[::-1]])          # it goes on a little behind wall and top: no gaps
        s = inner(1.6, 1.6); dough = poly([cut(p, 1.8) for p in s] + [cut(s[-1], h) for h in lin(4, H, 12)] + [cut(p, H) for p in s[::-1]] + [cut(s[0], h) for h in lin(H, 4, 12)])
        m = inner(skirt[0], skirt[0]); L = [0]
        for a, b in zip(m, m[1:]): L.append(L[-1] + abs(b[0] - a[0]))
        round_ = lambda x, r=13: r - math.sqrt(max(0, r * r - max(0, r - x) ** 2)); up = [cut(p, skirt[1] + round_(min(l, L[-1] - l))) for p, l in zip(m, L)][::2]
        (xl, yl), (xr, yr), fl, fr = up[0], up[-1], at(aL, 1), at(aR, 1); fl, fr = (fl[0] - 2.5, fl[1] + 1), (fr[0] + 2.5, fr[1] + 1)
        side = lambda x, y, f: [(x + (f[0] - x) * k, y + (f[1] - y) * t) for t, k in zip((.3, .55, .8, 1), (*belly, 1))]
        pour = lambda up: curve(up + side(xr, yr, fr) + [(fr[0] - 5, fr[1] + 8), (0, fr[1] + 11), (fl[0] + 5, fl[1] + 8)] + side(xl, yl, fl)[::-1])
        flow, light = pour(up), pour([(x, y + 5.5 * (3 - 2 * w) * w * w) for w, (x, y) in ((min(1, 4.5 * p, 4.5 * (1 - p)), q) for p, q in zip(lin(0, 1, len(up)), up))])
        o += [path(poly([p for t in (.15, .11, .08, .055) for p in ring(t, 1, aR, aL - 2 * pi)]), C['side']), path(poly(ring(.035, 1, aR, aL - 2 * pi)), C['rim'])]
        o += [path(back, C['skin']), path(dough, C['sponge']), wall(pi, aL), wall(aR, 0), path(flow, fill), inside(flow, 'in-' + name, path(poly([(-120, 0), (120, 0), (120, 58), (-120, 58)]), shade) + path(light, fill) + more)]
        top = ring(0, 1, aL, aR + 2 * pi) + [(x, z * K) for x, z in q[::-1]]; feet = (*fl, *fr)
    else:
        o += [f'<path class="ground" fill="#9ed5bc" d="{poly([(103 * math.cos(a), 55 * math.sin(a) + 72) for a in lin(0, 2 * pi, 61)[:-1]])}"/>'] + [path(poly(ring(t)), C['side']) for t in (.15, .11, .08, .055)] + [path(poly(ring(.035)), C['rim']), wall(pi, 0)]; feet = ()
    o += [inside(poly(top), 'on-' + name, path(poly(top), C['rim']) + path(poly(ring(0, .945)), C['ring']) + path(poly(ring(0, .9)), C['top']))]
    return ''.join(o) + burnt(say), (-104, -58, 208, 181), feet

# ---- what is in a filling besides its colour; filling.js puts the same things into the body, half sunk ----
BEAN = ('M-10 .4C-10.2 -4.6 -5.8 -6.8 -.4 -6.6C5.4 -6.4 10 -4 10 .4C10 4.6 5.8 6.4 .2 6.3C-5.6 6.2 -9.9 4.6 -10 .4Z', 'M-1.6 -3.9C-.4 -4.2 1.4 -4.2 2.8 -3.8')          # an adzuki bean and the scar on it
LUMP = ('M-9.4 .6L-6.8 -4.6C-6 -6 -4.6 -6.4 -3.2 -6L4 -5.6C5.6 -5.4 7 -4.4 7.8 -2.8L9.4 1C9.8 2.6 9 3.8 7.6 4.2L1 5.6C-.6 6 -2.6 6 -4 5.4L-8 3.6C-9.4 3 -10 1.8 -9.4 .6Z', '')          # a piece of taro that was not mashed
def put(what, a, b, low, ps):
    one = lambda x, y, d, fill, more='': f'<g transform="translate({x} {f1(y)}) rotate({d[0]}) scale({d[1]})">{path(what[0], fill)}{more}</g>'
    return ''.join(one(x, y + 2, d, low) + one(x, y, d, a, what[1] and f'<path d="{what[1]}" stroke="{b}" stroke-width="1.7" stroke-linecap="round" fill="none"/>') for x, y, *d in ps)
specks = lambda c, ps: ''.join(f'<ellipse cx="{x}" cy="{y}" rx="1.7" ry="1.1" fill="{c}"/>' for x, y in ps)

knife = lambda name, say, fill, shade, more='': cake(name, say, *soften(line(rad(153), rad(26), lambda t: .7 * math.sin(t * 9)), rad(153), rad(26), .8), fill, shade, (7, 7.5), more=more)
def pulled(name, say, fill, shade, more=''):
    aL, aR = rad(151), rad(23); return cake(name, say, *soften(line(aL, aR, lambda t: (5.5 * math.sin(t * 5.6 + .6) + 1.6 * math.sin(t * 17)) * min(1, 6 * t, 6 * (1 - t))), aL, aR, 1.2), fill, shade, (7, 7.5), (.02, .3, .8), more)
def bitten(name, say, fill, shade, more=''): return cake(name, say, *soften(*mouth(14, 122, 75, [.24, .26, .26, .24], 10), 4), fill, shade, (7, 9), more=more)
def bean(): return knife('video', '影片', '#87343f', '#6b2631', put(BEAN, '#9c4854', '#b87480', '#6b2631', [(-46, 62, 12, 1), (30, 56, -14, 1), (54, 80, 24, .95), (-18, 84, -8, .95)]))
def custard(): return pulled('photo', '照片', '#ffd45c', '#f0b334', path(curve([(-64, 73), (-59, 60), (-46, 52), (-26, 48.5), (-6, 47), (6, 49), (-2, 53), (-22, 56), (-38, 61), (-50, 70), (-58, 78)]), '#ffebae'))
def taro(): return bitten('pdf', 'PDF', '#bca1e6', '#9d7fd0', put(LUMP, '#cfbdf0', '#a98bdb', '#a78ad8', [(-22, 66, 10, 1), (42, 62, -24, .85), (12, 88, 196, .95)]) + specks('#8f6fc0', [(6, 56), (-38, 82), (24, 72), (-8, 82), (56, 82), (36, 92), (-30, 98), (-2, 68)]))
def whole(name, say): return cake('shut-' + name, say)

def shell():          # the lower half of the same cake, baked and still empty: it waits for a filling
    up = -.5 * H; e = lambda r, dy=0, wave=0: poly([(R * r * rr(a) * math.cos(a), R * r * rr(a) * math.sin(a) * K + dy * (max(0, math.sin(a)) ** .5 if wave else 1) + wave * max(0, math.sin(a)) * math.sin(a * 13 + 1)) for a in lin(0, 2 * pi, 121)[:-1]])
    # once a file is there: its filling (home.css shows the one that fits), in the shade of the back rim, with what lies in it
    dark = {'video': '#6b2631', 'photo': '#f0b334', 'pdf': '#9d7fd0'}; arc = [(.875 * R * rr(a) * math.cos(a), .875 * R * rr(a) * math.sin(a) * K) for a in lin(pi * .98, 2 * pi * 1.01, 60)]
    crescent = lambda c: path(poly(arc + [(x * .985, y + 9 + 1.6 * math.sin(x / 9)) for x, y in arc[::-1]]), c)
    more = {'video': put(BEAN, '#9c4854', '#b87480', '#6b2631', [(-60, -10, 20, 1), (56, -18, -20, .95), (28, 36, 10, 1)]), 'photo': path(curve([(-70, 8), (-66, -8), (-52, -20), (-32, -27), (-24, -25), (-30, -20), (-46, -13), (-56, -3), (-62, 10)]), '#ffebae'), 'pdf': put(LUMP, '#cfbdf0', '#a98bdb', '#a78ad8', [(-60, -8, 10, 1), (28, 36, -24, .9)]) + specks('#8f6fc0', [(-40, -24), (62, -8), (4, 40), (-30, 34), (46, -24), (-66, 14)])}
    things = ''.join(f'<g class="in-{k}">{crescent(dark[k])}{more[k]}</g>' for k in dark)
    ground = f'<path class="ground" d="{poly([(103 * math.cos(a), 103 * math.sin(a) * K + 37) for a in lin(0, 2 * pi, 61)[:-1]])}"/>'
    base = f'<g transform="translate(0 {f1(up)})">{wall(pi, 0, .5)}</g>' + path(e(1, 4.6, 1.1), C['gap'])
    lid = path(e(1, 1.6, .5), C['seam']) + path(e(.935), C['ring']) + path(e(.9), C['rim']) + inside(e(.875, .6), 'hollow', path(e(.9), C['foot']) + f'<g class="floor">{path(e(.875, 16), C["sponge"])}</g><path class="fill" d="{e(.93, 6)}"/>{things}')
    return f'{ground}<g class="lift">{base}{lid}</g>', (-104, -58, 208, 58 + 55 + H / 2 + 3)

def mark():          # the site's mark: a small wheel with the ㄉ burnt into it, seen almost from above
    e = lambda r, y=0: poly([(R * r * rr(a) * math.cos(a), R * r * rr(a) * math.sin(a) * .9 + y) for a in lin(0, 2 * pi, 61)[:-1]])
    hull = lambda y0, y1: poly([(R * rr(a) * math.cos(a), R * rr(a) * math.sin(a) * .9 + y0) for a in lin(pi, 2 * pi, 31)] + [(R * rr(a) * math.cos(a), R * rr(a) * math.sin(a) * .9 + y1) for a in lin(0, pi, 31)])
    return path(hull(0, 26), C['low']) + path(hull(0, 15), C['gap']) + path(hull(0, 11), C['seam']) + path(e(1), C['rim']) + path(e(.9), C['top']) + word('ㄉ', 142, 2, 52, .96), (-102, -92, 204, 212)
def icon():          # the same at 16 pixels: only the top, and a thinner ㄉ with room inside
    return f'<circle r="8" fill="#f7d08c"/><circle r="6.9" fill="#eda64b"/><path d="M-2.2 -5.4L-4 -2.1H4C4 .8 3.8 2.7 3.2 3.8C2.7 4.5 1.6 4.3 .6 4M0 -2.1C-.3 .8 -1.8 3 -4.4 4.2" fill="none" stroke="#4a1f08" stroke-width="1.7" stroke-linejoin="round"/>', (-8, -8, 16, 16)
if __name__ == '__main__':
    out = ''
    for d, vb, *_ in (bean(), custard(), taro(), whole('a', '影片'), whole('b', '照片'), whole('c', 'PDF'), shell(), mark(), icon()):
        out += f'<svg viewBox="{" ".join(f1(v) for v in vb)}" style="height:{max(vb[3], 60) * 3:.0f}px">{d}</svg>'
    print('<!doctype html><meta charset=utf-8><style>.fill{fill:transparent}svg{overflow:visible}</style><body style="margin:20px;background:#b5e4cf;display:flex;flex-wrap:wrap;gap:40px;align-items:flex-end">' + out)
