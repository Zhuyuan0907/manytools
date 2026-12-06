/* maimai 剪輯: each song cut out of one arcade recording into its own MP4, here off the page so the page stays free.
   With a fade (0.5 or 1 s) every frame is decoded, drawn over black — the first and the last frame fully black, the
   picture rising from it and sinking back into it — and encoded again as H.264 at a fixed bit rate (a portrait
   phone's rotation drawn into the picture, the short side made at most maxShort); the sound ramped up and down on a
   smooth curve (no click) and encoded as AAC, 48 kHz stereo (Mediabunny's WebAssembly encoder where the browser has
   none: Firefox, Chrome on Linux). Without a fade the packets are copied as they are, from the key frame at or before
   the start: seconds per song, nothing lost, HDR and rotation kept. An HDR recording's picture to stay HDR (keepHdr) is
   copied so too, only its sound faded: a browser hands a page HDR frames it can pass on but not change — drawn, to be
   faded, they become SDR. Reading and writing: Mediabunny, one Input for every song of a file. Only the recording's
   date goes into the files, never the phone's location.
   Each song is written where the page says: the file it chose (Chrome, Edge), else the browser's private files
   (OPFS, folder 'maimai-out'), else memory; it never leaves the computer.
   page → { file, jobs: [{ id, start, end, name, handle? }], opts: { fade, maxShort, keepHdr } } · { cancel: true }
          · { clean: true } (every song in the private files) · { clean: [entry…] } (just those)
   → page { type: 'progress', id, p }
          · { type: 'done', id, size, seconds, start, took, where, copied, hdr, file?, entry? }
          · { type: 'error', id, message, canceled } · { type: 'end' } (after the last job) · { type: 'cleaned' }
   (seconds: the song's length in the file; start: where it really starts — the key frame when copied; took: seconds
   spent; where: 'handle', 'disk' or 'memory'; copied: its picture copied; hdr: it is HDR (copied from an HDR
   recording); file: a File when no handle was given; entry: its name in the private files when it's there. Jobs
   skipped after a cancel get an 'error' with canceled: true.) */
importScripts('/video/lib/mediabunny.min.js');
(() => {
  'use strict';
  const MB = self.Mediabunny;
  const DIR = 'maimai-out';
  const IS_FIREFOX = /firefox/i.test(navigator.userAgent);
  // video bit rate by the output's short side: [≤ 30 fps, more]
  const BITRATE = { 720: [6e6, 9e6], 1080: [10e6, 16e6], 1440: [20e6, 30e6], 2160: [45e6, 68e6] };
  const SOUND = { numberOfChannels: 2, sampleRate: 48000, bitrate: 192e3 };
  const NO_DECODE = '這個瀏覽器解不開這支影片的畫面', NO_ENCODE = '這個瀏覽器不能編碼 H.264';
  const post = (m) => self.postMessage(m);
  let src = null, conv = null, chain = Promise.resolve(), received = 0, canceledTo = 0, serial = 0;

  // a frame rate the encoder should be told (the nearest standard one when close; never above 60)
  function snapFps(f) {
    if (!(f > 0)) return 30;
    let best = 0;
    for (const n of [23.976, 24, 25, 29.97, 30, 50, 59.94, 60]) {
      if (Math.abs(f - n) < 0.05 && (!best || Math.abs(f - n) < Math.abs(f - best))) best = n;
    }
    return Math.min(60, best || Math.round(f * 100) / 100);
  }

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

  // ---------- the recording: opened once for all its songs ----------
  const keyOf = (f) => `${f.name}|${f.size}|${f.lastModified}`;
  async function open(file) {
    if (!(file instanceof Blob)) throw new Error('沒有收到影片檔');
    if (src && src.key === keyOf(file)) return src;
    if (src) { try { src.input.dispose(); } catch {} src = null; }
    const input = new MB.Input({ source: new MB.BlobSource(file), formats: MB.ALL_FORMATS });
    const v = await input.getPrimaryVideoTrack();
    if (!v) { input.dispose(); throw new Error('這個檔案裡沒有影片畫面'); }
    const fr = await v.computeFrameRateMetrics().catch(() => null);
    src = {
      key: keyOf(file), input, v, size: file.size, duration: await input.computeDuration(),
      w: await v.getDisplayWidth(), h: await v.getDisplayHeight(), canDecode: await v.canDecode().catch(() => false),
      fps: snapFps(fr && fr.bestGuessFrameRate), hdr: await v.hasHighDynamicRange().catch(() => false),
    };
    return src;
  }
  // the sound: the primary track among those this browser can decode (fade) or MP4 can hold (copy), else the primary
  async function soundOf(s, fade) {
    const mp4 = new MB.Mp4OutputFormat().getSupportedAudioCodecs();
    const ok = fade ? (t) => t.canDecode().catch(() => false) : async (t) => mp4.includes(await t.getCodec());
    return (await s.input.getPrimaryAudioTrack({ filter: ok })) || s.input.getPrimaryAudioTrack();
  }

  // ---------- the fades ----------
  // the picture: every frame drawn over black (one colour path for all of them), its opacity rising over the first
  // F seconds from a fully black first frame and falling over the last F to a fully black last frame
  function fadeVideo(D, F) {
    let cv = null, g = null;
    return (sample) => {
      const t0 = sample.timestamp, t1 = t0 + sample.duration;
      const a = Math.min(1, Math.max(0, t0 / F), Math.max(0, (D - t1) / F));
      const w = sample.displayWidth, h = sample.displayHeight; // upright and resized already
      if (!cv || cv.width !== w || cv.height !== h) {
        cv = new OffscreenCanvas(w, h);
        g = cv.getContext('2d', { alpha: IS_FIREFOX }); // (as Mediabunny does: Firefox glitches with opaque canvases)
      }
      // the frame, then black over it at 1 − a (WebKit ignores globalAlpha when it draws a video frame)
      if (a > 0) sample.draw(g, 0, 0, w, h);
      if (a < 1) { g.globalAlpha = 1 - a; g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.globalAlpha = 1; }
      return cv; // (Mediabunny takes a snapshot with the sample's timestamp and duration)
    };
  }
  // the sound: a smoothstep gain over the first and the last F seconds (samples arrive trimmed, timed 0…D). The
  // samples are laid end to end unless 50 ms or more apart: some cameras (a dashcam) stamp their sound on the video's
  // 1/30 s grid, and Firefox and WebKit pass those stamps on — steps back, which the MP4 writer refuses
  function fadeAudio(D, F) {
    const curve = (x) => x * x * (3 - 2 * x);
    let next = 0;
    return (s) => {
      const n = s.numberOfFrames, ch = s.numberOfChannels, sr = s.sampleRate;
      if (!n) return null;
      let t0 = s.timestamp;
      if (t0 + n / sr <= next - 0.05) return null; // (all of it out already)
      if (t0 < next || t0 - next < 0.05) t0 = next;
      next = t0 + n / sr;
      const edge = t0 < F || next > D - F;
      if (!edge && s.format === 'f32-planar') { // (one sample format for the whole stream)
        if (t0 !== s.timestamp) s.setTimestamp(t0);
        return s;
      }
      const out = new Float32Array(n * ch);
      for (let c = 0; c < ch; c++) {
        const p = out.subarray(c * n, (c + 1) * n);
        s.copyTo(p, { planeIndex: c, format: 'f32-planar' });
        if (edge) {
          for (let i = 0; i < n; i++) {
            const t = t0 + i / sr, x = Math.min(1, Math.max(0, t / F), Math.max(0, (D - t) / F));
            if (x < 1) p[i] *= curve(x);
          }
        }
      }
      return new MB.AudioSample({ data: out, format: 'f32-planar', numberOfChannels: ch, sampleRate: sr, timestamp: t0 });
    };
  }

  // ---------- where a song goes ----------
  // A write that fails stops the song (the stream itself never errs: Mediabunny would close an errored stream, which
  // throws where nobody catches it); while the file is being finished it can't be canceled, so it's checked after.
  function failed(sink, e) {
    sink.failed = e || true;
    if (conv) conv.cancel().catch(() => {});
  }
  // the file the page chose: written through its writable, committed only when the song is complete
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
    if (room && room.quota - room.usage < bytes) throw new Error('no room'); // (Firefox tells; Chrome's Incognito: 10 GB)
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(DIR, { create: true });
    const fh = await dir.getFileHandle(name, { create: true });
    let h;
    try { h = await fh.createSyncAccessHandle(); } catch (e) { try { await dir.removeEntry(name); } catch {} throw e; }
    let open = true;
    const shut = async () => { if (open) { open = false; await h.flush(); await h.close(); } };
    const sink = {
      where: 'disk', disk: true, failed: false, fastStart: false, entry: name,
      // (a write that doesn't fit — Chrome returns a wrong count, Firefox a short one: the song is made in memory)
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
  function inMemory() {
    const target = new MB.BufferTarget();
    return {
      where: 'memory', target, fastStart: 'in-memory',
      done: async () => ({ size: target.buffer.byteLength, file: new Blob([target.buffer]) }),
      drop: async () => {},
    };
  }

  // ---------- one song ----------
  // the output's short side and video bit rate (fade mode)
  function sizeOf(s, maxShort) {
    const short = Math.min(s.w, s.h), outShort = maxShort > 0 ? Math.min(short, maxShort) : short;
    const tier = [2160, 1440, 1080, 720].find((x) => outShort >= x) || 720;
    return { short, outShort, bitrate: BITRATE[tier][s.fps > 31 ? 1 : 0] };
  }
  class Canceled extends Error { constructor() { super('已取消'); this.canceled = true; } }
  async function convert(s, job, start, end, fade, copy, maxShort, sink, halted) {
    const D = end - start, F = Math.min(fade, D / 2);
    const sound = await soundOf(s, fade > 0);
    let video = {}, audio = {}; // copy: the packets as they are
    if (fade > 0 && !copy) {
      const { short, outShort, bitrate } = sizeOf(s, maxShort);
      // smaller: by the short side, Mediabunny keeps the shape (even numbers); the same size: made even if it isn't
      const size = outShort < short ? (s.w < s.h ? { width: outShort } : { height: outShort })
        : s.w % 2 || s.h % 2 ? { width: s.w - (s.w % 2), height: s.h - (s.h % 2) } : {};
      video = {
        codec: 'avc', ...size, frameRate: s.fps, keyFrameInterval: 2,
        quality: new MB.Quality({ bitrate }), process: fadeVideo(D, F),
      };
    }
    if (fade > 0) {
      // a sound this browser can't decode (Safari before 26) is copied as it is, without the fade
      if (sound && (await sound.canDecode().catch(() => false))) {
        audio = { numberOfChannels: 2, sampleRate: 48000, quality: new MB.Quality({ bitrate: 192e3 }),
          process: fadeAudio(D, F) };
        if (await aacReady()) audio.codec = 'aac'; // (else whatever MP4 takes that this browser can encode)
      }
    }
    const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: sink.fastStart }), target: sink.target });
    const c = await MB.Conversion.init({
      input: s.input, output, trim: { start, end }, showWarnings: false,
      tags: (t) => (t.date ? { date: t.date } : {}), // (drops the rest: a phone's location, its model…)
      video: (t) => (t === s.v ? video : { discard: true }),
      audio: (t) => (t === sound ? audio : { discard: true }),
    });
    if (!c.isValid || !c.utilizedTracks.some((t) => t.isVideoTrack())) {
      const r = c.discardedTracks.find((x) => x.track === s.v);
      const why = r && r.reason;
      throw new Error(why === 'undecodable_source_codec' ? NO_DECODE : why === 'no_encodable_target_codec' ? NO_ENCODE
        : `這段影片沒辦法輸出（${c.discardedTracks.map((x) => `${x.track.type}: ${x.reason}`).join(', ') || '?'}）`);
    }
    conv = c;
    if (halted()) { await c.cancel().catch(() => {}); throw new Canceled(); }
    let shown = 0;
    c.onProgress = (p) => {
      const now = performance.now();
      if (now - shown >= 100) { shown = now; post({ type: 'progress', id: job.id, p }); }
    };
    await c.execute();
    if (sink.failed) throw new Error('write failed');
  }
  async function one(s, job, fade, maxShort, keepHdr, halted) {
    const t0 = performance.now();
    const copy = !(fade > 0) || (keepHdr && s.hdr); // the picture's packets copied
    let start = Math.max(0, +job.start || 0);
    const end = Math.min(s.duration, +job.end);
    if (!(end - start >= 0.1)) throw new Error('這段太短了');
    if (!copy && !s.canDecode) throw new Error(NO_DECODE);
    if (copy) {
      // a copy starts on a key frame: the one at or before the start
      const ps = new MB.EncodedPacketSink(s.v);
      const k = (await ps.getKeyPacket(start, { verifyKeyPackets: true }))
        || (await ps.getFirstKeyPacket({ verifyKeyPackets: true }));
      if (k) start = Math.max(0, k.timestamp);
    }
    // (decoding, from 30 ms at the earliest: an iPhone's first AAC packets are stamped before 0, and WebKit's decoder,
    // given one of those first, never answers; a copied key frame at 0 is then written 30 ms before the start)
    if (fade > 0) start = Math.max(0.03, start);
    if (!(end - start >= 0.1)) throw new Error('這段太短了');
    post({ type: 'progress', id: job.id, p: 0 });
    const run = (sink) => convert(s, job, start, end, fade, copy, maxShort, sink, halted);
    let sink = null;
    if (job.handle) sink = await toHandle(job.handle);
    else {
      const safe = String(job.name || 'song.mp4').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(-120);
      // (about how big it gets: the bit rate at most, or the file's own rate when copied)
      const bytes = 1.1 * (end - start) * (copy ? s.size / s.duration : (sizeOf(s, maxShort).bitrate + 192e3) / 8);
      try { sink = await toDisk(`${Date.now().toString(36)}-${++serial}-${safe}`, bytes); } catch { sink = inMemory(); }
    }
    try {
      try { await run(sink); }
      catch (e) {
        if (halted() || !sink.failed) throw e;
        if (!sink.disk) throw new Error(`存不進選的檔案（${(sink.failed && sink.failed.message) || '寫入失敗'}）`);
        // no room in the private files (a private window has little): again, in memory
        await sink.drop();
        sink = inMemory();
        await run(sink);
      }
      const r = await sink.done();
      const out = { type: 'done', id: job.id, size: r.size, seconds: end - start, start,
        took: (performance.now() - t0) / 1000, where: sink.where, copied: copy, hdr: copy && s.hdr };
      if (sink.entry) out.entry = sink.entry;
      if (r.file) out.file = new File([r.file], job.name || 'song.mp4', { type: 'video/mp4' });
      post(out);
    } catch (e) {
      await sink.drop();
      throw e;
    } finally {
      conv = null;
    }
  }

  // ---------- the messages ----------
  async function run(d, n) {
    const halted = () => n <= canceledTo;
    const o = d.opts || {};
    const fade = o.fade == null ? 0.5 : Math.max(0, +o.fade || 0);
    const maxShort = o.maxShort == null ? 1080 : Math.max(0, +o.maxShort || 0), keepHdr = !!o.keepHdr;
    let s = null, bad = null;
    try { s = await open(d.file); } catch (e) { bad = e; }
    for (const job of d.jobs) {
      if (halted()) { post({ type: 'error', id: job.id, message: '已取消', canceled: true }); continue; }
      try {
        if (bad) throw bad;
        await one(s, job, fade, maxShort, keepHdr, halted);
      } catch (e) {
        const canceled = halted() || !!(e && e.canceled)
          || (MB.ConversionCanceledError && e instanceof MB.ConversionCanceledError);
        post({ type: 'error', id: job.id, message: canceled ? '已取消' : String((e && e.message) || e), canceled });
      }
    }
    post({ type: 'end' });
  }
  async function clean(names) {
    try {
      const root = await navigator.storage.getDirectory();
      if (names) {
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
      return;
    }
    if (d.clean) chain = chain.then(() => clean(Array.isArray(d.clean) ? d.clean : null));
    else if (Array.isArray(d.jobs)) { const n = ++received; chain = chain.then(() => run(d, n)); }
    chain = chain.catch((err) => post({ type: 'error', id: null, message: String((err && err.message) || err),
      canceled: false }));
  };
})();
