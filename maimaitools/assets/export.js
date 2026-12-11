/* maimai 剪輯: each song cut out of one arcade recording into its own MP4 — or several songs, from one recording or
   more, made one film — here off the page so the page stays free.
   Two ways, chosen per output:
   · copy (Mediabunny's Conversion): the picture's packets as they are, from the key frame at or before the start —
     seconds per song, nothing lost, HDR and rotation kept. Used for one song with no song card on it, and either no
     fade or an HDR picture to keep (a browser hands a page HDR frames it can pass on but not change: drawn, they become
     SDR). Its sound is copied too, or — to fade it or lay the song's clean audio under it — decoded and done again.
   · render: every frame decoded, drawn (the song card slid in at the top left, a film's running total at the top
     right, the fades as black), encoded again as H.264 at a fixed bit rate, the short side at most maxShort; title
     and closing cards drawn between; the sound decoded, the clean audio laid under it, faded, encoded as AAC 48 kHz
     stereo (Mediabunny's WebAssembly encoder where the browser has none: Firefox, Chrome on Linux).
   The clean audio (the song's game-size recording, aligned by align.js): under the play only — from where both have it
   to where either stops — at the loudness the phone heard the song, the recording's own sound turned down to `live`
   (the taps, the crowd) and back up around it; 0.4 s ramps, a soft limit at the top. The game's own sounds (sfx: the
   track start screen's jingle, the result's music, looped) the same way where the page put them — as loud against
   the song as the game plays them (their files are kept at the game's own level), the recording turned down under
   each to its own `live`. Only the recording's date goes into the files, never the phone's location.
   Each output is written where the page says: the file it chose (Chrome, Edge), else the browser's private files
   (OPFS, folder 'maimai-out'), else memory; it never leaves the computer.
   page → { jobs: [{ id, name, handle?, items, opts }] } · { cancel: true } · { clean: true, keep?: [entry…] } · { clean: [entry…] }
     items: [{ kind: 'clip', file, start, end, badge?, hud?, vs?, mix?, sfx?, finale?, fadeOut? } | { kind: 'card', dur, bmp, total? }]
     opts: { fade, maxShort, keepHdr, live, size?: { w, h }, fps?, audioFade? (a song copied, only its sound faded — a phone's),
       phone? (never in memory: a phone has little — no room is said instead) }
     badge: { bmp, x, y, t0 } · vs: { bmp, x, y, at } (two players' results) · mix: { ref (Blob), offset, drift, mid, a, b, recRms }
     sfx: { gain (without a mix: the game's level → the recording's), list: [{ key, ref (Blob), at (recording time of its
       start), end, loop? (s: past its end it goes on from end − loop), live, fo (its fade at end), vol? (over the game's
       own level: the count-in's click, made to be heard) }] }
     hud: { before, after, plus, x, y, px, py, at, from, to, atlas } (a film's total: panel bitmaps, the number drawn)
     finale: { at, in, bmp, total: { atlas, from, to, dur, x, y, h } } (a KOP's close over its last clip: from `at` the
       picture turns grey over `in` seconds, the card and the total panel go, the summary comes — its total counting
       up, centred at x — and stays to the clip's end; fadeOut: that clip's own fade at its end)
   (the old shape { file, jobs: [{ id, start, end, name, handle }], opts } is still taken: one clip a job)
   → page { type: 'progress', id, p } · { type: 'done', id, size, seconds, start, took, where, copied, hdr, file?, entry? }
          · { type: 'error', id, message, canceled } · { type: 'end' } · { type: 'cleaned' } */
importScripts('/video/lib/mediabunny.min.js');
(() => {
  'use strict';
  const MB = self.Mediabunny;
  const DIR = 'maimai-out';
  const IS_FIREFOX = /firefox/i.test(navigator.userAgent);
  // video bit rate by the output's short side: [≤ 30 fps, more]
  const BITRATE = { 720: [6e6, 9e6], 1080: [10e6, 16e6], 1440: [20e6, 30e6], 2160: [45e6, 68e6] };
  const RATE = 48000, SOUND = { numberOfChannels: 2, sampleRate: RATE, bitrate: 192e3 };
  const NO_DECODE = '這個瀏覽器解不開這支影片的畫面', NO_ENCODE = '這個瀏覽器不能編碼 H.264';
  const post = (m) => self.postMessage(m);
  let conv = null, chain = Promise.resolve(), received = 0, canceledTo = 0, serial = 0, outputNow = null;

  // a frame rate the encoder should be told (the nearest standard one when close; never above 60)
  function snapFps(f) {
    if (!(f > 0)) return 30;
    let best = 0;
    for (const n of [23.976, 24, 25, 29.97, 30, 50, 59.94, 60]) {
      if (Math.abs(f - n) < 0.05 && (!best || Math.abs(f - n) < Math.abs(f - best))) best = n;
    }
    return Math.min(60, best || Math.round(f * 100) / 100);
  }
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
  const easeOut = (x) => { x = clamp(x, 0, 1); return 1 - (1 - x) ** 3; };

  // ---------- AAC: the browser's own encoder, else Mediabunny's WebAssembly one (fetched once) ----------
  let aac = null;
  const canAac = async () => { try { return await MB.canEncodeAudio('aac', SOUND); } catch { return false; } };
  const aacReady = () => aac || (aac = (async () => {
    if (await canAac()) return true;
    try {
      importScripts('/convert/lib/mediabunny-aac-encoder-1.60.0.min.js');
      self.MediabunnyAacEncoder.registerAacEncoder();
    } catch { return false; }
    // (a conversion can open with a sample of no frames, which that encoder asks the size of and copies: nothing)
    const AS = MB.AudioSample.prototype, size = AS.allocationSize, copy = AS.copyTo;
    AS.allocationSize = function (o) { return this.numberOfFrames ? size.call(this, o) : 0; };
    AS.copyTo = function (dest, o) { if (this.numberOfFrames) return copy.call(this, dest, o); };
    return canAac();
  })());

  // How late an encoder's sound comes out — its priming, which the frames' times don't account for (1024 samples for
  // Mediabunny's WebAssembly AAC, ~1600 for WebKit's own here): a click encoded and read back, once a codec. Its input
  // is then stamped that much early, and the file says to skip it (an edit list, as a phone's own files have). Not
  // found, or odd: 0, as before.
  const lateness = new Map();
  function encoderLate(codec) {
    if (!lateness.has(codec)) lateness.set(codec, (async () => {
      try {
        const target = new MB.BufferTarget(), out = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target });
        const src = new MB.AudioSampleSource({ codec, bitrate: 192e3 });
        out.addAudioTrack(src);
        await out.start();
        const n = RATE / 2, at = Math.round(RATE * 0.2), x = new Float32Array(n);
        for (let i = 0; i < 480; i++) x[at + i] = 0.8 * Math.sin((2 * Math.PI * 1000 * i) / RATE);
        for (let i = 0; i < n; i += 1024) {
          const k = Math.min(1024, n - i), d = new Float32Array(k * 2);
          d.set(x.subarray(i, i + k)); d.set(x.subarray(i, i + k), k);
          const smp = new MB.AudioSample({ data: d, format: 'f32-planar', numberOfChannels: 2, sampleRate: RATE, timestamp: i / RATE });
          await src.add(smp);
          smp.close();
        }
        await out.finalize();
        const input = new MB.Input({ source: new MB.BufferSource(target.buffer), formats: MB.ALL_FORMATS });
        let heard = null;
        for await (const smp of new MB.AudioSampleSink(await input.getPrimaryAudioTrack()).samples()) {
          if (heard == null) {
            const m = smp.numberOfFrames, y = new Float32Array(m);
            smp.copyTo(y, { planeIndex: 0, format: 'f32-planar' });
            for (let i = 0; i < m; i++) if (Math.abs(y[i]) > 0.2) { heard = smp.timestamp + i / smp.sampleRate; break; }
          }
          smp.close();
        }
        const late = heard == null ? 0 : heard - at / RATE;
        return late > 0.002 && late < 0.1 ? late : 0;
      } catch { return 0; }
    })());
    return lateness.get(codec);
  }

  // ---------- recordings: each opened once ----------
  const opened = new Map();
  const keyOf = (f) => `${f.name}|${f.size}|${f.lastModified}`;
  async function open(file) {
    if (!(file instanceof Blob)) throw new Error('沒有收到影片檔');
    const k = keyOf(file);
    if (opened.has(k)) return opened.get(k);
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
    const v = await input.getPrimaryVideoTrack();
    if (!v) { input.dispose(); throw new Error('這個檔案裡沒有影片畫面'); }
    const fr = await v.computeFrameRateMetrics().catch(() => null);
    const s = {
      key: k, input, v, size: file.size, duration: await input.computeDuration(),
      w: await v.getDisplayWidth(), h: await v.getDisplayHeight(), canDecode: await v.canDecode().catch(() => false),
      fps: snapFps(fr && fr.bestGuessFrameRate), hdr: await v.hasHighDynamicRange().catch(() => false),
    };
    opened.set(k, s);
    return s;
  }
  function closeAll() { for (const s of opened.values()) { try { s.input.dispose(); } catch {} } opened.clear(); }
  // the sound: the primary track among those this browser can decode (fade) or MP4 can hold (copy), else the primary
  async function soundOf(s, decode) {
    const mp4 = new MB.Mp4OutputFormat().getSupportedAudioCodecs();
    const ok = decode ? (t) => t.canDecode().catch(() => false) : async (t) => mp4.includes(await t.getCodec());
    return (await s.input.getPrimaryAudioTrack({ filter: ok })) || (decode ? null : s.input.getPrimaryAudioTrack());
  }

  // ---------- resampling: a streaming windowed-sinc resampler for one channel (Hann, cut-off 0.45 × the lower rate) ----------
  function resampler(inRate, outRate) {
    if (inRate === outRate) return null;
    const gcd = (a, b) => (b ? gcd(b, a % b) : a), G = gcd(inRate, outRate), L = outRate / G, M = inRate / G;
    const ratio = inRate / outRate, fc = 0.45 * Math.min(1, 1 / ratio), hw = Math.ceil(12 * Math.max(1, ratio)), T = 2 * hw;
    const P = Math.min(L, 512), tab = new Float32Array(P * T);
    for (let ph = 0; ph < P; ph++) {
      const frac = ph / P;
      let s = 0;
      for (let t = 0; t < T; t++) {
        const d = t - hw + 1 - frac, x = 2 * fc * d;
        const v = (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * (Math.abs(d) < hw ? 0.5 + 0.5 * Math.cos((Math.PI * d) / hw) : 0);
        tab[ph * T + t] = v; s += v;
      }
      for (let t = 0; t < T; t++) tab[ph * T + t] /= s;
    }
    let buf = new Float32Array(1 << 15), len = hw - 1, base = -(hw - 1), oi = 0, ph = 0;
    // x (n samples) in → the output samples that are now complete
    return (x, n) => {
      if (len + n > buf.length) { const b2 = new Float32Array(Math.max(buf.length * 2, len + n + 1024)); b2.set(buf.subarray(0, len)); buf = b2; }
      buf.set(x.subarray(0, n), len); len += n;
      const out = [];
      while (oi + hw <= base + len - 1) {
        const row = (P === L ? ph : Math.floor((ph * P) / L)) * T, o = oi - hw + 1 - base;
        let s = 0;
        for (let t = 0; t < T; t++) s += buf[o + t] * tab[row + t];
        out.push(s);
        ph += M; oi += Math.floor(ph / L); ph %= L;
      }
      const drop = Math.max(0, Math.min(len, oi - hw + 1 - base));
      if (drop) { buf.copyWithin(0, drop, len); len -= drop; base += drop; }
      return Float32Array.from(out);
    };
  }
  // a whole sound (the clean audio, the game's sounds) as two channels at a rate, from its time 0: before it is an AAC
  // encoder's priming (1024 samples), which the file says to skip by stamping its first packet before 0 — kept,
  // everything laid over the recording came 21–23 ms late (align.js's decoding starts at 0, as here), and WebKit's
  // decoder, handed that packet first, dies (Playwright's on Linux; iPhone files are opened from 30 ms for the same)
  async function decodeAll(blob, rate) {
    const input = new MB.Input({ source: new MB.BlobSource(blob), formats: MB.ALL_FORMATS });
    try {
      const t = await input.getPrimaryAudioTrack({ filter: (x) => x.canDecode().catch(() => false) });
      if (!t) throw new Error('這個瀏覽器解不開原曲的聲音');
      const inRate = await t.getSampleRate(), parts = [[], []];
      let tmp = new Float32Array(0);
      for await (const s of new MB.AudioSampleSink(t).samples(0)) {
        const n = s.numberOfFrames, ch = s.numberOfChannels, skip = s.timestamp < 0 ? Math.min(n, Math.round(-s.timestamp * inRate)) : 0;
        if (!n || skip >= n) { s.close(); continue; }
        for (let c = 0; c < 2; c++) {
          const p = new Float32Array(n);
          s.copyTo(p, { planeIndex: Math.min(c, ch - 1), format: 'f32-planar' });
          if (ch > 2 && c === 1) { if (tmp.length < n) tmp = new Float32Array(n); for (let k = 2; k < ch; k++) { s.copyTo(tmp, { planeIndex: k, format: 'f32-planar' }); for (let i = 0; i < n; i++) p[i] = (p[i] + tmp[i]) / 2; } }
          parts[c].push(skip ? p.subarray(skip) : p);
        }
        s.close();
      }
      const join = (list) => { let n = 0; for (const p of list) n += p.length; const o = new Float32Array(n); let k = 0; for (const p of list) { o.set(p, k); k += p.length; } return o; };
      let L = join(parts[0]), R = join(parts[1]);
      if (inRate !== rate) {
        const ra = resampler(inRate, rate), rb = resampler(inRate, rate), pad = new Float32Array(64);
        const cat = (x, y) => { const o = new Float32Array(x.length + y.length); o.set(x); o.set(y, x.length); return o; };
        L = cat(ra(L, L.length), ra(pad, 64)); R = cat(rb(R, R.length), rb(pad, 64));
      }
      return { L, R, rate };
    } finally { try { input.dispose(); } catch {} }
  }

  // ---------- the clean audio under a recording ----------
  // prepare: the clean audio decoded at the rate the recording's sound will be mixed at, its loudness over the span
  async function prepareMix(mix, rate) {
    if (!mix || !mix.ref) return null;
    const ref = await decodeAll(mix.ref, rate);
    const refAt = (t) => t - (mix.offset + (mix.drift || 0) * (t - (mix.mid || 0)));   // recording time → clean time
    // its loudness where it plays (rms of both channels), against the recording's there (from the page's analysis)
    let s = 0, n = 0;
    const i0 = Math.max(0, Math.floor(refAt(mix.a) * rate)), i1 = Math.min(ref.L.length, Math.floor(refAt(mix.b) * rate));
    for (let i = i0; i < i1; i += 4) { s += ref.L[i] * ref.L[i] + ref.R[i] * ref.R[i]; n += 2; }
    const refRms = Math.sqrt(s / Math.max(1, n)) || 1e-3;
    const gain = clamp((mix.recRms || 0.1) / refRms, 0.05, 8);
    return { ...mix, ref, refAt, gain, rate, da: mix.a, live: clamp(mix.live == null ? 0.5 : mix.live, 0, 1) };
  }
  // the game's sounds decoded at the mixing rate: once (a film lays the same ones over every song); as loud as the clean
  // audio is made when that's the game's own copy of the song (the phone's level of the game's — another copy, a quiet
  // file of the user's, says nothing of it), else the page's estimate. A looped one is as long as the page says (len):
  // the decoder also hands over the encoder's padding after it, 12 ms that would be played at every turn
  const sfxDecoded = new Map();
  async function prepareSfx(fx, m, rate) {
    if (!fx || !fx.list || !fx.list.length) return null;
    const list = [];
    for (const x of fx.list) {
      const key = `${x.key}|${rate}`;
      if (!sfxDecoded.has(key)) sfxDecoded.set(key, decodeAll(x.ref, rate).catch(() => null));
      const d = await sfxDecoded.get(key);
      if (!d) continue;
      const dur = Math.min(d.L.length / rate, x.len > 0 ? x.len : Infinity), loop = x.loop > 0 && x.loop < dur ? x.loop : 0;
      list.push({ L: d.L, R: d.R, at: x.at, end: loop ? x.end : Math.min(x.end, x.at + dur), dur, loop, fo: Math.max(0.01, x.fo || 0.05), live: clamp(x.live == null ? 0.5 : x.live, 0, 1), vol: clamp(x.vol > 0 ? x.vol : 1, 0, 8) });
    }
    // (a sound ending just before the clean audio starts — the jingle: the recording stays down from the one to the
    // other, instead of the arcade swelling back for the second between them)
    if (m) for (const x of list) if (x.end > m.a - 3 && x.end < m.a + 0.5 && x.at < m.da) m.da = x.at;
    return list.length ? { list, rate, gain: m && m.game ? m.gain : clamp(fx.gain || 0.3, 0.02, 8) } : null;
  }
  // the clean audio and the game's sounds added into a stretch of the recording's sound (planar, rate), its first frame
  // at recording time t0 (each read at its own rate: the two needn't be the same)
  function mixInto(L, R, n, rate, t0, m, fx) {
    if (!m && !fx) return;
    const ramp = 0.4, rL = m && m.ref.L, rR = m && m.ref.R, len = m ? rL.length : 0, sx = fx ? fx.list : [];
    for (let i = 0; i < n; i++) {
      const t = t0 + i / rate;
      // (how far the recording goes down: to `live` under the clean audio and under each sound)
      let duck = m ? (1 - m.live) * smooth(Math.min((t - m.da + 0.2) / 0.6, (m.b + 0.2 - t) / 0.6)) : 0;
      for (const x of sx) { const w = (1 - x.live) * smooth(Math.min((t - x.at + 0.2) / 0.4, (x.end + 0.2 - t) / 0.4)); if (w > duck) duck = w; }
      let a = L[i] * (1 - duck), b = R[i] * (1 - duck);
      const inside = m ? smooth(Math.min((t - m.a) / ramp, (m.b - t) / ramp)) : 0;   // 0 outside the span, 1 inside it
      if (inside > 0) {
        const x = m.refAt(t) * m.rate, k = Math.floor(x), f = x - k;
        if (k >= 0 && k + 1 < len) { const g = m.gain * inside; a += (rL[k] * (1 - f) + rL[k + 1] * f) * g; b += (rR[k] * (1 - f) + rR[k + 1] * f) * g; }
      }
      for (const x of sx) {
        if (t < x.at || t >= x.end) continue;
        let u = t - x.at;
        if (u >= x.dur) { if (!x.loop) continue; u = x.dur - x.loop + ((u - x.dur) % x.loop); }
        const p = u * fx.rate, k = Math.floor(p), f = p - k;
        if (k + 1 >= x.L.length) continue;
        const g = fx.gain * x.vol * Math.min(1, (x.end - t) / x.fo);
        a += (x.L[k] * (1 - f) + x.L[k + 1] * f) * g; b += (x.R[k] * (1 - f) + x.R[k + 1] * f) * g;
      }
      // (a soft knee above 0.75, to 0.89 at most: the two together can be louder than either — and the AAC encoder
      // overshoots a peak by up to 0.75 dB, which over a ceiling of 1.0 went past full scale on a loud song)
      L[i] = Math.abs(a) <= 0.75 ? a : Math.sign(a) * (0.75 + 0.14 * Math.tanh((Math.abs(a) - 0.75) / 0.14));
      R[i] = Math.abs(b) <= 0.75 ? b : Math.sign(b) * (0.75 + 0.14 * Math.tanh((Math.abs(b) - 0.75) / 0.14));
    }
  }

  // ---------- copy: Conversion ----------
  // the picture: every frame drawn over black, its opacity rising over the first F seconds from a fully black first
  // frame and falling over the last F to a fully black last frame
  function fadeVideo(D, F) {
    let cv = null, g = null;
    return (sample) => {
      const t0 = sample.timestamp, t1 = t0 + sample.duration;
      const a = Math.min(1, Math.max(0, t0 / F), Math.max(0, (D - t1) / F));
      const w = sample.displayWidth, h = sample.displayHeight;
      if (!cv || cv.width !== w || cv.height !== h) { cv = new OffscreenCanvas(w, h); g = cv.getContext('2d', { alpha: IS_FIREFOX }); }
      // the frame, then black over it at 1 − a (WebKit ignores globalAlpha when it draws a video frame)
      if (a > 0) sample.draw(g, 0, 0, w, h);
      if (a < 1) { g.globalAlpha = 1 - a; g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.globalAlpha = 1; }
      return cv;
    };
  }
  // the sound: the clean audio and the game's sounds laid under it, a smoothstep gain over the first and the last F
  // seconds (samples arrive trimmed, timed 0…D). The samples are laid end to end unless 50 ms or more apart: some
  // cameras stamp their sound on the video's 1/30 s grid, and Firefox and WebKit pass those stamps on — steps back,
  // which the MP4 writer refuses (handed on in AAC's own frames, 1024, on one timeline from the first — a gap filled
  // with silence: see sound() in render; the last part frame, under 22 ms, is left out)
  function fadeAudio(D, F, start, m, late, fx) {
    let next = 0, first = null, sent = 0, have = 0, buf = null;
    return (s) => {
      const n = s.numberOfFrames, ch = s.numberOfChannels, sr = s.sampleRate;
      if (!n) return null;
      let t0 = s.timestamp;
      if (t0 + n / sr <= next - 0.05) return null;
      if (t0 < next || t0 - next < 0.05) t0 = next;
      const gap = first == null ? 0 : Math.round((t0 - next) * sr);
      next = t0 + n / sr;
      if (first == null) first = t0;
      const edge = F > 0 && (t0 < F || next > D - F);
      const C = Math.max(2, ch), out = new Float32Array(n * C);
      for (let c = 0; c < C; c++) s.copyTo(out.subarray(c * n, (c + 1) * n), { planeIndex: Math.min(c, ch - 1), format: 'f32-planar' });
      // (what's laid over it, and the fades: on the samples, and on the silence a gap before them is filled with)
      const shape = (p, len, at, fades) => {
        if (m || fx) mixInto(p.subarray(0, len), p.subarray(len, 2 * len), len, sr, start + at, m, fx);
        if (!fades) return;
        for (let c = 0; c < C; c++) {
          const q = p.subarray(c * len, (c + 1) * len);
          for (let i = 0; i < len; i++) { const t = at + i / sr, x = Math.min(1, Math.max(0, t / F), Math.max(0, (D - t) / F)); if (x < 1) q[i] *= smooth(x); }
        }
      };
      shape(out, n, t0, edge);
      let hole = null;
      if (gap > 0 && (m || fx)) { hole = new Float32Array(gap * C); shape(hole, gap, t0 - gap / sr, F > 0); }
      if (!buf || buf.length !== C * 1024) { buf = new Float32Array(C * 1024); have = 0; }
      const done = [];
      const put = (src, len) => {
        for (let i = 0; i < len;) {
          const k = Math.min(1024 - have, len - i);
          for (let c = 0; c < C; c++) { if (src) buf.set(src.subarray(c * len + i, c * len + i + k), c * 1024 + have); else buf.fill(0, c * 1024 + have, c * 1024 + have + k); }
          have += k; i += k;
          if (have === 1024) {
            done.push(new MB.AudioSample({ data: buf.slice(), format: 'f32-planar', numberOfChannels: C, sampleRate: sr, timestamp: first + sent / sr - late }));
            sent += 1024; have = 0;
          }
        }
      };
      if (gap > 0) put(hole, gap);
      put(out, n);
      return done.length ? done : null;
    };
  }

  // ---------- where an output goes ----------
  // A write that fails stops it (the stream itself never errs: Mediabunny would close an errored stream, which throws
  // where nobody catches it); while the file is being finished it can't be canceled, so it's checked after.
  function failed(sink, e) {
    sink.failed = e || true;
    if (conv) conv.cancel().catch(() => {});
    if (outputNow) outputNow.cancel().catch(() => {});
  }
  async function toHandle(handle) {
    const w = await handle.createWritable();
    const sink = {
      where: 'handle', failed: false, fastStart: false,
      target: new MB.StreamTarget(new WritableStream({
        async write(c) {
          if (sink.failed) return;
          try { await w.write({ type: 'write', position: c.position, data: c.data }); } catch (e) { failed(sink, e); }
        },
      }), { chunked: true }),
      done: async () => { await w.close(); return { size: (await handle.getFile()).size }; },
      drop: async () => { try { await w.abort(); } catch {} try { if (handle.remove) await handle.remove(); } catch {} },
    };
    return sink;
  }
  // the private files, through a sync handle (Chrome, Firefox, Safari 15.2 on; not in Safari's private windows, and
  // only ~400 MB in Chrome's Incognito and Firefox's private windows)
  async function toDisk(name, bytes) {
    const room = await navigator.storage.estimate().catch(() => null);
    if (room && room.quota - room.usage < bytes) throw new Error('no room');
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(DIR, { create: true });
    const fh = await dir.getFileHandle(name, { create: true });
    let h;
    try { h = await fh.createSyncAccessHandle(); } catch (e) { try { await dir.removeEntry(name); } catch {} throw e; }
    let isOpen = true;
    const shut = async () => { if (isOpen) { isOpen = false; await h.flush(); await h.close(); } };
    const sink = {
      where: 'disk', disk: true, failed: false, fastStart: false, entry: name,
      // (a write that doesn't fit — Chrome returns a wrong count, Firefox a short one: it's made in memory instead)
      target: new MB.StreamTarget(new WritableStream({
        async write(c) {
          if (sink.failed) return;
          let n = -1;
          try { n = await h.write(c.data, { at: c.position }); } catch {}
          if (n !== undefined && n !== c.data.byteLength) failed(sink);
        },
        close: shut,
      }), { chunked: true }),
      done: async () => { await shut(); const f = await fh.getFile(); return { size: f.size, file: f }; },
      drop: async () => { try { await shut(); } catch {} try { await dir.removeEntry(name); } catch {} },
    };
    try { await h.truncate(0); } catch (e) { await sink.drop(); throw e; }
    return sink;
  }
  // (written as it's made, the index at the end like the others: the whole film isn't held twice while it's finished)
  function inMemory() {
    const target = new MB.BufferTarget();
    return {
      where: 'memory', target, fastStart: false,
      done: async () => ({ size: target.buffer.byteLength, file: new Blob([target.buffer]) }),
      drop: async () => {},
    };
  }

  // the output's size and video bit rate when drawn: the short side at most maxShort, both sides even
  function sizeOf(w, h, fps, maxShort) {
    const short = Math.min(w, h), outShort = maxShort > 0 ? Math.min(short, maxShort) : short, k = outShort / short;
    const W = Math.max(2, Math.round((w * k) / 2) * 2), H = Math.max(2, Math.round((h * k) / 2) * 2);
    const tier = [2160, 1440, 1080, 720].find((x) => Math.min(W, H) >= x) || 720;
    return { W, H, short, outShort, bitrate: BITRATE[tier][fps > 31 ? 1 : 0] };
  }
  class Canceled extends Error { constructor() { super('已取消'); this.canceled = true; } }

  // ---------- copy ----------
  async function convert(s, job, clip, start, end, copy, sink, halted) {
    const o = job.opts, fade = o.fade, D = end - start, F = Math.min(fade, D / 2);
    const decodeSound = fade > 0 || !!clip.mix || !!clip.sfx;
    const sound = await soundOf(s, decodeSound) || (decodeSound ? await soundOf(s, false) : null);
    let video = {}, audio = {};
    if (!copy) {
      const { W, H, bitrate } = sizeOf(s.w, s.h, s.fps, o.maxShort);
      video = { codec: 'avc', ...(W !== s.w || H !== s.h ? { width: W, height: H, fit: 'fill' } : {}), frameRate: s.fps, keyFrameInterval: 2, quality: new MB.Quality({ bitrate }), process: fadeVideo(D, F) };
    }
    if (decodeSound && sound && (await sound.canDecode().catch(() => false))) {
      const m = await prepareMix(clip.mix, RATE), fx = await prepareSfx(clip.sfx, m, RATE);   // (Conversion hands process() the sound at RATE)
      const codec = (await aacReady()) ? 'aac' : undefined;
      audio = { codec, numberOfChannels: 2, sampleRate: RATE, quality: new MB.Quality({ bitrate: 192e3 }), process: fadeAudio(D, F, start, m, await encoderLate(codec || 'opus'), fx) };
      if (!codec) delete audio.codec;
    }
    const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: sink.fastStart }), target: sink.target });
    const c = await MB.Conversion.init({
      input: s.input, output, trim: { start, end }, showWarnings: false,
      tags: (t) => (t.date ? { date: t.date } : {}), // (drops the rest: a phone's location, its model…)
      video: (t) => (t === s.v ? video : { discard: true }),
      audio: (t) => (t === sound ? audio : { discard: true }),
    });
    if (!c.isValid || !c.utilizedTracks.some((t) => t.isVideoTrack())) {
      const r = c.discardedTracks.find((x) => x.track === s.v), why = r && r.reason;
      throw new Error(why === 'undecodable_source_codec' ? NO_DECODE : why === 'no_encodable_target_codec' ? NO_ENCODE
        : `這段影片沒辦法輸出（${c.discardedTracks.map((x) => `${x.track.type}: ${x.reason}`).join(', ') || '?'}）`);
    }
    conv = c;
    if (halted()) { await c.cancel().catch(() => {}); throw new Canceled(); }
    let shown = 0;
    c.onProgress = (p) => { const now = performance.now(); if (now - shown >= 100) { shown = now; post({ type: 'progress', id: job.id, p }); } };
    await c.execute();
    if (sink.failed) throw new Error('write failed');
  }

  // ---------- render ----------
  // what's drawn over a clip's frame at clip time tau (s): the song card, sliding in; a film's total; a KOP's close
  function drawOver(g, it, tau, W, H) {
    // the close: the frame greyed (its colour taken away, then darkened), what else is on it fading away
    const fin = it.finale, p = fin ? smooth((tau - fin.at) / fin.in) : 0, keep = 1 - p;
    if (p > 0) {
      g.globalCompositeOperation = 'saturation'; g.globalAlpha = p; g.fillStyle = '#808080'; g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'source-over'; g.globalAlpha = 0.5 * p; g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
      g.globalAlpha = 1;
    }
    const b = it.badge;
    if (b && b.bmp && keep > 0) {
      const k = easeOut((tau - (b.t0 || 0.3)) / 0.55) * keep;
      if (k > 0) { g.globalAlpha = k; g.drawImage(b.bmp, b.x - (1 - k) * b.bmp.width * 0.18, b.y); g.globalAlpha = 1; }
    }
    const h = it.hud;
    if (h && keep > 0) {
      g.globalAlpha = keep;
      const done = tau >= h.at + 1.3;
      const panel = done ? h.after : h.before;
      if (panel) g.drawImage(panel, h.x, h.y);
      // the total: counting up from the songs before to this one too, from when the result shows its number
      const k = easeOut((tau - h.at) / 1.2), value = tau < h.at ? h.from : h.from + (h.to - h.from) * k;
      if (h.atlas) drawNumber(g, h.atlas, value.toFixed(4), h.nx, h.ny, h.nh, 'right');
      // "+97.1567%" popping in under it
      if (h.plus && tau >= h.at && tau < h.at + 2.6) {
        const u = tau - h.at, a = u < 0.25 ? u / 0.25 : u > 2.1 ? 1 - (u - 2.1) / 0.5 : 1, sc = 0.7 + 0.3 * easeOut(u / 0.3);
        g.globalAlpha = clamp(a, 0, 1);
        const w = h.plus.width * sc, hh = h.plus.height * sc;
        g.drawImage(h.plus, h.px - w, h.py, w, hh);
        g.globalAlpha = 1;
      }
      g.globalAlpha = 1;
    }
    // two players' results, rising in as the result shows its number
    const w = it.vs;
    if (w && w.bmp && keep > 0 && tau >= w.at) {
      const k = easeOut((tau - w.at) / 0.45);
      g.globalAlpha = k * keep;
      g.drawImage(w.bmp, w.x, w.y + (1 - k) * w.bmp.height * 0.4);
      g.globalAlpha = 1;
    }
    if (p > 0) {
      // (rising a little into place as it comes)
      g.globalAlpha = p;
      g.drawImage(fin.bmp, 0, (1 - easeOut((tau - fin.at) / fin.in)) * H * 0.03, W, H);
      const tt = fin.total;
      if (tt && tt.atlas) {
        const k = easeOut((tau - fin.at - fin.in * 0.5) / tt.dur);
        drawNumber(g, tt.atlas, (tt.from + (tt.to - tt.from) * clamp(k, 0, 1)).toFixed(4), tt.x, tt.y, tt.h, 'center');
      }
      g.globalAlpha = 1;
    }
  }
  // a number from an atlas of glyphs ({ bmp, h, glyphs: { c: [x, w, advance] } }: each cell drawn centred on its
  // advance), nh high, at x: its left edge, its right edge (align 'right') or its middle ('center')
  function drawNumber(g, atlas, text, x, y, nh, align) {
    const k = nh / atlas.h, chars = [...(text + '%')], adv = (gl) => (gl[2] || gl[1]) * k;
    let w = 0;
    for (const c of chars) { const gl = atlas.glyphs[c]; if (gl) w += adv(gl); }
    let cx = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    for (const c of chars) {
      const gl = atlas.glyphs[c];
      if (!gl) continue;
      g.drawImage(atlas.bmp, gl[0], 0, gl[1], atlas.h, cx + (adv(gl) - gl[1] * k) / 2, y, gl[1] * k, nh);
      cx += adv(gl);
    }
  }
  async function render(job, sink, halted, onP) {
    const o = job.opts, items = job.items;
    const first = items.find((x) => x.kind === 'clip');
    const s0 = first ? await open(first.file) : null;
    const fps = o.fps || (s0 ? s0.fps : 30);
    const { W, H, bitrate } = o.size ? { W: o.size.w, H: o.size.h, bitrate: sizeOf(o.size.w, o.size.h, fps, 0).bitrate } : sizeOf(s0.w, s0.h, fps, o.maxShort);
    const total = items.reduce((n, it) => n + (it.kind === 'card' ? it.dur : it.end - it.start), 0);
    const cv = new OffscreenCanvas(W, H), g = cv.getContext('2d', { alpha: IS_FIREFOX });
    const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: sink.fastStart }), target: sink.target });
    outputNow = output;
    const vsrc = new MB.CanvasSource(cv, { codec: 'avc', bitrate, keyFrameInterval: 2 });
    output.addVideoTrack(vsrc, { frameRate: fps });
    const hasAac = await aacReady(), late = await encoderLate(hasAac ? 'aac' : 'opus');
    const asrc = new MB.AudioSampleSource({ codec: hasAac ? 'aac' : 'opus', bitrate: 192e3 });
    output.addAudioTrack(asrc);
    if (s0) { const tags = await s0.input.getMetadataTags().catch(() => null); if (tags && tags.date) output.setMetadataTags({ date: tags.date }); }
    await output.start();
    let T = 0, vT = 0;
    const F = o.fade;
    const progress = () => onP(clamp(vT / total, 0, 1));
    // the sound reaches the encoder in AAC's own frames (1024), on one timeline across the cards and clips (each gives
    // exactly its length): Mediabunny's WebAssembly AAC encoder stamps every frame one sample makes with that sample's
    // time, so a sample of two frames would make two frames at one time
    const pend = { L: new Float32Array(1024), R: new Float32Array(1024), n: 0, sent: 0 };
    async function flushSound() {
      if (!pend.n) return;
      const n = pend.n, out = new Float32Array(n * 2);
      out.set(pend.L.subarray(0, n)); out.set(pend.R.subarray(0, n), n);
      const smp = new MB.AudioSample({ data: out, format: 'f32-planar', numberOfChannels: 2, sampleRate: RATE, timestamp: pend.sent / RATE - late });
      await asrc.add(smp);
      smp.close();
      pend.sent += n; pend.n = 0;
    }
    async function sound(L, R) {
      for (let i = 0; i < L.length;) {
        const k = Math.min(1024 - pend.n, L.length - i);
        pend.L.set(L.subarray(i, i + k), pend.n); pend.R.set(R.subarray(i, i + k), pend.n);
        pend.n += k; i += k;
        if (pend.n === 1024) await flushSound();
      }
    }
    // silence, this long
    async function silence(dur) {
      const z = new Float32Array(1024);
      for (let left = Math.round(dur * RATE); left > 0; left -= 1024) await sound(z.subarray(0, Math.min(1024, left)), z.subarray(0, Math.min(1024, left)));
    }
    for (const it of items) {
      if (halted()) throw new Canceled();
      if (it.kind === 'card') {
        const dur = it.dur, n = Math.max(1, Math.round(dur * fps));
        const video = (async () => {
          for (let i = 0; i < n; i++) {
            if (halted()) throw new Canceled();
            const tau = i / fps, a = Math.min(1, F > 0 ? Math.min(tau / F, (dur - tau - 1 / fps) / F) : 1);
            g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
            if (it.bmp) g.drawImage(it.bmp, 0, 0, W, H);
            if (it.total && it.total.atlas) {
              const tt = it.total, k = easeOut((tau - tt.at) / tt.dur);
              drawNumber(g, tt.atlas, (tt.to * clamp(k, 0, 1)).toFixed(4), tt.x, tt.y, tt.h, tt.align || 'center');
            }
            if (a < 1) { g.globalAlpha = 1 - clamp(a, 0, 1); g.fillStyle = '#000'; g.fillRect(0, 0, W, H); g.globalAlpha = 1; }
            await vsrc.add(T + tau, 1 / fps);
            vT = T + tau; progress();
          }
        })();
        await Promise.all([video, silence(dur)]);
        T += dur;
        continue;
      }
      // a clip
      const s = await open(it.file);
      if (!s.canDecode) throw new Error(NO_DECODE);
      const start = Math.max(0.03, it.start), end = Math.min(s.duration, it.end), D = end - start, Fc = Math.min(F, D / 2);
      // (its fade out: the film's, or its own — a KOP's close fades out longer, even in a film without fades)
      const Fo = Math.min(it.fadeOut != null ? it.fadeOut : F, D / 2);
      // (the frame fills the output, its shape kept: bars if it differs)
      const k = Math.min(W / s.w, H / s.h), dw = s.w * k, dh = s.h * k, dx = (W - dw) / 2, dy = (H - dh) / 2;
      const video = (async () => {
        for await (const sample of new MB.VideoSampleSink(s.v).samples(start, end)) {
          if (halted()) { sample.close(); throw new Canceled(); }
          const t = sample.timestamp, d = sample.duration || 1 / fps;
          if (t + d <= start) { sample.close(); continue; }
          const tau = Math.max(0, t - start), a = Math.min(1, Fc > 0 ? Math.max(0, tau / Fc) : 1, Fo > 0 ? Math.max(0, (D - tau - d) / Fo) : 1);
          if (dw !== W || dh !== H) { g.fillStyle = '#000'; g.fillRect(0, 0, W, H); }
          sample.draw(g, dx, dy, dw, dh);
          sample.close();
          drawOver(g, it, tau, W, H);
          if (a < 1) { g.globalAlpha = 1 - a; g.fillStyle = '#000'; g.fillRect(0, 0, W, H); g.globalAlpha = 1; }
          await vsrc.add(T + tau, d);
          vT = T + tau; progress();
        }
      })();
      const audio = (async () => {
        const track = await soundOf(s, true);
        // (no sound of its own: silence — under what's laid over it, if anything is)
        if (!track && !it.mix && !it.sfx) return silence(D);
        const inRate = track ? await track.getSampleRate() : RATE, m = await prepareMix(it.mix, RATE), fx = await prepareSfx(it.sfx, m, RATE);
        const rsL = resampler(inRate, RATE), rsR = resampler(inRate, RATE);
        let placed = 0, next = start; // output frames written; the recording time the next input sample should be at
        const want = Math.round(D * RATE);
        const emit = async (L, R) => {
          // (never past the clip's own length: a film's next clip starts right there, its picture with it — the last
          // sample's overshoot, up to 20 ms a clip, used to add up)
          const n = Math.min(L.length, want - placed);
          if (n <= 0) return;
          if (n < L.length) { L = L.subarray(0, n); R = R.subarray(0, n); }
          const t0 = start + placed / RATE;
          mixInto(L, R, n, RATE, t0, m, fx);
          if (Fc > 0 || Fo > 0) for (let i = 0; i < n; i++) { const tau = (placed + i) / RATE, x = Math.min(1, Fc > 0 ? tau / Fc : 1, Fo > 0 ? (D - tau) / Fo : 1); if (x < 1) { const gg = smooth(x); L[i] *= gg; R[i] *= gg; } }
          await sound(L, R);
          placed += n;
        };
        const feed = async (l, r, n) => { if (rsL) await emit(rsL(l, n), rsR(r, n)); else await emit(l.slice(0, n), r.slice(0, n)); };
        for await (const smp of track ? new MB.AudioSampleSink(track).samples(start, end) : []) {
          if (halted()) { smp.close(); throw new Canceled(); }
          const n = smp.numberOfFrames, ch = smp.numberOfChannels;
          if (!n || smp.sampleRate !== inRate) { smp.close(); continue; }
          const l = new Float32Array(n), r = new Float32Array(n);
          smp.copyTo(l, { planeIndex: 0, format: 'f32-planar' });
          smp.copyTo(r, { planeIndex: Math.min(1, ch - 1), format: 'f32-planar' });
          let ts = smp.timestamp;
          smp.close();
          // (a gap: silence over it; an overlap or what's before the start: skipped)
          if (ts > next + 0.04) { const z = Math.round((ts - next) * inRate); await feed(new Float32Array(z), new Float32Array(z), z); next = ts; }
          let from = Math.max(0, Math.round((next - ts) * inRate));
          if (from >= n) continue;
          await feed(from ? l.subarray(from) : l, from ? r.subarray(from) : r, n - from);
          next = ts + n / inRate;
          if (placed >= want) break;
        }
        // the end: exactly the clip's length (the resampler's tail, or silence)
        while (placed < want) { if (halted()) throw new Canceled(); const z = Math.min(RATE, want - placed); await emit(new Float32Array(z), new Float32Array(z)); }
      })();
      await Promise.all([video, audio]);
      T += D;
    }
    if (halted()) throw new Canceled();
    await flushSound();
    await output.finalize();
    outputNow = null;
    if (sink.failed) throw new Error('write failed');
    return { seconds: total, W, H };
  }

  // ---------- one output ----------
  async function one(job, halted) {
    const t0 = performance.now(), o = job.opts;
    const clips = job.items.filter((x) => x.kind === 'clip');
    if (!clips.length) throw new Error('沒有要輸出的歌');
    const c0 = clips[0], s0 = await open(c0.file);
    // one song with nothing drawn on it goes through Conversion — its picture copied when there's no fade or an HDR
    // picture is kept; anything more (a song card, a film) is rendered
    const single = job.items.length === 1 && !c0.badge && !c0.hud && !c0.vs && !c0.finale;
    const copy = single && (!(o.fade > 0) || o.audioFade || (o.keepHdr && s0.hdr));
    let start = Math.max(0, +c0.start || 0);
    const end = Math.min(s0.duration, +c0.end);
    if (!(end - start >= 0.1)) throw new Error('這段太短了');
    if (!copy && !s0.canDecode) throw new Error(NO_DECODE);
    if (copy) {
      // a copy starts on a key frame: the one at or before the start
      const ps = new MB.EncodedPacketSink(s0.v);
      const k = (await ps.getKeyPacket(start, { verifyKeyPackets: true })) || (await ps.getFirstKeyPacket({ verifyKeyPackets: true }));
      if (k) start = Math.max(0, k.timestamp);
    }
    // (decoding, from 30 ms at the earliest: an iPhone's first AAC packets are stamped before 0, and WebKit's decoder,
    // given one of those first, never answers)
    if (o.fade > 0 || c0.mix || c0.sfx || !copy) start = Math.max(0.03, start);
    post({ type: 'progress', id: job.id, p: 0 });
    const items = job.items.map((it) => (it === c0 ? { ...it, start, end } : it));
    const total = items.reduce((n, it) => n + (it.kind === 'card' ? it.dur : it.end - it.start), 0);
    const runIt = async (sink) => {
      if (single) return convert(s0, job, c0, start, end, copy, sink, halted);
      let shown = 0;
      return render({ ...job, items }, sink, halted, (p) => { const now = performance.now(); if (now - shown >= 100) { shown = now; post({ type: 'progress', id: job.id, p }); } });
    };
    let sink = null;
    if (job.handle) sink = await toHandle(job.handle);
    else {
      const safe = String(job.name || 'song.mp4').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(-120);
      // (about how big it gets: the bit rate at most, or the file's own rate when copied)
      const bytes = 1.1 * total * (copy ? s0.size / s0.duration : (sizeOf(s0.w, s0.h, s0.fps, o.maxShort).bitrate + 192e3) / 8);
      try { sink = await toDisk(`${Date.now().toString(36)}-${++serial}-${safe}`, bytes); }
      catch (e) { if (o.phone) throw new Error(e && e.message === 'no room' ? '手機空間不夠' : '存不進手機（無痕分頁放不下影片）'); sink = inMemory(); }
    }
    try {
      try { await runIt(sink); }
      catch (e) {
        if (halted() || !sink.failed) throw e;
        if (!sink.disk) throw new Error(`存不進選的檔案（${(sink.failed && sink.failed.message) || '寫入失敗'}）`);
        if (o.phone) throw new Error('手機空間不夠');
        // no room in the private files (a private window has little): again, in memory
        await sink.drop();
        sink = inMemory();
        await runIt(sink);
      }
      const r = await sink.done();
      const out = { type: 'done', id: job.id, size: r.size, seconds: total, start, took: (performance.now() - t0) / 1000, where: sink.where, copied: copy, hdr: copy && s0.hdr };
      if (sink.entry) out.entry = sink.entry;
      if (r.file) out.file = new File([r.file], job.name || 'song.mp4', { type: 'video/mp4' });
      post(out);
    } catch (e) {
      await sink.drop();
      throw e;
    } finally {
      conv = null; outputNow = null;
    }
  }

  // ---------- the messages ----------
  async function run(d, n) {
    const halted = () => n <= canceledTo;
    // (the old shape: one recording, a clip a job)
    const jobs = d.file ? d.jobs.map((j) => ({ id: j.id, name: j.name, handle: j.handle, opts: d.opts || {}, items: [{ kind: 'clip', file: d.file, start: j.start, end: j.end }] })) : d.jobs;
    for (const job of jobs) {
      job.opts = { fade: 0.5, maxShort: 1080, keepHdr: false, live: 0.5, ...(job.opts || {}) };
      job.opts.fade = Math.max(0, +job.opts.fade || 0);
      job.opts.maxShort = Math.max(0, +job.opts.maxShort || 0);
      if (halted()) { post({ type: 'error', id: job.id, message: '已取消', canceled: true }); continue; }
      try {
        await one(job, halted);
      } catch (e) {
        const canceled = halted() || !!(e && e.canceled) || (MB.ConversionCanceledError && e instanceof MB.ConversionCanceledError);
        if (!canceled) console.error(e);
        post({ type: 'error', id: job.id, message: canceled ? '已取消' : String((e && e.message) || e), canceled });
      }
    }
    closeAll();
    post({ type: 'end' });
  }
  async function clean(names, keep) {
    try {
      const root = await navigator.storage.getDirectory();
      if (!names && keep && keep.length) {
        // (every one but a phone's songs kept for sharing)
        const dir = await root.getDirectoryHandle(DIR).catch(() => null);
        if (dir) for await (const name of dir.keys()) { if (!keep.includes(name)) { try { await dir.removeEntry(name); } catch {} } }
      } else if (names) {
        // (just these: the page's own songs, another tab's stay)
        const dir = await root.getDirectoryHandle(DIR).catch(() => null);
        if (dir) for (const name of names) { try { await dir.removeEntry(name); } catch {} }
      } else try { await root.removeEntry(DIR, { recursive: true }); }
      catch (e) {
        // (one file still open elsewhere: what can go, goes)
        if (e && e.name !== 'NotFoundError') {
          const dir = await root.getDirectoryHandle(DIR);
          for await (const name of dir.keys()) { try { await dir.removeEntry(name); } catch {} }
        }
      }
    } catch {}
    post({ type: 'cleaned' });
  }
  self.onmessage = (e) => {
    const d = e.data || {};
    if (d.cancel) {
      canceledTo = received;
      if (conv) conv.cancel().catch(() => {});
      if (outputNow) outputNow.cancel().catch(() => {});
      return;
    }
    if (d.clean) chain = chain.then(() => clean(Array.isArray(d.clean) ? d.clean : null, Array.isArray(d.keep) ? d.keep : null));
    else if (Array.isArray(d.jobs)) { const n = ++received; chain = chain.then(() => run(d, n)); }
    chain = chain.catch((err) => post({ type: 'error', id: null, message: String((err && err.message) || err), canceled: false }));
  };
})();
