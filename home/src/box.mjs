// The drawings of the toolbox look (assets/box.css): every tool a thing out of a real toolbox, doing its job.
// One hand for all of them: seen flat from the front, working end down, the thing it works on on the floor (y 224).
// viewBox -8 4 116 222. Two tones for each material, no outlines, no gradients. sil() gives the same shape as one flat place.
// build.py runs this file: it prints { id: [the drawing, its place] }.
export const C = { R: '#dd3826', Rd: '#bd2c1d', S: '#b3bfcc', Sd: '#7f8fa1', Sl: '#dfe6ed', K: '#1d2a44', Kl: '#41527a', Y: '#ffc928', Yd: '#e09a00', W: '#ffffff', Wd: '#c9d3de', B: '#6cc3f2', Bd: '#2b87c8', F: '#ffcfa6', L: '#fff0b0' };
const { R, Rd, S, Sd, Sl, K, Kl, Y, Yd, W, Wd, B, Bd, F, L } = C;
const P = (d, f, x = '') => `<path d="${d}" fill="${f}" ${x}/>`;
const Q = (x, y, w, h, f, r = 0, a = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${f}"${r ? ` rx="${r}"` : ''} ${a}/>`;
const O = (x, y, r, f, a = '') => `<circle cx="${x}" cy="${y}" r="${r}" fill="${f}" ${a}/>`;
const T = (d, s, w, a = '') => `<path d="${d}" fill="none" stroke="${s}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${a}/>`;
const G = (c, ...s) => `<g class="${c}">${s.join('')}</g>`;
const at = (t, ...s) => `<g transform="${t}">${s.join('')}</g>`;
let n = 0, flat = false; const clip = (d, ...s) => { if (flat) return `<path d="${d}" fill="#000"/>`; const i = 'c' + ++n; return `<clipPath id="${i}"><path d="${d}"/></clipPath><g clip-path="url(#${i})">${s.join('')}</g>`; };

// ---- things
const scene = (x, y, w, h) => { const s = w / 60; return Q(x, y, w, h, B) + clip(`M${x} ${y}h${w}v${h}h${-w}z`, O(x + w * .74, y + h * .3, 6 * s, Y), P(`M${x - 4} ${y + h + 1}L${x + w * .36} ${y + h * .42}L${x + w * .62} ${y + h * .82}L${x + w * .76} ${y + h * .62}L${x + w + 8} ${y + h + 1}z`, Bd)); };
const photo = (x, y, w, h, b = 5) => Q(x, y, w, h, W, 2) + Q(x, y + h - 3, w, 3, Wd, 1) + scene(x + b, y + b, w - 2 * b, h - 2 * b - 2);
const holes = (x, y, w, k, f = W) => Array.from({ length: k }, (_, i) => Q(+(x + (w / k) * (i + .5) - 3).toFixed(1), y, 6, 5, f, 1)).join('');
const film = (x, y, w, h, k = 6, fr = 1) => Q(x, y, w, h, K, 2) + holes(x, y + 4, w, k) + holes(x, y + h - 9, w, k) + Array.from({ length: fr }, (_, i) => Q(+(x + 4 + i * ((w - 4) / fr)).toFixed(1), y + 13, +((w - 4) / fr - 4).toFixed(1), h - 26, Kl, 1)).join('');
const face = (x, y, r, bg = Y) => clip(`M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`, Q(x - r, y - r, 2 * r, 2 * r, bg), at(`translate(${x} ${y}) scale(${r / 30})`, P('M-30 34C-30 17-16 12 0 12S30 17 30 34z', R), Q(-6, 4, 12, 13, F, 5), O(0, -4, 14, F), P('M-16-2C-17-14-10-22 1-22S17-14 16-2C13-3 11-6 10-10C4-6-6-5-11-8C-12-5-13-3-16-2z', K)));

// ---- tools
const clamp = (thing) => [
  thing,
  P('M66 74H27A19 19 0 0 0 8 93V202A20 20 0 0 0 28 222H72V205H31A7 7 0 0 1 24 198V98A7 7 0 0 1 31 91H66z', R),
  P('M24 198V98A7 7 0 0 1 31 91H66V86H30A11 11 0 0 0 19 97V199A11 11 0 0 0 30 210H72V205H31A7 7 0 0 1 24 198z', Rd),
  Q(46, 68, 26, 29, R, 4), Q(66, 68, 6, 29, Rd, 2),
  G('mv', Q(54, 20, 10, 48, S), Q(54, 97, 10, 42, S), ...[28, 36, 44, 52, 60, 104, 112, 120, 128].map((y) => P(`M54 ${y}l10-4v3l-10 4z`, Sd)), Q(30, 14, 58, 9, Sd, 4.5), O(33, 18.5, 7.5, K), O(85, 18.5, 7.5, K), Q(51, 10, 16, 17, K, 4), Q(42, 138, 34, 11, K, 3)),
  Q(42, 199, 34, 8, K, 3),
];
// what a clamp does to a soft thing: pinched where the jaws are, out at the sides
const squeezed = 'M30 145C40 145 40 149 59 149S78 145 90 145C98 160 98 187 90 203C78 203 78 199 59 199S40 203 30 203C24 187 24 160 30 145z';
const sqFilm = () => [P(squeezed, K), ...[33, 82].flatMap((x) => [Q(x - .5, 151, 7, 6, W, 1.5), Q(x + (x < 50 ? -2.5 : 2.5), 163, 7, 6, W, 1.5), Q(x + (x < 50 ? -2.5 : 2.5), 176, 7, 6, W, 1.5), Q(x - .5, 189, 7, 6, W, 1.5)]), P('M43 154C50 156 68 156 76 154C80 166 80 182 76 194C68 192 50 192 43 194C39 182 39 166 43 154z', Kl), P('M53 164l15 10l-15 10z', W)].join('');
const sqPhoto = () => [P(squeezed, W), P('M30 203C24 187 24 160 30 145L33 148C29 162 29 186 34 200C46 199 40 196 59 196S72 199 86 200L90 203C78 203 78 199 59 199S40 203 30 203z', Wd), clip('M36 152C46 154 72 154 84 152C89 164 89 184 84 196C72 193 46 193 36 196C31 184 31 164 36 152z', Q(28, 148, 64, 52, B), O(74, 164, 6, Y), P('M28 200L52 168L66 186L74 178L94 200z', Bd))].join('');
const sqSheet = () => [P(squeezed, W), P('M30 203C24 187 24 160 30 145L33 148C29 162 29 186 34 200C46 199 40 196 59 196S72 199 86 200L90 203C78 203 78 199 59 199S40 203 30 203z', Wd), T('M40 161C50 162 70 162 80 161', Sd, 4), T('M38 174H82', Sd, 4), T('M40 187C46 186 56 186 64 186', Sd, 4)].join('');

const machine = (thing, word) => [
  G('mv', thing),
  G('mv2', Q(18, 150, 58, 74, W, 2), Q(18, 221, 58, 3, Wd, 1), `<text x="47" y="205" text-anchor="middle" class="on">${word}</text>`),
  Q(88, 118, 11, 9, Sd), G('crank', Q(94, 88, 9, 40, S, 4), Q(90, 76, 17, 20, Rd, 5)),
  P('M12 82H82A8 8 0 0 1 90 90V158A8 8 0 0 1 82 166H12A8 8 0 0 1 4 158V90A8 8 0 0 1 12 82z', R), P('M82 82A8 8 0 0 1 90 90V158A8 8 0 0 1 82 166H76A8 8 0 0 0 80 158V90A8 8 0 0 0 76 82z', Rd),
  Q(12, 82, 70, 9, K, 2), Q(14, 155, 66, 9, K, 2), Q(20, 103, 54, 17, Sl, 4), Q(20, 126, 54, 17, S, 4),
];

const half = (steel) => P('M-9-4A9 9 0 0 1 9-4L10 56L4 94L-9 8z', steel);
const loop = (c, m) => at(`translate(50 0) scale(${m} 1)`, T('M0 101C-3 90 15 86 20 72', c, 13), T('M26 19C15 19 10 30 10 43S16 73 26 73S43 60 43 44S37 19 26 19z', c, 11));
const scissors = () => [
  at('rotate(-4 20 205)', film(2, 180, 44, 44, 4)), at('rotate(4 80 205)', film(54, 180, 44, 44, 4)),
  G('mv a', at('translate(50 110) rotate(15) scale(-1 1)', half(Sd)), loop(Rd, 1)),
  G('mv b', at('translate(50 110) rotate(-15)', half(S)), loop(R, -1)),
  O(50, 110, 5.5, K),
];

const eight = (r, f) => Array.from({ length: 8 }, (_, i) => `<rect x="-9" y="${-r}" width="18" height="9" rx="4" fill="${f}" transform="rotate(${22.5 + i * 45})"/>`).join('');
const ringNote = (x, y) => O(x, y, 6.5, '#ff86ab') + O(x, y, 2.8, K);
const cabinet = () => [
  P('M20 14H80A10 10 0 0 1 90 24V188H10V24A10 10 0 0 1 20 14z', S), P('M80 14A10 10 0 0 1 90 24V188H80z', '#8492a5'), Q(20, 22, 60, 17, R, 4), Q(28, 28, 44, 5, W, 2.5),
  at('translate(50 100)', O(0, 0, 48, Sd), eight(51, W), O(0, 0, 41, S), O(0, 0, 38, K)),
  G('mv spin', at('translate(50 100)', ringNote(-14, -20), ringNote(20, -8), ringNote(-19, 13), P('M7 6l3 7.500 8 .6-6 5.200 2 7.800-7-4.300-7 4.300 2-7.800-6-5.200 8-.6z', B))),
  Q(2, 160, 96, 28, Kl, 4), Q(2, 182, 96, 6, K, 2),
  G('mv2', ...[1, 36, 71].map((x) => Q(x, 194, 29, 30, K, 2) + holes(x, 197, 29, 3) + holes(x, 216, 29, 3) + Q(x + 4, 204, 21, 10, Kl, 1))),
];

const magnet = () => [
  Q(-2, 199, 104, 25, W, 12), Q(6, 221, 88, 3, Wd, 1.5), '<text x="50" y="217.500" text-anchor="middle" class="to">https://</text>',
  G('mv', film(17, 144, 66, 50, 6), P('M43 159v20l17-10z', W)),
  P('M6 58A44 44 0 0 1 94 58V117H67V60A17 17 0 0 0 33 60V117H6z', R), P('M94 58V117H86V58A36 36 0 0 0 50 22V14A44 44 0 0 1 94 58z', Rd),
  Q(6, 116, 27, 28, S), Q(67, 116, 27, 28, S), Q(86, 116, 8, 28, Sd),
];

const knife = () => [
  Q(6, 142, 88, 82, W, 2), Q(6, 221, 88, 3, Wd, 1), Q(11, 147, 78, 71, B), P('M11 218L36 190L54 206L70 188L89 206V218z', Bd), O(46, 183, 33, K),
  G('mv2', face(46, 183, 29.5)),
  G('mv', P('M62 112H80V178L62 160z', Sl), P('M62 126L80 144V148L62 130zM62 142L80 160V164L62 146z', Sd), P('M54 18A8 8 0 0 1 62 10H80A8 8 0 0 1 88 18V112L82 120H60L54 112z', R), P('M82 10.300A8 8 0 0 1 88 18V112L82 120H80V10z', Rd), Q(63, 30, 14, 68, K, 4), Q(60, 60, 20, 24, Y, 4), P('M60 67h20v3h-20zM60 74h20v3h-20z', Yd)),
];

// written on the photo's edge
const pencil = () => [
  Q(6, 126, 88, 98, W, 2), Q(6, 221, 88, 3, Wd, 1), scene(12, 132, 76, 60), '<text x="33" y="214" text-anchor="middle" class="ink">竺原</text>',
  G('mv', P('M56 172L62 205Q64 209 66 205L78 172L67 164z', F), P('M60.500 197L62 205Q64 209 66 205L69 197z', K), Q(54, 28, 26, 146, Y), Q(72, 28, 8, 146, Yd), P('M54 174Q58 166 62 174Q67 166 72 174Q76 166 80 174z', F), Q(53, 24, 28, 14, S), Q(53, 28, 28, 3, Sd), P('M54 24V18A8 8 0 0 1 62 10H72A8 8 0 0 1 80 18V24z', R)),
];

const meter = () => [
  photo(8, 150, 84, 74, 6),
  G('mv', Q(36, 44, 28, 12, S), O(50, 32, 24, W), P('M62 11.300A24 24 0 0 1 50 56V56A30 30 0 0 0 62 11.300z', Wd), Q(24, 50, 52, 9, K, 3),
    P('M22 57H78A10 10 0 0 1 88 67V172A14 14 0 0 1 74 186H26A14 14 0 0 1 12 172V67A10 10 0 0 1 22 57z', R), P('M78 57A10 10 0 0 1 88 67V172A14 14 0 0 1 74 186H66A14 14 0 0 0 80 172V67A10 10 0 0 0 72 57z', Rd),
    Q(20, 67, 56, 76, K, 5), '<text x="48" y="88" text-anchor="middle" class="num">f/1.8</text><text x="48" y="111" text-anchor="middle" class="num">1/250</text><text x="48" y="134" text-anchor="middle" class="num">400</text>',
    O(48, 164, 11, W), O(48, 164, 6, S)),
];

const arm = (c, tip) => P('M50 8C41 8 39 16 38 30L33 82C32 100 43 118 47 142H51C50 118 42 100 43 84L49 32z', c) + P('M35.600 104C39.500 118 45 130 47 142H51.500C50.800 128 48.500 115 45.500 104z', tip);
const tweezers = () => [
  Q(4, 212, 92, 12, W, 1), Q(4, 221, 92, 3, Wd), Q(8, 199, 88, 12, W, 1), Q(8, 208, 88, 3, Wd),
  G('mv', photo(10, 122, 80, 64, 5), at('translate(100 0) scale(-1 1)', arm(Rd, Sd)), arm(R, S), Q(41, 8, 18, 16, K, 6)),
];

const letter = () => [
  G('mv', O(50, 96, 41, K), face(50, 96, 37, B)),
  Q(2, 128, 96, 96, W, 3), P('M2 131A3 3 0 0 1 5 128H95A3 3 0 0 1 98 131L54 166Q50 169 46 166z', Wd), Q(2, 221, 96, 3, Wd, 1), '<text x="50" y="212" text-anchor="middle" class="at">@</text>',
];

const page = (x, y, w, h) => Q(x, y, w, h, W, 2) + Q(x, y + h - 3, w, 3, Wd, 1);
const teeth = (() => { let d = 'M36 72H68'; const N = 15; d += 'L58 212H44'; for (let i = N; i > 0; i--) { const y = 72 + (138 * i) / N, x = 36 + (8 * i) / N; d += `L${(x - 5).toFixed(1)} ${(y).toFixed(1)}L${(x - .5).toFixed(1)} ${(y - 138 / N).toFixed(1)}`; } return d + 'z'; })();
const saw = () => [
  at('rotate(-5 24 224)', page(2, 128, 40, 96), T('M10 144H30M10 158H32M10 172H26M10 186H32M10 200H30', Sd, 4)), at('rotate(5 76 224)', page(58, 128, 40, 96), T('M68 144H90M68 158H84M68 172H90M68 186H88M68 200H82', Sd, 4)),
  G('mv', P(teeth, S), P('M60 72H68L58 212H54z', Sd), P('M30 12H62C76 12 80 24 78 40L74 78A6 6 0 0 1 68 84H36A6 6 0 0 1 30 78C38 66 38 50 26 34C20 24 22 12 30 12zM46 30C40 30 40 36 43 42C48 52 48 58 46 66H58C62 56 64 46 64 38C64 32 60 30 56 30z', R, 'fill-rule="evenodd"'), P('M62 12C76 12 80 24 78 40L74 78A6 6 0 0 1 68 84H60L66 66C71 50 72 24 62 12z', Rd)),
];

const stamp = () => [
  page(8, 134, 84, 90), T('M20 150H80M20 163H64', Wd, 5), G('mark', at('rotate(-9 52 195)', `<rect x="25" y="180" width="54" height="28" rx="4" fill="none" stroke="${R}" stroke-width="5"/>`, T('M36 194H68', R, 5))),
  G('mv', P('M50 8A21 21 0 0 1 64 45C58 52 58 62 62 72C66 80 78 82 82 92H18C22 82 34 80 38 72C42 62 42 52 36 45A21 21 0 0 1 50 8z', R), P('M57 9.300A21 21 0 0 1 64 45C58 52 58 62 62 72C66 80 78 82 82 92H64C62 82 54 80 52 70C50 58 53 50 57 42A24 24 0 0 0 57 9.300z', Rd), Q(14, 90, 72, 16, K, 3), Q(18, 106, 64, 8, Sd)),
];

const all = () => ({
  video: clamp(sqFilm()), convert: machine(film(17, 14, 60, 80, 5) + P('M40 38v24l20-12z', W), 'MP4'), cut: scissors(), maimai: cabinet(), download: magnet(),
  image: clamp(sqPhoto()), format: machine(photo(13, 14, 68, 80, 6), 'JPG'), crop: knife(), rename: pencil(), exif: meter(), pick: tweezers(), avatar: letter(),
  pdf: clamp(sqSheet()), split: saw(), watermark: stamp(),
});
const join = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.flat().join('')]));
export const ART = join(all());
flat = true; const FLAT = join(all());
// the place a tool lies in: every part of it filled with one colour, a little wider all round
export const sil = (k, grow = 7) => FLAT[k].replace(/<text.*?<\/text>/g, '').replace(/<(path|rect|circle)([^>]*?)\/>/g, (_, t, a) => { const sw = a.match(/stroke-width="([\d.]+)"/), line = /fill="none"/.test(a); return `<${t}${a.replace(/ ?(fill|stroke|stroke-width|stroke-linecap|stroke-linejoin|class)="[^"]*"/g, '')}${line ? ` fill="none" stroke-width="${+sw[1] + grow}"` : ''}/>`; }).replace(/ class="[^"]*"/g, '');

if (process.argv[1] === new URL(import.meta.url).pathname) console.log(JSON.stringify(Object.fromEntries(Object.keys(ART).map((k) => [k, [ART[k], sil(k)]]))));
