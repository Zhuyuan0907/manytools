/* ZhuyuanTools: every tool once, in the home page's order — read by the home page (home.js), each tool page's 其他工具
   line (tools-nav.js) and the server (its /photo description and its start-up checks). Works as a plain script
   (window.ZT) and as a Node module.
   A new tool: its folder (its page loads /shared/tools.js before /shared/tools-nav.js), an entry here, its card in
   home/index.html, MOUNTS and FIELDS in server/server.js (the server warns at start-up about anything missing), a
   chooser button if a dropped file should be offered to it. */
(function (root) {
  'use strict';
  // the home page's groups, by the file a visitor has; photo: also in the 拍攝 view (/photo)
  var GROUPS = [
    { id: 'video', label: '影片' }, { id: 'edit', label: '剪輯' }, { id: 'pdf', label: 'PDF' }, { id: 'face', label: '頭貼' },
    { id: 'image', label: '圖片', photo: true }, { id: 'shoot', label: '攝影', photo: true },
  ];
  // takes: the kinds of file a drop on its card accepts (and what keeps it lit while files are dragged over the page) ·
  // desk: not on phones (a finger on a small screen can't really use it) · count: which number on the home page it
  // adds to · added: its first day (a 「新」 badge for NEW_DAYS)
  var TOOLS = [
    // (the one tool on this server's side: YouTube and Spotify for anyone, other sites on this network; it counts its own)
    { id: 'download', name: '影音下載', group: 'video', path: '/download', local: '../dltools/index.html', takes: [], added: '2026-12-07' },
    { id: 'video', name: '影片碼率壓縮', group: 'video', path: '/video', local: '../videotools/index.html', takes: ['video'], count: 'video' },
    { id: 'convert', name: '影片轉檔', group: 'video', path: '/convert', local: '../convtools/index.html', takes: ['video'], count: 'video', added: '2026-11-13' },
    { id: 'cut', name: '影片剪輯', group: 'edit', path: '/cut', local: '../cuttools/index.html', takes: ['video', 'image'], count: 'video', desk: true, added: '2026-11-13' },
    // (maimai on a phone: its own guided flow since v8 — on the home page, though a file dropped there isn't handed to it)
    { id: 'maimai', name: 'maimai 剪輯', group: 'edit', path: '/maimai', local: '../maimaitools/index.html', takes: ['video'], count: 'video', added: '2026-12-06' },
    { id: 'pdf', name: 'PDF 壓縮・拆分', group: 'pdf', path: '/pdf', local: '../pdftools/local/index.html', takes: ['pdf'], count: 'pdf' },
    { id: 'watermark', name: 'PDF 浮水印', group: 'pdf', path: '/watermark', local: '../watermarktools/index.html', takes: ['pdf'], count: 'pdf' },
    { id: 'avatar', name: 'Gravatar 頭貼查詢', group: 'face', path: '/avatar', local: '../avatartools/index.html', takes: [], count: 'avatar' },
    { id: 'crop', name: '頭貼裁切', group: 'face', path: '/crop', local: '../croptools/index.html', takes: ['image'], count: 'avatar' },
    { id: 'format', name: '圖片轉檔', group: 'image', path: '/format', local: '../formattools/index.html', takes: ['image'], count: 'photo', added: '2026-11-13' },
    { id: 'image', name: '圖片壓縮', group: 'image', path: '/image', local: '../imagetools/index.html', takes: ['image'], count: 'photo' },
    { id: 'pick', name: '照片挑選', group: 'shoot', path: '/pick', local: '../picktools/index.html', takes: ['image', 'zip'], count: 'photo', desk: true, added: '2026-10-28' },
    // (no count: a rename is a whole folder, sidecars included — not 張照片)
    { id: 'rename', name: '照片改名稱', group: 'shoot', path: '/rename', local: '../renametools/index.html', takes: ['image', 'raw', 'video', 'other'], added: '2026-10-28' },
    { id: 'exif', name: '照片參數查看', group: 'shoot', path: '/exif', local: '../exiftools/index.html', takes: ['image', 'raw'], count: 'photo' },
  ];
  // the kinds of file, by extension (the home page's drop routing, its file picker)
  var EXT = {
    video: ['mp4', 'mov', 'm4v', 'mts', 'm2ts', 'ts', 'mkv', 'webm', 'mxf'],
    pdf: ['pdf'],
    image: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'bmp', 'heic', 'heif', 'hif'],
    raw: ['cr3', 'cr2', 'crw', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'raf', 'orf', 'ori', 'rw2', 'rwl', 'dng', 'pef', 'ptx', 'srw', '3fr', 'fff', 'iiq', 'erf', 'kdc', 'dcr', 'mef', 'mos', 'mrw', 'x3f', 'gpr'],
    zip: ['zip'],
  };
  // a phone: the desk tools aren't offered there (the home page's CSS and JS; /pick's ON_PHONE is the same test)
  var PHONE = '(pointer: coarse) and (max-width: 600px), (pointer: coarse) and (orientation: landscape) and (max-height: 500px)';
  var api = { GROUPS: GROUPS, TOOLS: TOOLS, EXT: EXT, PHONE: PHONE, NEW_DAYS: 21, byId: {} };
  TOOLS.forEach(function (t) { api.byId[t.id] = t; });
  if (typeof module === 'object' && module.exports) module.exports = api; else root.ZT = api;
})(this);
