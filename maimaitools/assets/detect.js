/* maimai 剪輯's song finder: the features analyze.js measured (the picture about once a second, the sound 25 times a
   second) → where each song is in the recording, the events around it, and a proposed clip for each. Pure JS: works
   in a page, a worker and Node, needs nothing else. All times are seconds of the recording.
     MaiDetect.detect(f, opts?) → { heat, songs: [{ start, end, ev: { T0, P0, P1, R0, R1 }, k, sure, flags, play }], snaps, duo }
       (play: { cut, end } — where the play itself is; duo: { by: 'ring' | 'mirror', … } when two screens play side by
       side — two players — else null)
     MaiDetect.ruleFrom(song, 'start'|'end', value) → { ref, d }       (a dragged edge as an offset from an event)
     MaiDetect.place(song, { s, e }, { min, max }) → { start, end }   (that offset applied to another song)
     MaiDetect.DEFAULTS                                                 (every constant below; opts overrides them)
   How (the simple v1 of the design critique, sections 5–6):
   1. Evidence per second of the recording: how much the picture changed (log), how white it is (negated), how many
      sound onsets, what share of their energy is high (taps), how loud; each robust-z-scored and smoothed over 5 s.
      A missing picture or sound just drops its columns.
   2. A two-class model fitted to this recording alone (play vs everything else: a 2-component diagonal Gaussian
      mixture, EM from the top/bottom 40 % of the summed score) → a per-second log-likelihood ratio for play, and the
      heat strip.
   3. Play/gap segmentation by an explicit-duration Viterbi with the real song-length distribution (1,711 maimai songs
      from RemyWiki, +2 s, smoothed ±4 s): normal 55–190 s, long songs 238–280 s (flag 'long'), track-skipped 10–55 s
      (flag 'short'); gaps ≥ 15 s; a segment touching the file's start or end may be shorter (cut off).
   4a. The ring (when analyze.js looked for it): the play screen's white judgement ring with its 8 dots, found in each
      sample drawn 640 px across (MaiScreen.ringScore) — the plain sign of play, whatever the camera does (a phone on a
      stand, a stream's camera walked around). Where it's seen are the plays (stretches 9 s apart joined, ≥ 20 s), and
      the labels the screen's cells are learnt from; without cells (a moving camera) the edges follow the game's usual
      timing. The attract mode's demo plays (short, bright inside) don't count; with plays found this way, a segment
      the ring never saw isn't a song. Without the ring in the plays but seen somewhere (a ring that isn't white, its
      attract demo's white): the screen's cells there, dark for a whole play, bright in the menus, stand in for the
      segmentation, and a play has to be tapped. Without any ring (an old saved analysis, a browser that couldn't draw
      it), the screen stage below.
   4. The screen (screenStage; tuned on a real iPhone recording, side view, HEVC HDR 60 fps, checked by eye): the
      layout cells whose brightness differs most between the segmentation's play and other seconds are where the
      screen is (on a real game the play screen is dark, every menu, the title and the result bright). Over them each
      picture sample is play-like or not; stretches of play-like samples ≥ 4 s, joined over ≤ 8 s gaps (or inside one
      segment), ≥ 10 s long, are the plays. Per play: the cut into it; T0 the biggest change of the screen in
      [cut − 8, cut − 3.5] (the game's title ~3 s, a wipe ~2.5 s); its end; R0 the result appearing (~2.5 s after a
      flash and the clear, or at once); R1 the first sample from R0 + 4 that leaves the result's look (the median of
      its last 5 samples like it) by more than 2.5 × the result's own spread and 0.6 × a big change, stays away for 2
      samples and doesn't come back within 6 s (someone walking past). Clip: k⁻(T0) − 0.3 → halfway between k⁻(R1)
      and R1. When the screen isn't clear (no such cells, classes not apart) the events below are used instead.
   5. Events without the screen, by local search around each play segment [a, b] (where these deviate from the
      spec, it's because the spec's rule failed on rendered footage; see DEFAULTS):
      · the cut into play: the biggest sure whole-frame picture change in [a − 20, a + 25] after which the evidence
        for play doesn't fall. Menus are bright, play is dark: it's the clearest picture event.
      · P0 / P1, the song's sound starts / stops: the strongest sound change (mean log-mel 1.5 s before vs after) in
        [cut − 1, cut + 6] (the count-in or the music; without a cut, ±8 s of a) / within ±8 s of b.
      · the screen map: the layout cells that change most at the cuts into play and at R0 — where our screen is. A
        whole-frame measure barely sees a change between two bright menus on a screen that's a small part of the
        picture (the track start screen appearing, the result leaving); over these cells it shows clearly.
      · T0, the track start screen appears: the biggest change of the screen in [cut − 12, cut − 2.5] that stands out
        (the spec's "biggest change in [P0 − 15, P0 − 1]" finds the cut into play); checked against the screen's usual
        length in this recording (a T0 that makes it shorter than usual, or none, becomes cut − that length).
      · R0, the result appears: the first big picture change in [P1 − 2, P1 + 15] after which the picture settles.
      · R1, the result leaves: the first sure change of the screen after which its look stays away from the result's
        (the median layout of R0 + 1…4 s) for 2 samples, before the next song's title.
   6. The clip (without the screen): start = k⁻(T0) − 0.5 (k⁻(X): the last picture sample before the change X, still the old screen), else
      P0 − 10; end = min(k⁻(R1), R0 + 15), at least R0 + 8 unless R1 comes first; R0 + 12 without R1; without R0 the
      first strong sound change 8–40 s after P1 (− 0.5), else P1 + 25. Clips never overlap (1 s apart) or leave the file.
   Picture events are the time of the first sample showing the new screen; song.k holds their k⁻ times. */
const MaiDetect = (() => {
  'use strict';

  const DEFAULTS = {
    // per-second evidence. Each column's direction during play: +1 / −1 where the game fixes it (the song is loud, its
    // screen never stops moving, its music has a steady beat), 0 where the camera decides it (how bright, white or
    // colourful the picture is depends on the exposure and how much of the frame the screen fills: on the rendered
    // footage play is the whiter and more colourful, on a phone that blows the bright menus out it'd be the other
    // way) — those the model learns per recording. Only the known ones seed it. Missing columns are left out.
    evid: { loud: 1, chg: 1, beat: 1, sat: 0, luma: 0, white: 0, onsets: 0, hfShare: 0 },
    groups: { white: 'look', luma: 'look', sat: 'look', beat: 'rhythm', onsets: 'rhythm' }, // one vote per group ('nb')
    beatLags: [6, 25], // beat: the sound onsets' autocorrelation peak at lags of 6–25 frames (0.24–1 s, 60–250 BPM)…
    beatHalf: 50, //      …over ± this many frames (2 s)
    smooth: 5, // s, moving median of each z-scored column
    onsetHalf: 2, // frames: an onset is a flux maximum over ±2 frames…
    onsetMed: 37, // …above onsetK × the moving median over ±37 frames (±1.5 s)…
    onsetK: 1.5,
    onsetFloor: 0.25, // …plus this share of the recording's median flux
    // the two-class model
    initQ: 0.4, // top / bottom share labelled play / other to start EM
    iters: 30,
    tied: false, // one variance per feature for both classes (worse on the rendered footage)
    varFloor: 0.3, // the mixture's variances (z units) are at least this: a narrow class (one song unlike the others)
    //               can't make the rest look like 'other'
    model: 'nb', // see nbFit. ('blend': llr from the mixture averaged with the summed score's own (its class medians at ±2): steadier
    //                 when one song or one modality pulls the mixture away ('gmm' / 'sum' alone)
    kappa: 0.2, // llr = kappa · clip(log-likelihood ratio, ±clip)
    clip: 6,
    nbBins: 8, // 'nb': each column's histogram has 8 quantile bins…
    nbAlpha: 2, // …each with 2 extra counts on both sides (rare bins say little)…
    nbClip: 1.5, // …and gives at most ±1.5 nats (a column whose direction is learnt: ± nbLearnW of that)
    nbLearnW: 1,
    nbKappa: 0.2, // llr = nbKappa · the columns' summed ratio
    nbRounds: 2, // refits on the segmentation's labels
    nbEdge: [5, 12], // (those labels: play from 5 s inside each segment, other from 12 s outside them)
    heatSmooth: 9, // s
    heatGain: 5,
    // segmentation (seconds)
    normal: [55, 190], long: [238, 280], short: [10, 55], prior: { normal: 0.96, long: 0.01, short: 0.03 },
    gapMin: 15,
    truncMin: 5, // a cut-off segment at the file's start/end lasts at least this…
    truncCost: 4, // …and costs this many nats more than its length's survival probability
    // events (seconds)
    pWin: 8, // without the picture's help: P0 / P1 the strongest sound change within ± this of the segment's edges
    novWin: 1.5, // (sound change: mean log-mel over this before vs after)
    cutWin: [45, 30], // the cut into play: a sure picture change in [a − 45, a + 30] (but cutApart from the segments
    cutApart: 10, //     before / after) where the evidence for play rises (mean llr of the 30 s after − the 12 s
    cutRise: 0, //       before above this); the best rise + cutChgW · log(its size / the sure size) wins
    cutChgW: 0.25, //    ('chg' for cutScore: the biggest change wins)
    cutScore: 'rise',
    cutNear: 0.7, // (the earliest candidate scoring at least 0.7 of the best, up to 12 s before it)
    cutNearSpan: 12,
    p0Win: [1, 6], // P0: the strongest sound change in [cut − 1, cut + 6] (the count-in, the music); without a cut,
    p0Back: 20, //    the earliest in [a − 20, a + 8] at least p0Rel of the strongest there
    p0Rel: 0.85, // (the spec has no such rule; 0.7 started audio-only clips 8–10 s early, 1 cut into a title)
    sureCut: [0.8, 4], // a sure picture change: above the 80th percentile of the recording's changes and 4× the median
    //                    change of the 20 s before it (a whole-frame change: on-screen changes alone barely show
    //                    when the screen is a small part of the picture, so the cut into a menu often doesn't)
    sureScreen: 3, // a sure change of the screen (over the screen map's cells): 3× the median of the 20 s before
    t0Win: [12, 2.5], // T0: the biggest change of the screen (over the screen map) in [cut − 12, cut − 2.5] (without a
    t0WinNoCut: [15, 4.5], //   cut [P0 − 15, P0 − 4.5])…
    t0Min: 1.5, //   …standing out: a peak at least 1.5× the window's median (none → T0 from the usual length, below)
    t0Near: 1, //    (< 1: the earliest peak at least this share of the biggest)
    t0Back: 0.4, //  one sample earlier when the sample before changed at least 0.4 as much (caught mid-way)
    t0Learn: 2, // the track start screen's usual length (cut − T0) from this many measured songs or more (2: the
    t0Tol: 1, //    longer) replaces a T0 that makes it shorter by more than this (an animation on it), or a missing
    t0InfPad: 1.5, // one, with k⁻ this far before that inferred T0 (both events are up to a sample late)
    r0Q: 0.8, // R0: a picture change above this quantile of the recording's (or a sure change of the screen)…
    r0Back: 25, // …in [b − 25, b + 30] (not before cut + 27 s, nor within cutApart of the next song's cut)
    r0Fwd: 30,
    r0Fall: 0.3, // …where the evidence for play falls (mean llr of the 20 s before − the 10 s after above this);
    r0SizeW: 1, // the best fall + r0SizeW · log(size / that quantile) wins…
    r0SizeMin: 3, // …among changes at least 3× that quantile (none → no R0: the end then comes from the sound)
    r0Near: 0.8, // (the latest candidate scoring at least 0.8 of the best)
    boost: true, // look for songs the segmentation missed (see there): a cut and a result 15–290 s apart…
    boostPad: 5, //   (play + this)…
    boostContrast: 0.5, // …with the mean llr between them this much above the 30 s around them
    p1Win: [7, 1], // P1: the strongest sound change in [R0 − 7, R0 + 1] (no R0: within ± pWin of the segment's end)
    r1Look: [1, 4], // the result's look: the samples in [R0 + 1, R0 + 4]
    r1Win: [4, 90, 2], // R1 in [R0 + 4, min(R0 + 90, next song's T0 − 2)]
    r1Sure: 2, // R1 starts with a change of the screen this many times the median of the 20 s before…
    r1Last: 2, // samples a departure must last…
    r1Theta: 0.15, // …past near + this share of the way to the typical distance from the result's look
    // the screen stage (from real phone recordings: the play screen is dark, every menu, the title and the result
    // bright — or, on a camera set some other way, at least different): where the screen is, learnt from the
    // segmentation, then each song's events from the screen alone. Without a clear screen the stages below run instead.
    screen: true,
    scrCover: 10, // (only when the picture reaches within 10 s of the file's end)
    scrIn: 5, scrOut: 12, // the labels it learns from: play from 5 s inside each segment, other from 12 s outside them
    scrD: 1, // the screen's cells: play and other at least 1 pooled sd apart in brightness (relative to the picture)…
    scrShare: 0.25, // …at most this share of the cells (the most different)…
    scrMinCells: 4, // …and at least this many, else no screen stage
    scrSep: 2, // play-likeness: the two classes' medians this many sd (of the other class) apart, else no screen stage
    scrCore: 4, // a play-like stretch counts from 4 s (the player's dark gloves over the title for a moment don't)…
    scrBridge: 8, // …those up to 8 s apart are one play (a bright moment in a song)…
    scrMinRun: 10, // …at least 10 s long; one the segmentation didn't see needs 20 s (and is listed unsure)
    scrUnseen: 20,
    scrT0: [8, 3.5], // T0: the biggest change of the screen in [cut − 8, cut − 3.5] (the game's own sequence: title ~3 s,
    //                  a wipe ~2.5 s, play)
    scrT0Back: 0.5, // (one sample earlier when that one changed at least half as much: caught mid-way)
    scrR0: [1.5, 3.5], // R0: the biggest change of the screen in [play's end + 1.5, + 3.5] when it's at least scrR0Rel of
    scrR0Rel: 0.5, //    the change at the end (the game flashes, shows the clear, then the result, ~2.5 s after), else the end
    scrLook: [0.5, 2.5], // the result's look starts as the median of [R0 + 0.5, R0 + 2.5], then of the last scrLookN
    scrLookN: 5, //          samples still like it
    scrR1Min: 4, // R1 from R0 + 4 s (a result shows a few seconds at least; an overlay on it comes 2.5–4 s in)
    scrAway: 2, // R1: the first sample (from the look's end) away from that look, and the next one too…
    scrK: 2.5, //  …"away": past 2.5 × the result's own recent distance from its look…
    scrBig: 0.6, // …and past 0.6 × a big change of the screen (its changes' 90th percentile: an overlay on the result is less)
    scrReturn: 6, scrBack: 0.5, // (a departure that comes back within 6 s — within half the threshold — isn't R1)
    scrR1Max: 90, // (R1 within R0 + 90 and before the next song's title)
    scrPad: 0.3, // the clip starts this much before the last sample before T0 (a title may fade in: the biggest change
    //              is then the sample after it began)
    // by the play screen's ring (analyze.js's ring score): seen ≥ ringOn is play; plays need ringMin such samples in
    // the recording; a stretch of ring counts from its first sample (the arms hide it often), stretches up to ringBridge
    // s apart are one play, at least ringMinRun s long; the screen's cells are learnt from ring samples against those
    // with no ring for ringOut s around them. Without cells (a moving camera), the game's usual timing: the track start
    // screen ringT0 s before the play, the result ringR0 s after it, shown ringR1 s
    ringOn: 0.5, ringMin: 10, ringCore: 0, ringBridge: 9, ringMinRun: 20, ringOut: 6, ringT0: 5.5, ringR0: 2.6, ringR1: 9,
    ringLone: 4, // a ring sample with no other within 4 s isn't counted
    retryChg: 3, // a quick retry: the ring gone ≥ 2 samples, the picture changing ≥ 3 × as much as the play usually does
    ringBright: 85, ringDemo: 60, // a ring stretch shorter than 60 s whose inside is brighter than 85 (median luma) is an
    //              attract demo, not a play
    // by the screen's dark stretches (no white ring in the plays): the play / other classes 1 sd apart are enough; the
    // most tapped plays 0.03 above the recording's usual share of high onsets, a play under 40 % of the way isn't one
    dispSep: 1, tapApart: 0.03, tapKeep: 0.4,
    // two players (two cabinets side by side, one song on both): of the samples with a clear ring, at least duoShare
    // with a second one beside it, and at least duoMin of those (a neighbour's cabinet playing its own songs now and
    // then isn't)
    duoShare: 0.4, duoMin: 40,
    duoCorr: 0.6, // …or, the other's ring not seen, its screen's brightness following the ringed one's this closely
    dispIn: 0.6, dispCells: 4, dispMed: 7, dispApart: 15, dispMinRun: 40, // the screen's cells: inside 0.6 of the ring,
    //   ≥ 4 of them; their brightness' running median over ±7 s; two classes ≥ 15 apart (desc units); plays ≥ 40 s dark
    mapEvents: 2, // the screen map needs this many sure events…
    mapShare: 0.15, // …and keeps this share of the layout cells (those that change most at them)
    // the default clip (seconds)
    startPad: 0.5, // start = k⁻(T0) − 0.5…
    noT0: 10, // …else P0 − 10
    endCap: 15, // end = min(k⁻(R1), R0 + 15)…
    endMin: 8, // …at least R0 + 8 unless R1 comes earlier…
    noR1: 12, // …R0 + 12 without R1
    noR0: [12, 40], // without R0: the first strong sound change in [P1 + 12, P1 + 40] − 0.5 (the spec's P1 + 8 can
    //                 land inside the result: R0 ≈ P1 + 4, and the end stays ≥ R0 + 8)…
    noR0Pad: 0.5,
    noR0Else: 25, // …else P1 + 25
    strongQ: 0.9, // a strong sound change: above this quantile of the recording's
    apart: 1, // clips at least this far apart
    edge: 3, // a play segment within this of the file's start / end may be cut off
    cutEndR0: 15, // cut off at the end, too: no result found and the file ends within 15 s of P1…
    cutEndR1: 60, // …or a result that hasn't left when the file ends, less than 60 s after it appeared
    minClip: 5, // place() never returns a shorter clip
    // trust
    sureLLR: -0.1, // sure: mean llr over the play above this…
    surePos: 0.5, // …and at least this share of its seconds favour play, and (with a picture) its cut into play or R0
    //              was found; fewer than 2 songs → none sure
    // snapping
    snapQ: 0.9, // picture changes above this quantile (local maxima) and sound changes above it
    snapDedupe: 0.3,
    // ruleFrom / place
    r1Near: 1.5, // a dragged end within ±1.5 s of R1 follows R1, else R0 (else P1)
    conv: { T0: -8, R1: 12, R0: 4 }, // fall-backs: T0 ≈ P0 − 8, R1 ≈ R0 + 12, R0 ≈ P1 + 4
  };

  // the song-length prior: maimai song lengths (RemyWiki, 1,711 songs) + 2 s, triangular-smoothed ±4 s, counts × 10
  // for 55…190 s
  const LEN0 = 55;
  const LENS = [
    0, 0, 1, 1, 2, 2, 2, 1, 1, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 4, 3, 2, 1, 0, 1, 4, 8, 15, 24, 34, 40, 50, 65, 85, 106, 130,
    143, 144, 128, 108, 87, 71, 63, 68, 74, 82, 88, 93, 96, 96, 96, 100, 104, 105, 108, 114, 115, 118, 125, 132, 140, 154,
    162, 174, 188, 202, 211, 226, 237, 243, 249, 257, 264, 272, 287, 306, 320, 340, 358, 367, 372, 381, 380, 381, 385, 390,
    393, 397, 401, 404, 401, 394, 386, 370, 346, 321, 299, 278, 263, 251, 240, 221, 200, 177, 156, 136, 120, 109, 95, 81,
    69, 59, 48, 40, 32, 25, 18, 14, 11, 8, 8, 6, 4, 3, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  ];

  // ---------- small helpers ----------
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  function quantile(a, q) {
    if (!a.length) return 0;
    const s = Float64Array.from(a).sort();
    return s[clamp(Math.round(q * (s.length - 1)), 0, s.length - 1)];
  }
  const median = (a) => quantile(a, 0.5);
  // (x − median) / spread; the spread from the MAD, or — when over half the values are equal (a picture that's almost
  // never white) — from the mean absolute deviation, so the rare different values still count
  function robustZ(x) {
    const m = median(x), dev = new Float64Array(x.length);
    let mad = 0;
    for (let i = 0; i < x.length; i++) { dev[i] = Math.abs(x[i] - m); mad += dev[i]; }
    const s = median(dev) * 1.4826 || (mad / Math.max(1, x.length)) * 1.2533 || 1;
    const out = new Float64Array(x.length);
    for (let i = 0; i < x.length; i++) out[i] = (x[i] - m) / s;
    return out;
  }
  // moving median over ±h (a sorted window, O(n·h))
  function movMedian(x, h) {
    const n = x.length, out = new Float64Array(n), win = [];
    const at = (v) => {
      let lo = 0, hi = win.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (win[m] < v) lo = m + 1; else hi = m; }
      return lo;
    };
    const ins = (v) => win.splice(at(v), 0, v), del = (v) => win.splice(at(v), 1);
    let a = 0, b = 0; // window [a, b)
    for (let i = 0; i < n; i++) {
      const lo = Math.max(0, i - h), hi = Math.min(n, i + h + 1);
      while (b < hi) ins(x[b++]);
      while (a < lo) del(x[a++]);
      const k = win.length;
      out[i] = k % 2 ? win[(k - 1) >> 1] : (win[k / 2 - 1] + win[k / 2]) / 2;
    }
    return out;
  }
  function movMean(x, h) {
    const n = x.length, c = new Float64Array(n + 1), out = new Float64Array(n);
    for (let i = 0; i < n; i++) c[i + 1] = c[i] + x[i];
    for (let i = 0; i < n; i++) {
      const lo = Math.max(0, i - h), hi = Math.min(n, i + h + 1);
      out[i] = (c[hi] - c[lo]) / (hi - lo);
    }
    return out;
  }
  // mean of the smallest share of |a − b| over the cells (the closest cells: whatever covers the rest doesn't count)
  function tdist(a, ao, b, bo, len, keep, tmp) {
    for (let i = 0; i < len; i++) { const d = a[ao + i] - b[bo + i]; tmp[i] = d < 0 ? -d : d; }
    const k = Math.max(1, Math.floor(len * keep));
    let lo = 0, hi = len - 1;
    while (hi > lo) { // quickselect: the k smallest to the front
      const a0 = tmp[lo], a1 = tmp[(lo + hi) >> 1], a2 = tmp[hi];
      const x = a0 < a1 ? (a1 < a2 ? a1 : a0 < a2 ? a2 : a0) : a0 < a2 ? a0 : a1 < a2 ? a2 : a1;
      let i = lo, j = hi;
      while (i <= j) {
        while (tmp[i] < x) i++;
        while (tmp[j] > x) j--;
        if (i <= j) { const t = tmp[i]; tmp[i] = tmp[j]; tmp[j] = t; i++; j--; }
      }
      if (k - 1 <= j) hi = j; else if (k - 1 >= i) lo = i; else break;
    }
    let s = 0;
    for (let i = 0; i < k; i++) s += tmp[i];
    return s / k;
  }

  // ---------- 1. evidence per second ----------
  function evidence(f, D, T) {
    const cols = [];
    const v = f.video && f.times && f.times.length >= 2 ? f.video : null;
    const a = f.audio && f.audio.n >= 25 ? f.audio : null;
    let at = null; // second → nearest picture sample
    if (v) {
      const tm = f.times, N = tm.length;
      at = new Int32Array(T);
      for (let t = 0, i = 0; t < T; t++) {
        while (i + 1 < N && Math.abs(tm[i + 1] - (t + 0.5)) <= Math.abs(tm[i] - (t + 0.5))) i++;
        at[t] = i;
      }
      const chg = new Float64Array(T), wh = new Float64Array(T), lu = new Float64Array(T), sa = new Float64Array(T);
      for (let t = 0; t < T; t++) {
        const i = Math.max(1, at[t]);
        chg[t] = Math.log(1e-3 + v.chg[i]); wh[t] = v.white[at[t]]; lu[t] = v.luma[at[t]]; sa[t] = v.sat[at[t]];
      }
      cols.push({ name: 'chg', x: chg }, { name: 'white', x: wh }, { name: 'luma', x: lu }, { name: 'sat', x: sa });
    }
    let onsets = null;
    if (a) {
      const M = a.n, flux = a.flux, hz = a.hz || 25;
      const med = movMedian(flux, D.onsetMed), floor = D.onsetFloor * median(flux);
      onsets = new Uint8Array(M);
      const h = D.onsetHalf;
      for (let m = 0; m < M; m++) {
        const x = flux[m];
        if (!(x > D.onsetK * med[m] + floor)) continue;
        let peak = true; // (the first of a plateau)
        for (let j = Math.max(0, m - h); j <= Math.min(M - 1, m + h); j++) {
          if (flux[j] > x || (flux[j] === x && j < m)) { peak = false; break; }
        }
        if (peak) onsets[m] = 1;
      }
      const dens = new Float64Array(T), share = new Float64Array(T), loud = new Float64Array(T), beat = new Float64Array(T);
      // (the flux with its moving median taken off, for the beat's autocorrelation)
      const fx = new Float64Array(M);
      for (let m = 0; m < M; m++) fx[m] = Math.max(0, flux[m] - med[m]);
      const [l0, l1] = D.beatLags, bh = D.beatHalf;
      for (let t = 0; t < T; t++) {
        const m0 = Math.floor(t * hz), m1 = Math.min(M, Math.floor((t + 1) * hz));
        let c = 0, sf = 0, sh = 0, sr = 0;
        for (let m = m0; m < m1; m++) { c += onsets[m]; sf += flux[m]; sh += a.hf[m]; sr += a.rms[m]; }
        const n = Math.max(1, m1 - m0);
        dens[t] = c; share[t] = sf > 0 ? sh / sf : 0; loud[t] = m1 > m0 ? sr / n : -100;
        // beat: how strongly the onsets repeat at one tempo (normalised autocorrelation, best lag)
        const w0 = Math.max(0, m0 - bh), w1 = Math.min(M, m1 + bh);
        let mu = 0;
        for (let m = w0; m < w1; m++) mu += fx[m];
        mu /= Math.max(1, w1 - w0);
        let e = 0;
        for (let m = w0; m < w1; m++) e += (fx[m] - mu) ** 2;
        let best = 0;
        for (let lag = l0; lag <= l1 && e > 0; lag++) {
          let r = 0;
          for (let m = w0 + lag; m < w1; m++) r += (fx[m] - mu) * (fx[m - lag] - mu);
          if (r > best) best = r;
        }
        beat[t] = e > 0 ? best / e : 0;
      }
      cols.push({ name: 'onsets', x: dens }, { name: 'hfShare', x: share }, { name: 'loud', x: loud }, { name: 'beat', x: beat });
    }
    const h = Math.floor(D.smooth / 2), ev = D.evid || {};
    const used = cols.filter((c) => ev[c.name] != null);
    for (const c of used) { c.sign = ev[c.name]; c.z = movMedian(robustZ(c.x), h); }
    return { cols: used, at, onsets };
  }

  // ---------- 2. the two-class model ----------
  // 2-component diagonal Gaussian mixture by EM, started from labels (1 play, 0 other, -1 unknown)
  function gmm2(X, d, init, iters, tied, floor = 0.05) {
    const n = init.length, resp = new Float64Array(n);
    for (let i = 0; i < n; i++) resp[i] = init[i] === 1 ? 1 : init[i] === 0 ? 0 : 0.5;
    const mu = [new Float64Array(d), new Float64Array(d)], va = [new Float64Array(d), new Float64Array(d)], pi = [0.5, 0.5];
    const ll = (i, c) => {
      let s = 0;
      for (let k = 0; k < d; k++) { const e = X[i * d + k] - mu[c][k]; s += -0.5 * Math.log(2 * Math.PI * va[c][k]) - (e * e) / (2 * va[c][k]); }
      return s;
    };
    for (let it = 0; it < iters; it++) {
      for (let c = 0; c < 2; c++) {
        let w = 0;
        mu[c].fill(0); va[c].fill(0);
        for (let i = 0; i < n; i++) {
          const r = c ? resp[i] : 1 - resp[i];
          w += r;
          for (let k = 0; k < d; k++) mu[c][k] += r * X[i * d + k];
        }
        for (let k = 0; k < d; k++) mu[c][k] /= w || 1;
        for (let i = 0; i < n; i++) {
          const r = c ? resp[i] : 1 - resp[i];
          for (let k = 0; k < d; k++) va[c][k] += r * (X[i * d + k] - mu[c][k]) ** 2;
        }
        for (let k = 0; k < d; k++) va[c][k] = Math.max(floor, va[c][k] / (w || 1));
        pi[c] = clamp(w / n, 0.05, 0.95);
      }
      // tied: one variance per feature for both classes (the pooled one), so a broad class can't swallow a narrow one
      if (tied) for (let k = 0; k < d; k++) va[0][k] = va[1][k] = pi[0] * va[0][k] + pi[1] * va[1][k];
      for (let i = 0; i < n; i++) resp[i] = 1 / (1 + Math.exp(-clamp(ll(i, 1) - ll(i, 0) + Math.log(pi[1] / pi[0]), -30, 30)));
    }
    return { mu, llr: (i) => ll(i, 1) - ll(i, 0) };
  }

  // per-recording naive Bayes: each column's log-likelihood ratio for play read off its own histogram (this
  // recording's quantile bins, counted over the labelled seconds), clipped, summed over the columns. It copes with a
  // class that isn't one bump (a bright song and a dark one), learns each column's direction, and no column can
  // outvote the rest by much. → the summed ratio per second, or null with too few labels
  function nbFit(cols, T, lab, D) {
    const B = D.nbBins, al = D.nbAlpha, out = new Float64Array(T), bt = new Uint8Array(T);
    let n1 = 0, n0 = 0;
    for (let t = 0; t < T; t++) if (lab[t] === 1) n1++; else if (lab[t] === 0) n0++;
    if (n1 < 2 * B || n0 < 2 * B) return null;
    // (columns that measure one thing — how the picture looks — share one vote: the mean of theirs)
    const gsize = {};
    for (const c of cols) { const g = (D.groups && D.groups[c.name]) || c.name; gsize[g] = (gsize[g] || 0) + 1; }
    for (const c of cols) {
      const s = Float64Array.from(c.z).sort(), edges = [];
      for (let b = 1; b < B; b++) edges.push(s[Math.round((b / B) * (T - 1))]);
      const c1 = new Float64Array(B), c0 = new Float64Array(B);
      for (let t = 0; t < T; t++) {
        let b = 0;
        while (b < B - 1 && c.z[t] > edges[b]) b++;
        bt[t] = b;
        if (lab[t] === 1) c1[b]++; else if (lab[t] === 0) c0[b]++;
      }
      const w = new Float64Array(B), g = (D.groups && D.groups[c.name]) || c.name, n = gsize[g];
      const cl = c.sign ? D.nbClip : D.nbClip * D.nbLearnW; // (a learnt direction gets a smaller say)
      for (let b = 0; b < B; b++) {
        w[b] = clamp(Math.log((c1[b] + al) / (n1 + al * B)) - Math.log((c0[b] + al) / (n0 + al * B)), -cl, cl) / n;
      }
      for (let t = 0; t < T; t++) out[t] += w[bt[t]];
    }
    return out;
  }
  // play / other labels from play segments: play inside them (nbEdge[0] in from each end), other away from them
  // (nbEdge[1] out: not the title, the count-in, the clear), the rest unlabelled
  function segLabels(segs, T, D) {
    const lab = new Int8Array(T);
    for (const s of segs) {
      for (let t = Math.max(0, s.a - D.nbEdge[1]); t < Math.min(T, s.b + D.nbEdge[1]); t++) lab[t] = -1;
      for (let t = s.a + D.nbEdge[0]; t < s.b - D.nbEdge[0]; t++) lab[t] = 1;
    }
    return lab;
  }

  function playLLR(E, T, D) {
    const cols = E.cols, d = cols.length, llr = new Float64Array(T);
    if (!d) return llr;
    // (the summed score: the columns whose direction is known, each turned so that play is up)
    const X = new Float64Array(T * d), sum = new Float64Array(T);
    let known = 0;
    for (const c of cols) if (c.sign) known++;
    for (let t = 0; t < T; t++) {
      for (let k = 0; k < d; k++) { X[t * d + k] = cols[k].z[t]; sum[t] += (known ? cols[k].sign || 0 : 1) * cols[k].z[t]; }
    }
    const score = movMedian(sum, Math.floor(D.heatSmooth / 2));
    const lo = quantile(score, D.initQ), hi = quantile(score, 1 - D.initQ);
    const init = new Int8Array(T);
    for (let t = 0; t < T; t++) init[t] = score[t] >= hi && hi > lo ? 1 : score[t] <= lo ? 0 : -1;
    // the summed score as evidence by itself: its two classes' medians at ±2
    const top = [], bot = [];
    for (let t = 0; t < T; t++) if (init[t] === 1) top.push(sum[t]); else if (init[t] === 0) bot.push(sum[t]);
    const mt = median(top), mb = median(bot), mid = (mt + mb) / 2, sc = Math.max(1e-6, (mt - mb) / 4);
    const byScore = (t) => clamp((sum[t] - mid) / sc, -D.clip, D.clip);
    if (D.model === 'sum') { for (let t = 0; t < T; t++) llr[t] = D.kappa * byScore(t); return llr; }
    if (D.model === 'nb') {
      // naive Bayes from the known columns' labels, then (nbRounds times) from the segmentation's own play / other
      // labels: the song-length prior has cleaned them up, so the columns learnt from them are learnt better
      let nb = nbFit(cols, T, init, D);
      if (!nb) { for (let t = 0; t < T; t++) llr[t] = D.kappa * byScore(t); return llr; }
      for (let t = 0; t < T; t++) llr[t] = D.nbKappa * nb[t];
      for (let r = 0; r < D.nbRounds; r++) {
        const lab = segLabels(segment(llr, T, D), T, D);
        nb = nbFit(cols, T, lab, D);
        if (!nb) break;
        for (let t = 0; t < T; t++) llr[t] = D.nbKappa * nb[t];
      }
      return llr;
    }
    const g = gmm2(X, d, init, D.iters, D.tied, D.varFloor);
    let a1 = 0, a0 = 0;
    for (let k = 0; k < d; k++) { const s = known ? cols[k].sign || 0 : 1; a1 += s * g.mu[1][k]; a0 += s * g.mu[0][k]; }
    const flip = a1 >= a0 ? 1 : -1; // (the play component: the louder, busier one)
    for (let t = 0; t < T; t++) {
      const x = clamp(flip * g.llr(t), -D.clip, D.clip);
      llr[t] = D.kappa * (D.model === 'blend' ? (x + byScore(t)) / 2 : x);
    }
    return llr;
  }

  // ---------- 3. segmentation ----------
  // log prior of a play segment lasting d seconds (normal / long / short), and of one cut off by the file's edge
  function priors(D) {
    const max = D.long[1], lp = new Float64Array(max + 1).fill(-Infinity), pr = new Float64Array(max + 1);
    let tot = 0;
    for (let d = D.normal[0]; d <= D.normal[1]; d++) tot += (LENS[d - LEN0] || 0) + 3; // (+3: no length impossible)
    for (let d = D.normal[0]; d <= D.normal[1]; d++) pr[d] += (D.prior.normal * ((LENS[d - LEN0] || 0) + 3)) / tot;
    for (let d = D.long[0]; d <= D.long[1]; d++) pr[d] += D.prior.long / (D.long[1] - D.long[0] + 1);
    for (let d = D.short[0]; d < D.short[1]; d++) pr[d] += D.prior.short / (D.short[1] - D.short[0]);
    for (let d = 1; d <= max; d++) if (pr[d] > 0) lp[d] = Math.log(pr[d]);
    // cut off: the chance a song lasts at least d (the rest of it is outside the file)
    const lt = new Float64Array(max + 1).fill(-Infinity);
    let surv = 0;
    for (let d = max; d >= 1; d--) { surv += pr[d]; if (d >= D.truncMin) lt[d] = Math.log(Math.max(surv, 1e-6)) - D.truncCost; }
    return { lp, lt, max };
  }
  // explicit-duration PLAY/GAP Viterbi over the seconds → [{ a, b }] play segments
  function segment(llr, T, D) {
    const { lp, lt, max } = priors(D);
    const C = new Float64Array(T + 1);
    for (let t = 0; t < T; t++) C[t + 1] = C[t] + llr[t];
    const meanLLR = (a, b) => { a = clamp(a, 0, T); b = clamp(b, 0, T); return b > a ? (C[b] - C[a]) / (b - a) : 0; };
    const bP = new Float64Array(T + 1).fill(-Infinity), bG = new Float64Array(T + 1).fill(-Infinity);
    const aP = new Int32Array(T + 1), aG = new Int32Array(T + 1); // the start of the best segment ending here
    let runMax = -Infinity, runArg = -1; // best bP[s] over 1 ≤ s ≤ t − gapMin (a gap needs gapMin seconds)
    for (let t = 1; t <= T; t++) {
      // a play ending at t
      for (let d = 1; d <= Math.min(max, t); d++) {
        const s = t - d, cut = s === 0 || t === T;
        const p = cut ? Math.max(lt[d], lp[d]) : lp[d];
        if (p === -Infinity) continue;
        const prev = s === 0 ? 0 : bG[s];
        if (prev === -Infinity) continue;
        const v = prev + C[t] - C[s] + p;
        if (v > bP[t]) { bP[t] = v; aP[t] = s; }
      }
      // a gap ending at t: from the file's start (any length), or after a play ≥ gapMin ago (any length at the end)
      const g = t - D.gapMin;
      if (g >= 1 && bP[g] > runMax) { runMax = bP[g]; runArg = g; }
      bG[t] = 0; aG[t] = 0;
      if (runMax > bG[t]) { bG[t] = runMax; aG[t] = runArg; }
      if (t === T) for (let s = Math.max(1, g + 1); s < T; s++) if (bP[s] > bG[t]) { bG[t] = bP[s]; aG[t] = s; }
    }
    const segs = [];
    let t = T, st = bP[T] > bG[T] ? 'P' : 'G';
    while (t > 0) {
      if (st === 'P') { const s = aP[t]; segs.push({ a: s, b: t }); t = s; st = 'G'; } else { t = aG[t]; st = 'P'; }
    }
    return segs.reverse();
  }

  // ---------- 4. events ----------
  // sound change per 40 ms frame m (at time m/25): mean |Δ| in dB between the mean log-mel before and after
  function novelty(a, D) {
    const M = a.n, NB = 24, hz = a.hz || 25, W = Math.round(D.novWin * hz);
    const C = new Float64Array((M + 1) * NB);
    for (let m = 0; m < M; m++) for (let b = 0; b < NB; b++) C[(m + 1) * NB + b] = C[m * NB + b] + a.mel[m * NB + b] / 2 - 100;
    const nov = new Float32Array(M);
    for (let m = 1; m < M; m++) {
      const lo = Math.max(0, m - W), hi = Math.min(M, m + W);
      if (m - lo < 5 || hi - m < 5) continue;
      let s = 0;
      for (let b = 0; b < NB; b++) {
        s += Math.abs((C[hi * NB + b] - C[m * NB + b]) / (hi - m) - (C[m * NB + b] - C[lo * NB + b]) / (m - lo));
      }
      nov[m] = s / NB;
    }
    return nov;
  }
  // without the picture: the earliest sound change in [i0, i1] at least p0Rel of the strongest there (the sound the
  // evidence for play starts on lags a song's quiet start; earlier is the safe side: the title's jingle, the count-in)
  const earliestStrong = (x, i0, i1, rel = DEFAULTS.p0Rel) => {
    const ib = argmaxIn(x, i0, i1);
    if (ib < 0) return ib;
    for (let i = Math.max(1, i0); i < ib; i++) if (x[i] >= rel * x[ib] && x[i] >= x[i - 1] && x[i] >= x[i + 1]) return i;
    return ib;
  };
  const argmaxIn = (x, i0, i1) => {
    let bi = -1, bv = -Infinity;
    for (let i = Math.max(0, i0); i <= Math.min(x.length - 1, i1); i++) if (x[i] > bv) { bv = x[i]; bi = i; }
    return bi;
  };
  // picture samples with times in [t0, t1] → [first, last] indices (last < first when none)
  function samplesIn(times, t0, t1) {
    let lo = 0, hi = times.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (times[m] < t0) lo = m + 1; else hi = m; }
    let i = lo;
    while (i < times.length && times[i] <= t1) i++;
    return [lo, i - 1];
  }

  // the features with anything not a finite number filled in (a decoder hiccup must not poison every sum after it):
  // from the previous good value, else the next, else `def`. Arrays without a bad value are passed through as they are.
  function fill(x, def) {
    if (!x) return x;
    let bad = false;
    for (let i = 0; i < x.length && !bad; i++) if (!Number.isFinite(x[i])) bad = true;
    if (!bad) return x;
    const y = Float64Array.from(x);
    let last = NaN;
    for (let i = 0; i < y.length; i++) if (Number.isFinite(y[i])) last = y[i]; else y[i] = last;
    for (let i = y.length - 1; i >= 0; i--) if (Number.isFinite(y[i])) last = y[i]; else y[i] = Number.isFinite(last) ? last : def;
    return y;
  }
  // two screens playing side by side → { share, n, by } | null. By the rings (analyze.js's ring2: a second ring beside a
  // clear first, both white); else, the other's ring not seen (a coloured ring over the movie), by the screens: the
  // ringed screen's cells and their mirror image across the picture brightening and darkening together — the same game
  // on both, menus, plays and results at once (a neighbour's cabinet goes its own way, a wall stays put)
  function duoOf(f, D) {
    const v = f.video;
    if (!v || !v.ring) return null;
    let n = 0, both = 0;
    if (v.ring2) for (let i = 0; i < v.ring.length; i++) if (v.ring[i] >= D.ringOn) { n++; if (v.ring2[i] >= D.ringOn) both++; }
    if (both >= D.duoMin && both / n >= D.duoShare) return { share: both / n, n: both, by: 'ring' };
    const refs = v.ringRefs, times = f.times, N = times.length;
    if (!refs || !refs.length || !v.desc || N < 60) return null;
    const W0 = refs[0].w, H0 = refs[0].h, ok = refs.filter((r) => r.w === W0 && r.h === H0 && r.e);
    if (!ok.length) return null;
    const mx = median(ok.map((r) => r.e.cx)), my = median(ok.map((r) => r.e.cy)), mr = median(ok.map((r) => Math.sqrt(r.e.a * r.e.b)));
    // (a screen in the middle of the picture leaves no room for another beside it)
    if (Math.abs(mx - W0 / 2) < mr * 1.2) return null;
    const dw = v.dw, dh = v.dh, L = dw * dh * 3, cellsAt = (cx) => {
      const out = [];
      for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
        const px = ((x + 0.5) * W0) / dw - cx, py = ((y + 0.5) * H0) / dh - my;
        if (px * px + py * py <= (D.dispIn * mr) ** 2) out.push(y * dw + x);
      }
      return out;
    };
    const A = cellsAt(mx), B = cellsAt(W0 - mx);
    if (A.length < D.dispCells || B.length < D.dispCells) return null;
    const ya = new Float64Array(N), yb = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      let s = 0; for (const c of A) s += v.desc[i * L + c * 3]; ya[i] = s / A.length;
      s = 0; for (const c of B) s += v.desc[i * L + c * 3]; yb[i] = s / B.length;
    }
    const corr = pearson(movMeanF(ya, 3), movMeanF(yb, 3));
    return corr >= D.duoCorr ? { corr, by: 'mirror' } : null;
  }
  const movMeanF = (a, h) => { const o = new Float64Array(a.length); for (let i = 0; i < a.length; i++) { let s = 0, n = 0; for (let k = Math.max(0, i - h); k <= Math.min(a.length - 1, i + h); k++) { s += a[k]; n++; } o[i] = s / n; } return o; };
  function pearson(a, b) {
    const n = a.length; let ma = 0, mb = 0;
    for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
    ma /= n; mb /= n;
    let sab = 0, saa = 0, sbb = 0;
    for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; sab += x * y; saa += x * x; sbb += y * y; }
    return saa > 1e-9 && sbb > n * 0.25 ? sab / Math.sqrt(saa * sbb) : 0;
  }
  function clean(f) {
    const g = Object.assign({}, f);
    if (f.video) g.video = Object.assign({}, f.video, { chg: fill(f.video.chg, 0), luma: fill(f.video.luma, 0), sat: fill(f.video.sat, 0), white: fill(f.video.white, 0) });
    if (f.audio) g.audio = Object.assign({}, f.audio, { rms: fill(f.audio.rms, -100), flux: fill(f.audio.flux, 0), hf: fill(f.audio.hf, 0) });
    if (f.video && !(f.video.desc && f.times && f.video.desc.length >= f.times.length * f.video.dw * f.video.dh * 3 &&
      f.video.chg && f.video.chg.length >= f.times.length)) { g.video = null; g.times = new Float64Array(0); }
    if (f.audio && !(f.audio.n >= 1 && f.audio.mel && f.audio.mel.length >= f.audio.n * 24 && f.audio.rms && f.audio.rms.length >= f.audio.n)) g.audio = null;
    return g;
  }

  // ---------- the screen ----------
  // the dark stretches of the screen's cells (inside the rings analyze.js saw, 0.6 of the way out) → { runs: [{ a, b }],
  // screen: the cells inside the ring (all of the screen, for learning its look from) } | null (no ring seen, too few
  // cells, no clear dark and bright)
  function displayRuns(f, D) {
    const v = f.video, times = f.times, N = times.length, refs = v.ringRefs;
    if (!refs || !refs.length || !v.desc) return null;
    const dw = v.dw, dh = v.dh, L = dw * dh * 3;
    // (the screen: the median of the rings seen — one may be a wrong fit, the camera may have moved a little — as a
    // circle as big as they are; the cells are coarse)
    const W0 = refs[0].w, H0 = refs[0].h, ok = refs.filter((r) => r.w === W0 && r.h === H0 && r.e);
    if (!ok.length) return null;
    const mx = median(ok.map((r) => r.e.cx)), my = median(ok.map((r) => r.e.cy)), mr = median(ok.map((r) => Math.sqrt(r.e.a * r.e.b)));
    const inside = (rad) => {
      const out = new Set();
      for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
        const px = ((x + 0.5) * W0) / dw - mx, py = ((y + 0.5) * H0) / dh - my;
        if (px * px + py * py <= (rad * mr) ** 2) out.add(y * dw + x);
      }
      return out;
    };
    const cells = [...inside(D.dispIn)];
    if (cells.length < D.dispCells) return null;
    // each sample's screen brightness (desc's Y, relative to the picture), its running median over ±dispMed s
    const y = new Float64Array(N);
    for (let i = 0; i < N; i++) { let s = 0; for (const c of cells) s += v.desc[i * L + c * 3]; y[i] = s / cells.length; }
    const sm = new Float64Array(N);
    for (let i = 0; i < N; i++) { const [i0, i1] = samplesIn(times, times[i] - D.dispMed, times[i] + D.dispMed); sm[i] = median(Array.from(y.subarray(i0, i1 + 1))); }
    // two classes (2-means), clearly apart
    let lo = quantile(Array.from(sm), 0.2), hi = quantile(Array.from(sm), 0.8);
    for (let it = 0; it < 20; it++) {
      const t = (lo + hi) / 2; let a = 0, na = 0, b = 0, nb = 0;
      for (let i = 0; i < N; i++) if (sm[i] < t) { a += sm[i]; na++; } else { b += sm[i]; nb++; }
      if (!na || !nb) return null;
      lo = a / na; hi = b / nb;
    }
    if (hi - lo < D.dispApart) return null;
    const thr = (lo + hi) / 2, runs = [];
    for (let i = 0; i < N;) {
      if (!(sm[i] < thr)) { i++; continue; }
      let j = i;
      while (j + 1 < N && sm[j + 1] < thr) j++;
      if (times[j] - times[i] >= D.dispMinRun) runs.push({ a: times[i], b: times[j] });
      i = j + 1;
    }
    return runs.length ? { runs, screen: inside(1) } : null;
  }
  // Where the screen is and when it shows play, learnt from the segmentation's play / other seconds: the layout cells
  // whose brightness (relative to the whole picture) differs most between the two, the sign of that difference, and a
  // threshold halfway between the classes. Then the plays as stretches of play-like samples, and per play: the cut into
  // it, its end, T0 before it, R0 and R1 after it — all by the screen (its cells' layout, every channel). null when the
  // screen isn't clear enough to trust.
  function screenStage(f, segs, D) {
    const v = f.video, times = f.times, N = times.length;
    if (!v || N < 20) return null;
    // the play screen's ring (analyze.js, when it looked): where it's seen is play, whatever the camera does — the
    // labels to learn the screen's cells from, and the plays themselves. Not the game's attract demo (a song playing
    // itself for ~50 s while nobody plays): its ring is over the song's bright jacket art, where a real play is
    // dimmed — a stretch of ring samples (joined over ringBridge s) shorter than ringDemo s whose inside is bright
    // (median ringIn above ringBright) is left out. (A real song can be as bright, with its movie on: it's longer.)
    let R = v.ring && v.ring.length >= N ? Float32Array.from(v.ring) : null;
    const RI = v.ringIn && v.ringIn.length >= N ? v.ringIn : null;
    // (a lone ring sample — a menu's circle for a moment — with no other within ringLone s doesn't count: at a play's
    // edge it would stretch the play over the track start screen)
    if (R) {
      const on = Uint8Array.from(R, (x) => (x >= D.ringOn ? 1 : 0));
      for (let i = 0; i < N; i++) {
        if (!on[i]) continue;
        let near = false;
        for (let k = i - 1; k >= 0 && times[i] - times[k] <= D.ringLone && !near; k--) if (on[k]) near = true;
        for (let k = i + 1; k < N && times[k] - times[i] <= D.ringLone && !near; k++) if (on[k]) near = true;
        if (!near) R[i] = 0;
      }
    }
    if (R && RI) {
      for (let i = 0; i < N;) {
        if (!(R[i] >= D.ringOn)) { i++; continue; }
        let j = i;
        for (let k = i + 1; k < N && times[k] - times[j] <= D.ringBridge; k++) if (R[k] >= D.ringOn) j = k;
        const ins = [];
        for (let k = i; k <= j; k++) if (R[k] >= D.ringOn && Number.isFinite(RI[k])) ins.push(RI[k]);
        if (ins.length && times[j] - times[i] < D.ringDemo && median(ins) > D.ringBright) for (let k = i; k <= j; k++) R[k] = 0;
        i = j + 1;
      }
    }
    // (only stretches as long as a play count: a ring that isn't white passes now and then for a moment)
    let nRing = 0;
    if (R) {
      for (let i = 0; i < N;) {
        if (!(R[i] >= D.ringOn)) { i++; continue; }
        let j = i, n = 1;
        for (let k = i + 1; k < N && times[k] - times[j] <= D.ringBridge; k++) if (R[k] >= D.ringOn) { j = k; n++; }
        if (times[j] - times[i] >= D.ringMinRun) nRing += n;
        i = j + 1;
      }
    }
    const byRing = nRing >= D.ringMin;
    // No ring in the plays (a ring that isn't white, over a dark movie), but the screen seen somewhere (an attract
    // demo's ring: ringRefs) and a camera that stays more or less put: the screen's own cells, where a play is dark
    // for its whole length and the menus, the results and the attract screens are bright. Their dark stretches
    // (≥ dispMinRun s) stand in for the segmentation's play — whose sound and whole-picture evidence can't tell a menu
    // with loud music, or the attract mode, from a song.
    const disp = !byRing ? displayRuns(f, D) : null;
    if (disp) segs = disp.runs;
    if (!byRing && !segs.length) return null;
    const NC = v.dw * v.dh, L = NC * 3, desc = v.desc;
    const lab = new Int8Array(N);
    if (byRing) {
      // play: the ring seen; other: no ring for ringOut s either side
      const near = (i) => { const [i0, i1] = samplesIn(times, times[i] - D.ringOut, times[i] + D.ringOut); for (let k = i0; k <= i1; k++) if (R[k] >= D.ringOn) return true; return false; };
      for (let i = 0; i < N; i++) lab[i] = R[i] >= D.ringOn ? 1 : near(i) ? 0 : -1;
    } else {
      for (let i = 0; i < N; i++) {
        const t = times[i];
        if (segs.some((s) => t >= s.a + D.scrIn && t <= s.b - D.scrIn)) lab[i] = 1;
        else if (!segs.some((s) => t > s.a - D.scrOut && t < s.b + D.scrOut)) lab[i] = -1;
      }
    }
    let np = 0, no = 0;
    for (let i = 0; i < N; i++) if (lab[i] > 0) np++; else if (lab[i] < 0) no++;
    // (by the ring, a recording that's nearly all play — a clip of one song — has too little else to learn the cells
    // from: the plays come from the ring alone)
    if (np < 10 || (no < 10 && !byRing)) return null;
    const cd = new Float64Array(NC);
    for (let c = 0; c < NC; c++) {
      let sp = 0, so = 0, qp = 0, qo = 0;
      for (let i = 0; i < N; i++) {
        const y = desc[i * L + c * 3];
        if (lab[i] > 0) { sp += y; qp += y * y; } else if (lab[i] < 0) { so += y; qo += y * y; }
      }
      const mp = sp / np, mo = so / no, vp = qp / np - mp * mp, vo = qo / no - mo * mo;
      cd[c] = (mp - mo) / Math.sqrt(Math.max(0, (vp + vo) / 2) + 1);
    }
    // (by the screen's dark stretches: its look learnt from its own cells only — not the player, the lights around it)
    let cells = no < 10 ? [] : Array.from({ length: NC }, (_, c) => c).filter((c) => Math.abs(cd[c]) >= D.scrD && (!disp || disp.screen.has(c)))
      .sort((x, y) => Math.abs(cd[y]) - Math.abs(cd[x])).slice(0, Math.max(D.scrMinCells, Math.round(NC * D.scrShare)));
    // (by the ring, the plays don't need the cells — a camera that moves has none to learn — only the edges around
    // them do, and those fall back on the game's usual timing)
    if (cells.length < D.scrMinCells) { if (!byRing) return null; cells = []; }
    // play-likeness: the cells' brightness, each turned so that play is up
    const like = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      let x = 0;
      for (const c of cells) x += Math.sign(cd[c]) * desc[i * L + c * 3];
      like[i] = cells.length ? x / cells.length : 0;
    }
    const P = [], O = [];
    for (let i = 0; i < N; i++) if (lab[i] > 0) P.push(like[i]); else if (lab[i] < 0) O.push(like[i]);
    const mp = median(P), mo = median(O), so = median(O.map((x) => Math.abs(x - mo))) * 1.4826 || 1;
    // (by the screen's dark stretches, already two clear classes: the attract mode, dark and bright in turn, widens
    // the other class — apart by less is enough)
    if (!byRing && !((mp - mo) / so >= (disp ? D.dispSep : D.scrSep))) return null;
    if (byRing && cells.length && !((mp - mo) / so >= D.scrSep)) cells = [];
    const thr = (mp + mo) / 2, isPlay = byRing ? (i) => R[i] >= D.ringOn : (i) => like[i] > thr;
    // the plays
    let runs = [];
    const core = byRing ? D.ringCore : D.scrCore, bridge = byRing ? D.ringBridge : D.scrBridge;
    for (let i = 0; i < N;) {
      if (!isPlay(i)) { i++; continue; }
      let j = i;
      while (j + 1 < N && isPlay(j + 1)) j++;
      if (times[j] - times[i] >= core || i === 0 || j === N - 1 || byRing) runs.push([i, j]);
      i = j + 1;
    }
    // (and any inside one segment: a song with a long bright part — not by the ring, which needs no such help)
    const joined = [], within = (a, b) => !byRing && segs.some((s) => a >= s.a - 1 && b <= s.b + 1);
    for (const r of runs) {
      const p = joined[joined.length - 1];
      if (p && (times[r[0]] - times[p[1]] <= bridge || within(times[p[1]], times[r[0]]))) p[1] = r[1]; else joined.push(r.slice());
    }
    const seen = (a, b) => byRing || segs.some((s) => Math.min(b, s.b) - Math.max(a, s.a) > 0.5 * Math.min(b - a, s.b - s.a));
    runs = joined.filter(([i, j]) => {
      const len = times[j] - times[i];
      return byRing ? len >= D.ringMinRun : len >= D.scrMinRun && (seen(times[i], times[j]) || len >= D.scrUnseen);
    }).map(([i, j]) => [i, j, seen(times[i], times[j])]);
    if (!runs.length) return null;
    // the screen's layout distance between sample i and src[so…]; its change from the previous sample
    const wd = (i, src, o) => {
      let x = 0;
      for (const c of cells) for (let ch = 0; ch < 3; ch++) x += Math.abs(desc[i * L + c * 3 + ch] - src[o + c * 3 + ch]);
      return x / (cells.length * 3);
    };
    const sc = new Float32Array(N);
    for (let i = 1; i < N; i++) sc[i] = wd(i, desc, (i - 1) * L);
    const biggest = (a, b) => {
      const [i0, i1] = samplesIn(times, a, b);
      let best = -1;
      for (let i = Math.max(1, i0); i <= i1; i++) if (best < 0 || sc[i] > sc[best]) best = i;
      return best;
    };
    const plays = runs.map(([i, j, known]) => {
      const p = { i, j, known, cut: i > 0 ? times[i] : null, kCut: i > 0 ? times[i - 1] : null, end: j + 1 < N ? times[j + 1] : null,
        kEnd: times[j], T0: null, kT0: null, R0: null, kR0: null, R1: null, kR1: null, r1Searched: null, iT0: null, iR0: null, iR1: null };
      if (!cells.length) {
        // (no cells to see the screen change by: the track start screen ~5.5 s before the play, the result ~2.5 s after)
        if (p.cut != null) { p.T0 = Math.max(0, p.cut - D.ringT0); p.kT0 = Math.max(0, p.T0 - 0.5); p.iT0 = samplesIn(times, p.T0, Infinity)[0]; }
        if (p.end != null) { p.R0 = Math.min(times[N - 1], p.end + D.ringR0); p.kR0 = p.R0 - 0.5; p.iR0 = samplesIn(times, p.R0, Infinity)[0]; }
        return p;
      }
      if (p.cut != null) {
        let b = biggest(p.cut - D.scrT0[0], p.cut - D.scrT0[1]);
        if (b >= 2 && sc[b - 1] >= D.scrT0Back * sc[b]) b--; // (caught mid-way: a title fading in)
        if (b >= 1) { p.T0 = times[b]; p.kT0 = times[b - 1]; p.iT0 = b; }
      }
      if (p.end != null) {
        const b = biggest(p.end + D.scrR0[0], p.end + D.scrR0[1]), r = b >= 1 && sc[b] >= D.scrR0Rel * sc[j + 1] ? b : j + 1;
        p.R0 = times[r]; p.kR0 = times[r - 1]; p.iR0 = r;
      }
      return p;
    });
    // R1
    const look = new Float32Array(L), bigQ = quantile(Array.from(sc).slice(1), 0.9);
    plays.forEach((p, n) => {
      if (p.R0 == null) return;
      if (!cells.length) {
        const next = plays[n + 1], lim = next && next.T0 != null ? next.T0 - 1 : times[N - 1];
        if (p.R0 + D.ringR1 <= lim) { p.R1 = p.R0 + D.ringR1; p.kR1 = p.R1 - 0.5; p.iR1 = samplesIn(times, p.R1, Infinity)[0]; }
        p.r1Searched = Math.min(lim, p.R0 + D.ringR1);
        return;
      }
      const [l0, l1] = samplesIn(times, p.R0 + D.scrLook[0], p.R0 + D.scrLook[1]);
      if (l1 < l0) return;
      const like = [];
      for (let i = l0; i <= l1; i++) like.push(i);
      // (the look: the median of the last scrLookN samples still like the result — it follows a slow drift, a handheld
      // camera, but not a sudden change)
      const setLook = () => { const w = like.slice(-D.scrLookN); for (let j = 0; j < L; j++) look[j] = median(w.map((i) => desc[i * L + j])); };
      setLook();
      const big = bigQ * D.scrBig;
      const next = plays[n + 1], lim = Math.min(p.R0 + D.scrR1Max, next ? (next.kT0 != null ? next.kT0 : next.cut != null ? next.cut - D.scrT0[0] : times[next.i]) - 0.5 : Infinity);
      const [r0, r1] = samplesIn(times, p.R0, lim);
      for (let i = Math.max(l1 + 1, r0, samplesIn(times, p.R0 + D.scrR1Min, Infinity)[0]); i <= r1; i++) {
        const th = Math.max(big, D.scrK * median(like.slice(-D.scrLookN).map((k) => wd(k, look, 0))));
        if (D.debug) (p.prof ||= []).push([times[i], wd(i, look, 0), th]);
        let away = 0;
        while (away < D.scrAway && i + away < N && wd(i + away, look, 0) > th) away++;
        // (and it doesn't come back within scrReturn s: someone walking past the camera, an overlay, does)
        let back = false;
        if (away >= D.scrAway) {
          const [b0, b1] = samplesIn(times, times[i] + 0.01, times[i] + D.scrReturn);
          for (let k = Math.max(b0, i + away); k <= b1 && !back; k++) if (wd(k, look, 0) <= D.scrBack * th) back = true;
        }
        if ((away >= D.scrAway && !back) || (away && i + away >= N)) { p.R1 = times[i]; p.kR1 = times[i - 1]; p.iR1 = i; break; }
        if (back) { i += away - 1; continue; }
        if (!away) { like.push(i); setLook(); } // (a moment away — an overlay — doesn't change the look)
      }
      p.r1Searched = r1 >= r0 ? times[r1] : p.R0;
    });
    return { cells, plays, sc, wd, byRing, disp: !!disp };
  }

  // ---------- the whole thing ----------
  function detect(f0, opts) {
    const D = Object.assign({}, DEFAULTS, opts || {}), f = clean(f0 || {});
    const dur = Math.max(0, +f.duration || 0), T = Math.max(1, Math.ceil(dur));
    const E = evidence(f, D, T);
    const llr = playLLR(E, T, D);
    const sm = movMean(llr, Math.floor(D.heatSmooth / 2)), heat = new Float32Array(T);
    for (let t = 0; t < T; t++) heat[t] = E.cols.length ? 1 / (1 + Math.exp(-D.heatGain * sm[t])) : 0;
    if (!E.cols.length) return { heat, songs: [], snaps: [], duo: null };

    const v = E.at ? f.video : null, times = v ? f.times : new Float64Array(0), N = times.length;
    const a = f.audio && f.audio.n >= 25 ? f.audio : null, hz = a ? a.hz || 25 : 25;
    const nov = a ? novelty(a, D) : null;
    const strong = nov ? quantile(Array.from(nov).filter((x) => x > 0), D.strongQ) : 0;
    const chgs = v ? Array.from(v.chg).slice(1) : [];
    const chgQ = quantile(chgs, D.r0Q), sureQ = quantile(chgs, D.sureCut[0]);
    // a sure picture change at sample i: big for this recording, and against the 20 s before it
    const sureAt = (i) => {
      if (!(v.chg[i] > sureQ)) return false;
      const [b0] = samplesIn(times, times[i] - 20, times[i]), before = Array.from(v.chg.subarray(Math.max(1, b0), i));
      return before.length < 3 || v.chg[i] >= D.sureCut[1] * median(before);
    };
    const C = new Float64Array(T + 1);
    for (let t = 0; t < T; t++) C[t + 1] = C[t] + llr[t];
    const meanLLR = (a, b) => { a = clamp(a, 0, T); b = clamp(b, 0, T); return b > a ? (C[b] - C[a]) / (b - a) : 0; };

    const segs = segment(llr, T, D).filter((s) => s.b - s.a >= Math.min(D.short[0], D.truncMin));
    // with a clear screen, the songs are its plays and their picture events are the screen's (the stages for the cut,
    // R0, missed songs, T0 and R1 below skip them) — when the picture covers the file (a decoder that failed midway
    // leaves the rest to the sound); a segment no play covers (a song whose play screen isn't dark) is kept, the old way
    const scr = v && D.screen && N && times[N - 1] >= dur - D.scrCover ? screenStage(f, segs, D) : null;
    const plain = (s) => ({ seg: s, ev: { T0: null, P0: null, P1: null, R0: null, R1: null }, k: { T0: null, R0: null, R1: null }, idx: {}, cut: null });
    const songs = scr ? scr.plays.map((p) => ({
      seg: { a: clamp(Math.floor(p.cut != null ? p.cut : 0), 0, T), b: clamp(Math.ceil(p.end != null ? p.kEnd : dur), 0, T) },
      scr: p, cut: p.cut, ev: { T0: p.T0, P0: null, P1: null, R0: p.R0, R1: p.R1 }, k: { T0: p.kT0, R0: p.kR0, R1: p.kR1 },
      idx: { cut: p.cut != null ? p.i : null, T0: p.iT0, R0: p.iR0, R1: p.iR1 }, r1Searched: p.r1Searched,
    })) : segs.map(plain);
    // (not when the screen is sure where the plays are: the ring seen in two or more, or the screen's own dark
    // stretches — a segment of the sound's alone is then a menu with music, the attract mode, the coin's mode select)
    const trusted = scr && ((scr.byRing && scr.plays.length >= 2) || scr.disp);
    if (scr) {
      for (const s of segs) {
        if (!songs.some((sg) => sg.scr && Math.min(s.b, sg.seg.b) - Math.max(s.a, sg.seg.a) > 0.5 * (s.b - s.a)) && !trusted) songs.push(plain(s));
      }
      songs.sort((x, y) => x.seg.a - y.seg.a);
    }
    // the cut into play: the sure picture change near the segment's start with the clearest rise in the evidence for
    // play (the mean llr of the 30 s after minus the 12 s before), in a wide window — a segment's edges can be tens of
    // seconds off (a quiet intro; the music-select preview, which is the same song, running into it) — that stays clear
    // of the songs before and after
    if (v) {
      songs.forEach((sg, n) => {
        if (sg.scr) return;
        const s = sg.seg, prev = songs[n - 1];
        const lo = Math.max(s.a - D.cutWin[0], prev ? prev.seg.b + D.cutApart : -Infinity);
        const hi = Math.min(s.a + D.cutWin[1], s.b - D.cutApart);
        const [c0, c1] = samplesIn(times, lo, hi), cand = [];
        let best = -Infinity;
        for (let i = Math.max(1, c0); i <= c1; i++) {
          if (!sureAt(i)) continue;
          const t = Math.round(times[i]), before = meanLLR(t - 12, t), rise = meanLLR(t, t + 30) - before;
          if (!(rise > D.cutRise)) continue;
          // (a segment from the file's start: the recording may start in play, where no cut is; a real one has a few
          // seconds of not-play before it)
          if (s.a <= D.edge && !(times[i] >= D.edge && before < 0)) continue;
          const score = D.cutScore === 'chg' ? v.chg[i] : rise + D.cutChgW * Math.log(v.chg[i] / sureQ);
          cand.push([i, score]);
          if (score > best) best = score;
        }
        // (the earliest of those near the best, up to 12 s before it: a change a few seconds into play still has the
        // title in its 'before')
        const bt = cand.length ? times[cand.find(([, x]) => x === best)[0]] : 0;
        const pick = cand.find(([i, x]) => x >= D.cutNear * best && times[i] >= bt - D.cutNearSpan);
        if (pick) { sg.cut = times[pick[0]]; sg.idx.cut = pick[0]; }
      });
    }
    // R0, the result appears: a big picture change near the segment's end (again a wide window, clear of the next
    // song) with play before it and not after (the mean llr of the 20 s before minus the 10 s after above r0Fall).
    // Score: that fall + r0SizeW · log(the change's size / the 80th percentile). The result replacing the play screen
    // is the biggest change around (6–20× on the rendered footage; changes inside play and in the clear animation
    // just before it 1–5×); the fall rules out a change inside play, and the clear animation falls no more than the
    // result does.
    if (v) {
      songs.forEach((sg, n) => {
        if (sg.scr) return;
        const s = sg.seg, next = songs[n + 1], from = sg.cut != null ? sg.cut : s.a;
        const lo = Math.max(s.b - D.r0Back, from + D.short[0] / 2);
        const hi = Math.min(s.b + D.r0Fwd, next ? (next.cut != null ? next.cut : next.seg.a) - D.cutApart : Infinity);
        const [j0, j1] = samplesIn(times, lo, hi), cand = [];
        let best = -Infinity;
        for (let i = Math.max(1, j0); i <= Math.min(j1, N - 2); i++) {
          if (!(v.chg[i] > D.r0SizeMin * chgQ)) continue;
          const t = Math.round(times[i]), fall = meanLLR(t - 20, t - 1) - meanLLR(t, t + 10);
          const score = fall + D.r0SizeW * Math.log(v.chg[i] / chgQ);
          if (fall > D.r0Fall) cand.push([i, score]);
          if (fall > D.r0Fall && score > best) best = score;
        }
        // (the latest of those near the best: ending a little late costs a second of the next screen, early cuts the
        // song or its score)
        for (let j = cand.length - 1; j >= 0; j--) {
          const [i, x] = cand[j];
          if (x >= D.r0Near * best) { sg.ev.R0 = times[i]; sg.k.R0 = times[i - 1]; sg.idx.R0 = i; break; }
        }
      });
    }
    // songs the segmentation missed (too little evidence for play, a short track-skipped song; once missed, the
    // refits learn that song's look as 'other'): in each stretch between the songs found, a cut into play followed
    // 15–290 s later by a result appearing — the two clearest picture events, found as above — with the evidence
    // between them standing out from the 30 s around them (by boostContrast; not its sign: that's what failed).
    // The best pair per stretch becomes a song, listed unsure.
    if (v && D.boost && !scr) {
      const gaps = [];
      let from = 0;
      for (const sg of songs) {
        gaps.push([from, (sg.cut != null ? sg.cut : sg.seg.a) - D.cutApart]);
        from = (sg.ev.R0 != null ? sg.ev.R0 : sg.seg.b) + D.cutApart;
      }
      gaps.push([from, dur]);
      const found = [];
      for (const [g0, g1] of gaps) {
        if (g1 - g0 < D.short[0] + D.boostPad) continue;
        const [c0, c1] = samplesIn(times, g0, g1), cuts = [], ends = [];
        for (let i = Math.max(1, c0); i <= Math.min(c1, N - 2); i++) {
          const t = Math.round(times[i]);
          if (sureAt(i) && meanLLR(t, t + 30) - meanLLR(t - 12, t) > D.cutRise) cuts.push(i);
          if (v.chg[i] > D.r0SizeMin * chgQ && meanLLR(t - 20, t - 1) - meanLLR(t, t + 10) > D.r0Fall) ends.push(i);
        }
        let best = null;
        for (const ci of cuts) {
          for (const ri of ends) {
            const c = Math.round(times[ci]), r = Math.round(times[ri]), len = r - c;
            if (len < D.short[0] + D.boostPad || len > D.long[1] + D.boostPad) continue;
            const around = (meanLLR(c - 30, c) + meanLLR(r, r + 30)) / 2, contrast = meanLLR(c + 2, r - 2) - around;
            if (contrast > D.boostContrast && (!best || contrast > best.contrast)) best = { ci, ri, contrast };
          }
        }
        if (best) found.push(best);
      }
      for (const { ci, ri } of found) {
        const sg = {
          seg: { a: Math.round(times[ci]) + 2, b: Math.max(Math.round(times[ci]) + 3, Math.round(times[ri]) - 3) }, boost: true,
          ev: { T0: null, P0: null, P1: null, R0: times[ri], R1: null }, k: { T0: null, R0: times[ri - 1], R1: null },
          idx: { cut: ci, R0: ri }, cut: times[ci],
        };
        songs.push(sg);
      }
      songs.sort((x, y) => x.seg.a - y.seg.a);
    }
    // P0, the song's sound starts: the strongest sound change in [cut − 1, cut + 6] (the count-in, the music); without
    // a cut the earliest strong one near the segment's start
    for (const sg of songs) {
      const { seg: s, ev, cut } = sg;
      if (nov) {
        const p0 = cut != null ? argmaxIn(nov, Math.round((cut - D.p0Win[0]) * hz), Math.round((cut + D.p0Win[1]) * hz))
          : earliestStrong(nov, Math.round((s.a - D.p0Back) * hz), Math.round((s.a + D.pWin) * hz), D.p0Rel);
        ev.P0 = p0 >= 0 ? p0 / hz : s.a;
        // (a play from the file's very start with no strong sound change near it began before the recording)
        if (s.a === 0 && !(nov[p0] > strong)) ev.P0 = 0;
      } else ev.P0 = cut != null ? cut : s.a;
    }

    // where our screen is: the layout cells that change most at the cuts into play and the results appearing. A
    // whole-frame measure misses a change between two bright screens when the screen is a small part of the picture
    // (the track start screen appearing, the result leaving), and the player's body moves the most outside it; over
    // just these cells the screen's own changes show clearly.
    const L = v ? v.dw * v.dh * 3 : 0;
    let sc = null, sureScreen = null, wd = null;
    if (v) {
      const NC = v.dw * v.dh, w = new Float64Array(NC), evs = songs.flatMap((sg) => [sg.idx.cut, sg.idx.R0]).filter((i) => i >= 1);
      for (const i of evs) for (let j = 0; j < L; j++) w[(j / 3) | 0] += Math.abs(v.desc[i * L + j] - v.desc[(i - 1) * L + j]);
      let cells = scr ? scr.cells.slice() : [];
      if (!scr && evs.length >= D.mapEvents) {
        const thr = quantile(w, 1 - D.mapShare);
        for (let c = 0; c < NC; c++) if (w[c] >= thr && w[c] > 0) cells.push(c);
      }
      if (cells.length < 4) cells = Array.from({ length: NC }, (_, c) => c);
      // mean |difference| over the map's cells between sample i's layout and src[so…]
      wd = (i, src, so) => {
        let x = 0;
        for (const c of cells) for (let ch = 0; ch < 3; ch++) x += Math.abs(v.desc[i * L + c * 3 + ch] - src[so + c * 3 + ch]);
        return x / (cells.length * 3);
      };
      // the screen's change from the previous sample, and a sure one: above the recording's median and 3× the median of
      // the 20 s before
      sc = new Float32Array(N);
      for (let i = 1; i < N; i++) sc[i] = wd(i, v.desc, (i - 1) * L);
      const scMid = quantile(Array.from(sc).slice(1), 0.5);
      sureScreen = (i, x = D.sureScreen) => {
        if (!(sc[i] > scMid)) return false;
        const [b0] = samplesIn(times, times[i] - 20, times[i]), before = Array.from(sc.subarray(Math.max(1, b0), i));
        return before.length < 3 || sc[i] >= x * median(before);
      };
    }

    // P1, the song's sound stops: the strongest sound change just before the result (in [R0 − 7, R0 + 1]: the music
    // ending, the clear fanfare, the result's music); without R0 the strongest within ±8 s of the segment's end
    for (const sg of songs) {
      const { seg: s, ev } = sg, p0 = Math.round(ev.P0 * hz);
      if (nov) {
        // (by the screen: the strongest sound change in the play's last p1Win[0] s — its idle seconds after the notes)
        const p1 = sg.scr && sg.scr.end != null ? argmaxIn(nov, Math.round((sg.scr.end - D.p1Win[0]) * hz), Math.round((sg.scr.end + 0.5) * hz))
          : ev.R0 != null ? argmaxIn(nov, Math.round((ev.R0 - D.p1Win[0]) * hz), Math.round((ev.R0 + D.p1Win[1]) * hz))
          : argmaxIn(nov, Math.round((s.b - D.pWin) * hz), Math.round((s.b + D.pWin) * hz));
        ev.P1 = p1 > p0 ? p1 / hz : s.b;
        if (s.b === T && ev.R0 == null && !(nov[p1] > strong)) ev.P1 = dur;
      } else ev.P1 = ev.R0 != null ? ev.R0 - D.conv.R0 : s.b;
      const mean = (C[s.b] - C[s.a]) / Math.max(1, s.b - s.a);
      let pos = 0;
      for (let t = s.a; t < s.b; t++) if (llr[t] > 0) pos++;
      sg.mean = mean; sg.pos = pos / Math.max(1, s.b - s.a);
    }

    // the same song found twice (a short segment before a long one, sharing its cut into play and P0), or a short one
    // whose sound stops before it starts: dropped
    for (let i = songs.length - 1; i >= 0; i--) {
      const sg = songs[i], len = sg.seg.b - sg.seg.a;
      const bad = len < D.normal[0] && sg.ev.P1 - sg.ev.P0 < D.short[0] / 2;
      const twin = songs.some((o, j) => j !== i && Math.abs(o.ev.P0 - sg.ev.P0) < 3 && o.seg.b - o.seg.a > len);
      if (bad || twin) songs.splice(i, 1);
    }

    if (v) {
      // T0, the track start screen appears: in [cut − 12, cut − 2.5] (without a cut [P0 − 15, P0 − 4.5]) the biggest
      // change of the screen, if it stands out from the window's own (a peak at least t0Min × the window's median: the
      // menu before the track start screen and the screen itself are calm next to that change). (t0Near < 1: the
      // earliest peak at least that share of the biggest instead.) A change caught mid-way shows in the sample before
      // too (t0Back of it): then that's where it began.
      for (const sg of songs) {
        if (sg.scr) continue;
        const { ev, k, idx, cut } = sg;
        const [i0, i1] = cut != null ? samplesIn(times, cut - D.t0Win[0], cut - D.t0Win[1])
          : samplesIn(times, ev.P0 - D.t0WinNoCut[0], ev.P0 - D.t0WinNoCut[1]);
        if (i1 < Math.max(1, i0)) continue;
        const m = median(sc.subarray(Math.max(1, i0), i1 + 1)), pk = [];
        for (let i = Math.max(1, i0); i <= i1; i++) {
          if (sc[i] >= D.t0Min * m && sc[i] > 0 && sc[i] >= sc[i - 1] && (i + 1 >= N || sc[i] >= sc[i + 1])) pk.push(i);
        }
        const big = pk.reduce((x, i) => Math.max(x, sc[i]), 0);
        let bi = pk.find((i) => sc[i] >= D.t0Near * big) ?? -1;
        if (bi < 1) continue;
        if (bi >= 2 && bi - 1 >= i0 && sc[bi - 1] >= D.t0Back * sc[bi] && sc[bi - 1] >= D.t0Min * m) bi--;
        ev.T0 = times[bi]; k.T0 = times[bi - 1]; idx.T0 = bi;
      }
      // the track start screen is the game's own sequence, so it lasts about as long before every song of a recording:
      // with t0Learn songs measured, a T0 that would make it shorter than usual by more than t0Tol (an animation on
      // the screen taken for its start), or none at all, becomes cut − the usual length (k⁻ one sample before it).
      // One that makes it longer is kept: the earlier side is the safe one (a few seconds of menu).
      const lens = songs.filter((sg) => sg.cut != null && sg.ev.T0 != null).map((sg) => sg.cut - sg.ev.T0);
      if (lens.length >= D.t0Learn) {
        const usual = lens.length === 2 ? Math.max(...lens) : median(lens);
        for (const sg of songs) {
          if (sg.cut == null || (sg.ev.T0 != null && sg.cut - sg.ev.T0 >= usual - D.t0Tol)) continue;
          if (sg.cut - usual - D.t0InfPad < 0) { if (sg.ev.T0 != null && sg.cut - sg.ev.T0 < usual - D.t0Tol) sg.ev.T0 = sg.k.T0 = null; continue; }
          sg.ev.T0 = sg.cut - usual; sg.k.T0 = sg.ev.T0 - D.t0InfPad; sg.idx.T0 = null; sg.t0Inferred = true;
        }
      }
      // R1: the first sure screen change after which the look stays away from the result's (the median layout of its
      // first 4 s) for r1Last samples — past near + 15 % of the way to the typical distance — before the next title
      const proto = new Float32Array(L), all = [];
      for (let i = 0; i < N; i += Math.max(1, Math.floor(N / 400))) all.push(i);
      songs.forEach((sg, n) => {
        if (sg.ev.R0 == null || sg.scr) return;
        const [l0, l1] = samplesIn(times, sg.ev.R0 + D.r1Look[0], sg.ev.R0 + D.r1Look[1]);
        if (l1 < l0) return;
        const look = [];
        for (let i = l0; i <= l1; i++) look.push(i);
        for (let j = 0; j < L; j++) {
          const vals = look.map((i) => v.desc[i * L + j]).sort((x, y) => x - y);
          proto[j] = vals[vals.length >> 1];
        }
        const dist = (i) => wd(i, proto, 0);
        const near = median(look.map(dist)), far = median(all.map(dist)), theta = near + D.r1Theta * Math.max(0, far - near);
        const next = songs[n + 1], nextT0 = next ? (next.ev.T0 != null ? next.ev.T0 : next.ev.P0 - D.noT0) : Infinity;
        const [r0, r1] = samplesIn(times, sg.ev.R0 + D.r1Win[0], Math.min(sg.ev.R0 + D.r1Win[1], nextT0 - D.r1Win[2]));
        for (let i = Math.max(1, r0); i <= r1; i++) {
          if (!sureScreen(i, D.r1Sure) && !(i + 1 < N && sureScreen(i + 1, D.r1Sure))) continue;
          let last = 0;
          while (last < D.r1Last && i + last < N && dist(i + last) > theta) last++;
          if (last >= D.r1Last) { sg.ev.R1 = times[i]; sg.k.R1 = times[i - 1]; sg.idx.R1 = i; break; }
        }
        sg.r1Searched = r1 >= r0 ? times[r1] : sg.ev.R0;
      });
    }

    // a short one whose end runs into the next song's start (its 'result' is the next title) isn't a song
    for (let i = songs.length - 2; i >= 0; i--) {
      const sg = songs[i], nx = songs[i + 1], nStart = nx.ev.T0 != null ? nx.ev.T0 : nx.ev.P0 - D.noT0 / 2;
      if (sg.seg.b - sg.seg.a < D.normal[0] && Math.max(sg.ev.P1, sg.ev.R0 ?? -Infinity) > nStart - 2) songs.splice(i, 1);
    }

    // (by the screen's dark stretches alone, the attract mode's dark screens and a login can pass for a play: a play is
    // tapped — the share of the sound's onsets that are high (the hands on the glass) clearly above the recording's
    // usual, as in its most tapped plays. One that isn't, when the plays and the rest are clearly apart, goes)
    if (scr && scr.disp && songs.length >= 2) {
      const col = E.cols.find((c) => c.name === 'hfShare');
      if (col) {
        const mean = (a, b) => { let x = 0, n = 0; for (let t = Math.max(0, Math.floor(a)); t < Math.min(T, Math.ceil(b)); t++) if (Number.isFinite(col.x[t])) { x += col.x[t]; n++; } return n ? x / n : NaN; };
        const hf = songs.map((sg) => mean(sg.cut != null ? sg.cut : sg.seg.a, sg.scr && sg.scr.end != null ? sg.scr.end : sg.seg.b));
        const base = median(Array.from(col.x).filter(Number.isFinite)), sorted = hf.filter(Number.isFinite).sort((x, y) => y - x);
        const top = median(sorted.slice(0, Math.max(1, Math.ceil(sorted.length / 2))));
        if (top - base > D.tapApart) for (let i = songs.length - 1; i >= 0; i--) if (!(hf[i] >= base + D.tapKeep * (top - base))) songs.splice(i, 1);
      }
    }

    // the default clips
    const out = songs.map((sg) => {
      const { ev, k } = sg;
      for (const x of ['T0', 'P0', 'P1', 'R0', 'R1']) {
        if (ev[x] != null && !(ev[x] >= 0 && ev[x] <= dur)) { ev[x] = null; if (x in k) k[x] = null; }
        if (x in k && k[x] != null && !(k[x] >= 0)) k[x] = 0;
      }
      if (ev.P0 == null) ev.P0 = clamp(sg.seg.a, 0, dur);
      if (ev.P1 == null) ev.P1 = clamp(sg.seg.b, ev.P0, dur);
      const p = sg.scr;
      // (by the screen: from just before the title — the last sample before it, less scrPad; to halfway between the
      // result's last sample and the next. Without them: before the cut by the usual title + wipe, after the play by
      // the usual R0 + noR1)
      let start = p ? (ev.T0 != null ? k.T0 - D.scrPad : p.cut != null ? p.cut - D.scrT0[0] : 0)
        : ev.T0 != null ? k.T0 - D.startPad : ev.P0 - D.noT0, end;
      if (p) {
        end = ev.R1 != null ? (k.R1 + ev.R1) / 2 : ev.R0 != null ? ev.R0 + D.noR1 : p.end != null ? p.end + D.scrR0[1] + D.noR1 : dur;
      } else if (ev.R0 != null) {
        if (ev.R1 != null) {
          end = Math.min(k.R1, ev.R0 + D.endCap);
          if (k.R1 >= ev.R0 + D.endMin) end = Math.max(end, ev.R0 + D.endMin);
        }
        else end = ev.R0 + D.noR1;
      } else {
        end = ev.P1 + D.noR0Else;
        if (nov) {
          const m0 = Math.round((ev.P1 + D.noR0[0]) * hz), m1 = Math.round((ev.P1 + D.noR0[1]) * hz);
          for (let m = Math.max(1, m0); m <= Math.min(nov.length - 2, m1); m++) {
            if (nov[m] > strong && nov[m] >= nov[m - 1] && nov[m] >= nov[m + 1]) { end = m / hz - D.noR0Pad; break; }
          }
        }
      }
      const s = sg.seg, flags = [];
      const play = p ? (p.end != null ? p.kEnd : dur) - (p.cut != null ? p.cut : 0) : a ? ev.P1 - ev.P0 : s.b - s.a;
      // (cut off at the start: the sound starts too early for a title before it, or play from the file's first seconds
      // with no title found)
      const cutStart = p ? p.cut == null || (ev.T0 == null && p.cut < D.scrT0[0])
        : ev.P0 < D.t0WinNoCut[1] || (s.a <= D.edge && (v ? ev.T0 == null || k.T0 < 1 : ev.P0 < D.noT0));
      // (cut off at the end: play up to the file's last second, or a result that never leaves before the file ends)
      // (cut off at the end: play up to the file's last seconds, a result that would appear after it ends, or a result
      // that hasn't left when the file ends less than cutEndR1 s after it appeared — later than that, R1 was missed)
      const cutEnd = p ? p.end == null || (ev.R0 == null && p.end + D.scrR0[1] > dur) ||
          (ev.R0 != null && ev.R1 == null && dur - ev.R0 < D.cutEndR1 && (sg.r1Searched == null || sg.r1Searched >= times[N - 1] - 1))
        : s.b >= T - D.edge || (ev.R0 == null && ev.P1 + D.cutEndR0 > dur) ||
        (ev.R0 != null && ev.R1 == null && dur - ev.R0 < D.cutEndR1 &&
          (sg.r1Searched == null || sg.r1Searched >= times[N - 1] - 1));
      if (cutStart) { flags.push('cut-start'); start = 0; }
      if (cutEnd) flags.push('cut-end');
      if (play < D.normal[0] && !cutStart && !cutEnd) flags.push('short');
      if (play >= D.long[0] && play <= D.long[1]) flags.push('long');
      // (freedom mode's quick retries: the ring runs on through every attempt and only the last one reaches the result —
      // a play longer than the longest songs, or twice the ring gone for two samples or more where the picture changes a
      // lot (≥ retryChg × the play's usual change, not in its last 15 s; once is a hand or the camera): marked, for the
      // user to drag the start to the last attempt)
      if (p && scr && scr.byRing && v && p.cut != null && p.end != null) {
        const R = v.ring, [i0, i1] = samplesIn(times, p.cut, p.end - 15), ch = [];
        for (let i = i0; i <= i1; i++) ch.push(v.chg[i]);
        const usual = median(ch);
        let retries = 0;
        for (let i = Math.max(1, i0); i < i1; i++) {
          if (!(R[i] < D.ringOn) || !(R[i - 1] >= D.ringOn) || !(R[i + 1] < D.ringOn)) continue;
          if (Math.max(v.chg[i], v.chg[i + 1]) >= D.retryChg * usual) retries++;
          while (i < i1 && !(R[i + 1] >= D.ringOn)) i++;
        }
        if (retries >= 2 || play > D.long[1] + 5) flags.push('retry');
      }
      let sure = p ? p.known && (ev.T0 != null || cutStart) && (ev.R1 != null || ev.R0 != null || cutEnd)
        : !sg.boost && sg.mean > D.sureLLR && sg.pos >= D.surePos && (!v || sg.cut != null || ev.R0 != null);
      if (flags.includes('short') && (!v || ev.T0 == null || ev.R0 == null)) sure = false;
      if ((cutStart || cutEnd) && play < D.normal[0]) sure = false; // (a few seconds of music at an edge: a preview?)
      // (where the play itself is — the screen's cut into it and its end, else the song's sound — for laying the clean
      // audio under it and reading the screen)
      const where = p ? { cut: p.cut, end: p.end } : a ? { cut: ev.P0, end: ev.P1 } : null;
      const song = { start, end, ev, k, sure, flags, play: where };
      // (a play the ring saw all the way through, as long as a song: a song even when it's the only one — a clip)
      if (p && scr.byRing && sure && p.cut != null && p.end != null && p.end - p.cut >= D.normal[0]) song.ringSure = true;
      if (D.debug) song.dbg = { a: s.a, b: s.b, cut: sg.cut, mean: sg.mean, pos: sg.pos, scr: p || null };
      return song;
    });
    // clamps: inside the file, in order, never overlapping, at least minClip long (a next clip that starts too soon
    // gets pushed back in its turn)
    for (let i = 0; i < out.length; i++) {
      const s = out[i], prev = out[i - 1], next = out[i + 1];
      s.start = clamp(s.start, prev ? prev.end + D.apart : 0, Math.max(0, dur - D.minClip));
      let e = Math.min(s.end, dur);
      if (next) e = Math.min(e, Math.max(next.start, s.start + D.minClip + D.apart) - D.apart);
      s.end = Math.max(e, Math.min(dur, s.start + D.minClip));
      s.start = Math.round(s.start * 1000) / 1000; s.end = Math.min(dur, Math.round(s.end * 1000) / 1000);
    }
    if (out.length < 2) for (const s of out) if (!s.ringSure) s.sure = false;
    for (const s of out) delete s.ringSure;

    // snapping points: picture changes and sure changes of the screen (their k⁻ times), events, strong sound changes
    const snaps = [];
    if (v) {
      const q = quantile(Array.from(v.chg).slice(1), D.snapQ);
      for (let i = 1; i < N; i++) {
        const c = v.chg[i], x = sc[i];
        if (c > q && c >= (v.chg[i - 1] || 0) && c >= (v.chg[i + 1] || 0)) snaps.push(times[i - 1]);
        else if (x >= sc[i - 1] && (i + 1 >= N || x >= sc[i + 1]) && sureScreen(i)) snaps.push(times[i - 1]);
      }
    }
    if (nov) {
      const q = quantile(Array.from(nov).filter((x) => x > 0), D.snapQ), h = hz;
      for (let m = 1; m < nov.length - 1; m++) {
        if (nov[m] <= q) continue;
        let peak = true;
        for (let j = Math.max(0, m - h); j <= Math.min(nov.length - 1, m + h) && peak; j++) if (nov[j] > nov[m]) peak = false;
        if (peak) snaps.push(m / hz);
      }
    }
    for (const s of out) {
      for (const x of [s.ev.T0, s.ev.P0, s.ev.P1, s.ev.R0, s.ev.R1, s.k.T0, s.k.R0, s.k.R1]) if (x != null) snaps.push(x);
    }
    snaps.sort((x, y) => x - y);
    const sn = [];
    for (const x of snaps) {
      const r = Math.min(dur, Math.round(x * 1000) / 1000);
      if (x >= 0 && x <= dur && (!sn.length || r - sn[sn.length - 1] > D.snapDedupe)) sn.push(r);
    }
    const res = { heat, songs: out, snaps: sn, duo: duoOf(f, D) };
    if (D.debug) res.dbg = { llr, sc, chgQ, sureQ, segs, screen: scr ? { cells: scr.cells, plays: scr.plays.length } : null };
    return res;
  }

  // ---------- learning from a drag ----------
  // a dragged start as an offset from the song's T0 (else P0); a dragged end from R1 when it's within ±1.5 s of it,
  // else from R0 (else P1)
  function ruleFrom(song, which, value, opts) {
    const D = Object.assign({}, DEFAULTS, opts || {}), ev = song.ev;
    let ref;
    if (which === 'start') ref = ev.T0 != null ? 'T0' : ev.P0 != null ? 'P0' : null;
    else ref = ev.R1 != null && Math.abs(value - ev.R1) <= D.r1Near ? 'R1' : ev.R0 != null ? 'R0' : ev.P1 != null ? 'P1' : null;
    return ref ? { ref, d: Math.round((value - ev[ref]) * 1000) / 1000 } : { ref: null, d: value };
  }
  // a rule applied to a song with its own events. When it lacks the rule's event, the next one down stands in, the
  // offset converted by the typical gap between them (DEFAULTS.conv): T0 → P0 (T0 ≈ P0 − 8), R1 → R0 (R1 ≈ R0 + 12)
  // → P1 (R0 ≈ P1 + 4). A rule from R0 stops at the song's R1 (the result has left by then). Clamped to bounds, and
  // never shorter than 5 s. A missing rule keeps the song's own edge.
  function place(song, rule, bounds, opts) {
    const D = Object.assign({}, DEFAULTS, opts || {}), ev = song.ev, cv = D.conv;
    const at = (r, chain) => {
      if (!r || !r.ref) return null;
      let i = chain.indexOf(r.ref), off = r.d;
      if (i < 0) return null;
      while (i < chain.length && ev[chain[i]] == null) { off += cv[chain[i]] || 0; i++; }
      return i < chain.length ? ev[chain[i]] + off : null;
    };
    let start = at(rule && rule.s, ['T0', 'P0']), end = at(rule && rule.e, ['R1', 'R0', 'P1']);
    if (start == null) start = song.start;
    if (end == null) end = song.end;
    else if (rule.e.ref === 'R0' && ev.R1 != null) end = Math.min(end, ev.R1);
    const min = bounds && bounds.min != null ? bounds.min : 0, max = bounds && bounds.max != null ? bounds.max : Infinity;
    start = clamp(start, min, max); end = clamp(end, min, max);
    if (end - start < D.minClip) {
      end = Math.min(max, start + D.minClip);
      if (end - start < D.minClip) start = Math.max(min, end - D.minClip);
    }
    return { start: Math.round(start * 1000) / 1000, end: Math.round(end * 1000) / 1000 };
  }

  return { detect, ruleFrom, place, DEFAULTS, _: { evidence, playLLR, segment, novelty, priors } };
})();
(typeof module !== 'undefined' ? module.exports = MaiDetect : (self.MaiDetect = MaiDetect));
