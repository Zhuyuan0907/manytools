// The home page's two looks side by side: node server/looks.js [file]   (what server.js counts under /api/look)
'use strict';
const fs = require('fs'), path = require('path');
const file = process.argv[2] || path.join(__dirname, 'data', 'stats-looks.json');
let d;
try { d = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { console.log('還沒有人打開過，或還沒開始計數。'); process.exit(); }
const NAMES = { box: 'A 工具箱', duck: 'C 鴨子' }, HOW = { first: '第一次來（隨機分到）', flip: '按 F5 換到這版', back: '之後再來' };
const of = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '-');
const pad = (s, w) => s + ' '.repeat(Math.max(1, w - [...s].reduce((n, c) => n + (c > '\u2e7f' ? 2 : 1), 0)));
console.log(`從 ${d.since} 開始\n`);
for (const how of Object.keys(HOW)) {
  console.log(HOW[how]);
  console.log('  ' + ['', '打開', '點進工具', '10 秒內就點', '帶著檔案'].map((x) => pad(x, 14)).join(''));
  for (const look of ['box', 'duck']) {
    const n = (d[look] || {})[how] || { open: 0, go: 0, quick: 0, file: 0 };
    console.log('  ' + [NAMES[look], `${n.open}`, `${n.go} (${of(n.go, n.open)})`, `${n.quick} (${of(n.quick, n.open)})`, `${n.file} (${of(n.file, n.open)})`].map((x) => pad(x, 14)).join(''));
  }
  console.log('');
}
const few = Math.min(...['box', 'duck'].map((l) => ((d[l] || {}).first || { open: 0 }).open));
if (few < 100) console.log(`（第一次來的人還太少，兩版各要大約 100 個才看得出差別，現在最少的一版是 ${few} 個）`);
