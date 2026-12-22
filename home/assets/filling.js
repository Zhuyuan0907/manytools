// The filling: one soft body of colour behind every list, drawn around the rows that are there. A list with more rows gets a longer body.
// filling.draw() measures the page and draws; tools with .no lie outside. Lengths are in cake units (the cake is 208 wide), times s.
window.filling = (function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg', sin = Math.sin;
  // what lies in a filling, half sunk (the same drawings as BEAN and LUMP in src/cakes.py): its outline, and the line on a bean
  var PIECES = {
    video: ['M-10 .4C-10.2 -4.6 -5.8 -6.8 -.4 -6.6C5.4 -6.4 10 -4 10 .4C10 4.6 5.8 6.4 .2 6.3C-5.6 6.2 -9.9 4.6 -10 .4Z', 'M-1.6 -3.9C-.4 -4.2 1.4 -4.2 2.8 -3.8'],
    pdf: ['M-9.4 .6L-6.8 -4.6C-6 -6 -4.6 -6.4 -3.2 -6L4 -5.6C5.6 -5.4 7 -4.4 7.8 -2.8L9.4 1C9.8 2.6 9 3.8 7.6 4.2L1 5.6C-.6 6 -2.6 6 -4 5.4L-8 3.6C-9.4 3 -10 1.8 -9.4 .6Z']
  };
  // three fillings that don't behave alike. edge(l): how far the outline stands out after l units; end: its lower edge, [place across, how far down];
  // lip: how far the darker underside looks out; bead: where it lets one go
  var lumps = function (l) {          // lumps one after the other, each of its own size
    var at = 0, i = 0, w; l += 1000; for (;;) { w = 46 + 20 * sin(i * 2.7) + 12 * sin(i * 5.3 + 1); if (at + w > l) break; at += w; i++; }
    var u = (l - at) / w * 2 - 1; return (1 - u * u) * (3.2 + 2.2 * sin(i * 4.1)) - 1.5 + .5 * sin(l / 3.7);
  };
  var KIND = {
    video: { step: 7, edge: function (l) { return 1.7 * sin(l / 19) + 1.1 * sin(l / 8.3 + 1); }, end: [[0, 0], [.14, 10], [.3, 15], [.47, 8], [.62, 12], [.78, 22], [.9, 13], [1, 0]], lip: 6.5 },
    photo: { step: 4.5, edge: function (l) { return 1.6 * sin(l / 47 + 2); }, end: [[0, 0], [.12, 8], [.3, 20], [.5, 15], [.8, 9], [1, 0]], lip: 5, bead: .3 },
    pdf: { step: 5, edge: lumps, end: [[0, 0], [.16, 8], [.36, 5], [.55, 12], [.8, 8], [1, 0]], lip: 5.5 }
  };
  var PLAIN = [[0, 0], [.3, 7], [.7, 8], [1, 0]], FLAT = [[0, 0], [1, 0]], BROAD = [[0, 0], [.2, 8], [.45, 13], [.66, 24], [.85, 14], [1, 0]];          // BROAD: custard in one wide piece
  // one fat bead of custard: its neck is as thick as its end
  var BEAD = [[-62, 0], [-44, 1.5], [-33, 6], [-27, 13], [-24.5, 22], [-24, 30], [-20.5, 39], [-12, 46], [-1, 48], [10, 45.5], [18, 38.5], [21.5, 29], [22, 21], [25, 12], [31, 5.5], [42, 1.5], [60, 0]];

  // where they lie beside a name, line by line, by hand: [place across, place down, turn, size]; taro has places of its own
  var SPOTS = [[[.18, .2, -14, 1.05], [.4, .42, 28, .8]], [[.86, .7, 62, 1.1]], [], [[.55, .12, 8, .9], [.95, .62, -40, 1.15]], [[.3, .55, 100, .85]]];
  var SPOTS_PDF = [[[.7, .84, 200, 1.1]], [[.3, .12, 40, .85], [.62, .3, -70, 1.2]], [[.9, .1, 150, .9]]];
  var mix = function (a, b, t) { return a + (b - a) * t; };
  BEAD = [].concat.apply([], BEAD.map(function (b, i) {          // five steps between two points, on a smooth line
    var a = BEAD[i - 1] || b, c = BEAD[i + 1], d = BEAD[i + 2] || c; if (!c) return [b];
    return [0, .2, .4, .6, .8].map(function (t) { return [0, 1].map(function (k) { return b[k] + .5 * t * (c[k] - a[k] + t * (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k] + t * (3 * (b[k] - c[k]) + d[k] - a[k]))); }); });
  }));
  function curve(p) {          // a smooth closed line through all points
    var n = p.length, f = function (v) { return Math.round(v * 10) / 10; }, d = 'M' + f(p[0][0]) + ' ' + f(p[0][1]);
    var way = function (a, c) { var x = c[0] - a[0], y = c[1] - a[1], l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
    for (var i = 0; i < n; i++) {
      var a = p[(i + n - 1) % n], b = p[i], c = p[(i + 1) % n], e = p[(i + 2) % n], h = Math.hypot(c[0] - b[0], c[1] - b[1]) * .36, u = way(a, c), v = way(b, e);
      d += 'C' + [b[0] + u[0] * h, b[1] + u[1] * h, c[0] - v[0] * h, c[1] - v[1] * h, c[0], c[1]].map(f).join(' ');
    }
    return d + 'Z';
  }
  // a pen that goes round the body against the clock and remembers every two units
  function Pen(s) {
    var p = [], me = { p: p };
    me.to = function (c1, c2, e) { var a = p[p.length - 1], n = Math.max(6, Math.ceil(Math.hypot(e[0] - a[0], e[1] - a[1]) / (2 * s))), k = function (t, i) { return (1 - t) * (1 - t) * (1 - t) * a[i] + 3 * t * (1 - t) * (1 - t) * c1[i] + 3 * t * t * (1 - t) * c2[i] + t * t * t * e[i]; }; for (var i = 1; i <= n; i++) p.push([k(i / n, 0), k(i / n, 1)]); };
    me.line = function (e) { var a = p[p.length - 1]; me.to([mix(a[0], e[0], .33), mix(a[1], e[1], .33)], [mix(a[0], e[0], .67), mix(a[1], e[1], .67)], e); };
    me.corner = function (at, e) { var a = p[p.length - 1]; me.to([mix(a[0], at[0], .6), mix(a[1], at[1], .6)], [mix(e[0], at[0], .6), mix(e[1], at[1], .6)], e); };
    me.sag = function (x1, end, bead) {          // along a lower edge: it hangs as deep as end says, and may let one bead go
      var a = p[p.length - 1], w = x1 - a[0], y = a[1], at = bead ? a[0] + Math.max(70 * s, w * bead) : 0;
      var deep = function (x) { var t = (x - a[0]) / w, i = 1; while (i < end.length - 1 && end[i][0] < t) i++; var u = (t - end[i - 1][0]) / (end[i][0] - end[i - 1][0]); u = u * u * (3 - 2 * u); return mix(end[i - 1][1], end[i][1], u) * s; };
      for (var x = a[0] + 2 * s; x < x1; x += 2 * s) {
        if (at && x > at - 62 * s) { BEAD.forEach(function (b) { p.push([at + b[0] * s, y + deep(at + b[0] * s) + b[1] * s]); }); x = at + 62 * s; at = 0; }
        p.push([x, y + deep(x)]);
      }
      p.push([x1, y]);
    };
    return me;
  }
  function rough(p, s, step, edge, seed, calm) {          // the same line again in even steps, as uneven as the filling is (calm(point): how much of that is let through there); its first and last bit stay where they are
    var L = [0], i, out = [], j = 0, n = p.length; for (i = 1; i < n; i++) L.push(L[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
    var all = L[n - 1], m = Math.round(all / (step * s)), at = function (l) { while (j < n - 2 && L[j + 1] < l) j++; while (j && L[j] > l) j--; var t = (l - L[j]) / (L[j + 1] - L[j] || 1); return [mix(p[j][0], p[j + 1][0], t), mix(p[j][1], p[j + 1][1], t)]; };
    for (i = 0; i <= m; i++) {
      var l = all * i / m, c = at(l), a = at(Math.max(0, l - 2 * s)), b = at(Math.min(all, l + 2 * s)), x = b[0] - a[0], y = b[1] - a[1], h = Math.hypot(x, y) || 1, k = edge(l / s + seed * 37) * s * (calm ? calm(c) : 1) * Math.min(1, l / (24 * s), (all - l) / (24 * s));
      out.push([c[0] - y / h * k, c[1] + x / h * k]);
    }
    return out;
  }
  // the body: columns [{x0, x1, y1}] side by side under the cake, which it leaves at its feet (the lower corners of the hole)
  function body(cols, feet, s, m, seed, whole, room) {
    var pen = Pen(s), p = pen.p, L = cols[0].x0, E = cols[cols.length - 1].x1, r = 28 * s, run = E - feet[2], q = Math.min(56 * s, run * .8), yc = feet[3] + Math.min(run * .1, 9 * s);
    p.push([feet[0] + 3 * s, feet[1] - 4 * s], [feet[0], feet[1]]);
    pen.to([mix(feet[0], L, .7), feet[1] + 2 * s], [L, feet[1] + 12 * s], [L, feet[1] + 34 * s]);
    cols.forEach(function (c, i) {
      var next = cols[i + 1], d = next ? next.y1 - c.y1 : 0, g = Math.min((m.bead ? 34 : 22) * s, Math.abs(d) / 2), broad = !next && c.x1 - c.x0 >= 300 * s;
      if (!i) { pen.line([L, c.y1 - r]); pen.corner([L, c.y1], [L + r, c.y1]); }
      pen.sag((next ? c.x1 : c.rows[c.rows.length - 1].e) - (next ? (Math.abs(d) > 2 ? g : 0) : r), !whole ? FLAT : !m.bead ? m.end : i ? PLAIN : broad ? BROAD : m.end, whole && room && !i && m.bead && (broad ? .66 : m.bead));
      if (Math.abs(d) > 2) { var up = d < 0 ? -1 : 1; pen.corner([c.x1, c.y1], [c.x1, c.y1 + up * g]); pen.line([c.x1, next.y1 - up * g]); pen.corner([c.x1, next.y1], [c.x1 + g, next.y1]); }
      if (!next) {          // up the right side, from the end of one line's words to the next
        var R = c.rows, z = R[R.length - 1].e; pen.corner([z, c.y1], [z, c.y1 - r]);
        for (var k = R.length - 2; k >= 0; k--) { var a = p[p.length - 1], b = [R[k].e, Math.max(yc + q, (R[k].y0 + R[k].y1) / 2)]; pen.to([a[0], mix(a[1], b[1], .5)], [b[0], mix(a[1], b[1], .5)], b); }
        E = R[0].e; pen.line([E, Math.min(p[p.length - 1][1], yc + q)]);
      }
    });
    if (run > 110 * s) { pen.to([E, yc + q * .4], [E - q * .4, yc + 1.5 * s], [E - q, yc]); pen.to([mix(E - q, feet[2], .5), yc - 2 * s], [feet[2] + 26 * s, mix(feet[3], yc, .62)], [feet[2], feet[3]]); }
    else pen.to([E, yc + q * .3], [mix(E, feet[2], .55), feet[3]], [feet[2], feet[3]]);
    p.push([feet[2] - 3 * s, feet[3] - 4 * s]);
    // lively along the lower edge and at the shoulder, calm down the sides but for a swell here and there
    var foot = cols[0].y1, calm = function (c) { var t = Math.max(0, Math.min(1, (c[1] - foot + 110 * s) / (70 * s))), hill = Math.max(0, 1 - Math.abs(c[1] - yc - 30 * s) / (50 * s)); return Math.max(.3, t, hill) + .55 * Math.max(0, sin(c[1] / (61 * s) + seed)) * (1 - t); };
    return curve(rough(p, s, m.step, m.edge, seed, m.bead ? null : calm));
  }
  function piece(x0, y0, x1, y1, r, s, m, seed, k, wild) {          // a piece of it, lying by itself (wild: it fell there; else a patch of dough)
    var q = wild ? [.8, 1.25, 1.05, 1.5].map(function (v) { return Math.min(v * r, (y1 - y0) / 2.2); }) : [r, r, r, r], pen = Pen(s); pen.p.push([x0, y0 + q[0]]); pen.line([x0, y1 - q[1]]); pen.corner([x0, y1], [x0 + q[1], y1]); if (wild) pen.sag(x1 - q[2], PLAIN); else pen.line([x1 - q[2], y1]); pen.corner([x1, y1], [x1, y1 - q[2]]); pen.line([x1, y0 + q[3]]); pen.corner([x1, y0], [x1 - q[3], y0]); pen.line([x0 + q[0], y0]); pen.corner([x0, y0], [x0, y0 + q[0]]);
    var out = rough(pen.p, s, m.step, function (l) { return m.edge(l) * k; }, seed); out.pop(); return curve(out);
  }
  function blob(f, s, m) {          // cake open, but nothing below it can take the file: the filling just looks out
    var y = Math.max(f[1], f[3]), w = f[2] - f[0]; return curve([[f[0] + 4 * s, f[1] - 4 * s], [f[0] - 1 * s, f[1] + 3 * s], [f[0] - 3 * s, f[1] + 11 * s], [f[0] + 8 * s, y + 18 * s], [f[0] + w * .3, y + 21 * s], [f[0] + w * .52, y + 17 * s], [f[0] + w * .74, y + 22 * s], [f[2] - 9 * s, y + 18 * s], [f[2] + 3 * s, f[3] + 10 * s], [f[2] + 1 * s, f[3] + 3 * s], [f[2] - 4 * s, f[3] - 4 * s]]);
  }
  function node(tag, at, into) { var n = document.createElementNS(NS, tag); for (var k in at) n.setAttribute(k, at[k]); into.appendChild(n); return n; }
  function bit(g, d, x, y, turn, s) { [2.2, 0].forEach(function (dy) { var b = node('g', { transform: 'translate(' + x.toFixed(1) + ' ' + (y + dy * s).toFixed(1) + ') rotate(' + turn + ') scale(' + s.toFixed(3) + ')', 'class': dy ? 'bit low' : 'bit' }, g); node('path', { d: d[0] }, b); if (!dy && d[1]) node('path', { d: d[1] }, b); }); }

  function one(kind, edge) {       // measure first, then draw: nothing is read back after the first path is in
    var id = kind.dataset.kind, m = KIND[kind.dataset.filling || id] || KIND.video, box = kind.getBoundingClientRect(), cake = [].filter.call(kind.querySelectorAll('.cake'), function (c) { return c.getBoundingClientRect().width; })[0];
    var old = kind.querySelector('.filling'); if (old) old.remove();
    if (!box.width || !cake) return;
    var cr = cake.getBoundingClientRect(), s = cr.width / 208, open = cake.classList.contains('cut'), X = cr.left - box.left + 104 * s, Y = cr.top - box.top + 58 * s;
    var feet = (cake.dataset.feet || '').split(' ').map(function (v, i) { return (i % 2 ? Y : X) + v * s; });
    // the columns as they stand on the page: tools with the same left edge, from the top down
    var cols = [];
    [].filter.call(kind.querySelectorAll('li'), function (l) { return l.offsetHeight; }).forEach(function (l) {
      var q = l.getBoundingClientRect(), t = l.firstElementChild, x = q.left - box.left, c = cols.filter(function (c) { return Math.abs(c.l - x) < 9; })[0];
      if (!c) cols.push(c = { l: x, r: 0, rows: [] });
      var n = document.createRange(), b = t.querySelector('b'); n.selectNodeContents(b);
      var r = 0; [].forEach.call(t.querySelectorAll('b, .fact'), function (w) { var g = document.createRange(); g.selectNodeContents(w); r = Math.max(r, g.getBoundingClientRect().right - box.left); });          // where its words end
      c.r = Math.max(c.r, r); c.rows.push({ r: r, y0: q.top - box.top, y1: q.bottom - box.top, no: t.classList.contains('no'), tool: t, at: t.getBoundingClientRect(), end: n.getBoundingClientRect().right - box.left, foot: b.getBoundingClientRect().bottom - box.top });
    });
    if (!cols.length) return;
    cols.sort(function (a, b) { return a.l - b.l; }); cols.forEach(function (c) { c.rows.sort(function (a, b) { return a.y0 - b.y0; }); });
    var pad = parseFloat(getComputedStyle(kind).paddingLeft);
    cols.forEach(function (c, i) { var next = cols[i + 1]; c.x0 = i ? cols[i - 1].x1 : 0; c.x1 = next ? Math.max(next.l - Math.min(pad * .92, Math.max(9 * s, (next.l - c.r) / 2)), Math.min(c.r + 4 * s, next.l - 3 * s)) : box.width; });
    // the right side follows the words, line by line (o.e), like something that ran out and not like a card
    cols.forEach(function (c, i) { c.rows.forEach(function (o) { o.e = i < cols.length - 1 ? c.x1 : Math.max(c.x1 - 46 * s, Math.min(c.x1, o.r + 30 * s)); }); });
    var svg = node('svg', { 'class': 'filling', 'aria-hidden': 'true', width: box.width, height: box.height }, kind); kind.prepend(svg);
    // the rows that hang together from the cake down are the body, the others are pieces of their own
    var main = [], gap = false, faces = [], seed = 1 + id.length, small = 0;
    var last = 0; cols.forEach(function (c) { last = Math.max(last, c.rows[c.rows.length - 1].y1); });
    var room = box.top + last + 66 * s < edge;          // no bead that the page's lower edge would cut
    var add = function (make) { faces.push(make(seed)); };
    cols.forEach(function (c, i) {
      var n = 0; if (open) while (n < c.rows.length && !c.rows[n].no) n++;
      if (n && main.length === i) main.push({ rows: c.rows.slice(0, n), x0: c.x0, x1: c.x1, y1: c.rows[n - 1].y1 - (n < c.rows.length ? 6 * s : 0) }); else n = 0;
      if (n < c.rows.length) gap = true;
      for (var k = n; k < c.rows.length; k++) if (!c.rows[k].no) {
        var a = k; while (c.rows[k + 1] && !c.rows[k + 1].no) k++;
        (function (y0, y1, sd) { add(function (e) { return piece(c.x0 + 3 * s, y0, c.x1 - 3 * s, y1, 24 * s, s, m, e + sd, m.bead ? 1.8 : .9, true); }); })(c.rows[a].y0 + 2 * s, c.rows[k].y1 - (c.rows[k + 1] ? 9 : 3) * s, a + i);
      }
    });
    for (var i = main.length - 1; i > 0; i--) if (Math.abs(main[i].y1 - main[i - 1].y1) < 7 * s) { main[i - 1].x1 = main[i].x1; main[i - 1].rows = main[i].rows; main[i - 1].y1 = Math[gap ? 'min' : 'max'](main[i - 1].y1, main[i].y1); main.splice(i, 1); }
    if (main.length) add(function (e) { return body(main, feet, s, m, e, !gap, room); });
    else if (open) add(function () { return blob(feet, s, m); });
    var lip = node('g', { 'class': 'lip', transform: 'translate(0 ' + m.lip * s + ')' }, svg), top = node('g', { 'class': 'top' }, svg);
    faces.forEach(function (d) { node('path', { d: d }, lip); node('path', { d: d }, top); });
    // what else is in it: beans or lumps, half sunk, only where there are no words (to the right of the short names)
    var lying = PIECES[kind.dataset.filling || id]; if (main.length && lying) cols.forEach(function (c, i) { c.rows.forEach(function (o, k) {
      if (o.no || small > 5 || !main[Math.min(i, main.length - 1)]) return;
      var x0 = o.end + 24 * s, x1 = o.e - 20 * s, y0 = o.y0 + 14 * s, y1 = o.foot - 4 * s;
      if (x1 - x0 < 24 * s) return;
      (id === 'pdf' ? SPOTS_PDF[(k + i) % 3] : (x1 - x0 > 60 * s ? SPOTS : SPOTS.map(function (l) { return l.slice(0, 1); }))[(k + i * 2) % 5]).forEach(function (a) { small++; bit(top, lying, mix(x0, x1, a[0]), mix(y0, y1, a[1]), a[2], s * a[3]); });
      if (id === 'pdf') [[.1, .68], [.45, .05], [.62, .72], [1, .27]].forEach(function (a) { node('ellipse', { cx: mix(x0, x1 + 6 * s, a[0]), cy: mix(y0, y1, a[1] + k * .04), rx: 1.7 * s, ry: 1.1 * s, 'class': 'speck' }, top); });
    }); });
    // the same outline, smaller and in dough, waits behind every name for the pointer
    cols.forEach(function (c, i) { c.rows.forEach(function (o, k) {
      var t = o.tool, q = o.at, old = t.querySelector('.spot'); if (old) old.remove();
      var g = node('svg', { 'class': 'spot', 'aria-hidden': 'true', style: 'left:' + (box.left - q.left) + 'px;top:' + (box.top - q.top) + 'px', width: 1, height: 1 }, t);
      node('path', { d: piece(c.x0 + 8 * s, o.y0 + (k ? 1.5 : 7) * s, i < cols.length - 1 ? c.x1 - 8 * s : Math.max(o.r + 9 * s, Math.min(o.e - 8 * s, k ? (o.e + Math.min(o.e, c.rows[k - 1].e)) / 2 - 8 * s : o.r + 26 * s)), o.y1 - 1.5 * s, 24 * s, s, m, i * 5 + k + 3, .6) }, g);
    }); });
  }
  return { draw: function () {
    var edge = document.querySelector('.page').getBoundingClientRect().bottom, kinds = [].filter.call(document.querySelectorAll('.kind'), function (k) { return k.offsetHeight; });
    // no bead behind the cake below either: where the last line has one tool (a narrow window), it would hang right there
    var below = kinds.map(function (k, i) { var n = kinds[i + 1]; if (!n) return edge; var a = k.getBoundingClientRect(), b = n.getBoundingClientRect(), odd = [].filter.call(k.querySelectorAll('li'), function (l) { return l.offsetHeight; }).length % 2; return odd && b.top > a.top + 9 && b.left < a.left + a.width * .3 && b.right > a.left + a.width * .3 ? b.top : edge; });
    kinds.forEach(function (k, i) { one(k, below[i]); }); document.documentElement.classList.add('poured');
  } };
})();
window.filling.draw();
