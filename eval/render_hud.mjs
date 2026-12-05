/*
 * render_hud.mjs — 用线上那份 index.ink 生成真机尺寸的视觉预览。
 *
 * 为什么要这么做：布局对不对不能靠读 CSS 猜。这里把 <style> 和 <page> 原样抽出来，
 * 用页面逻辑真实输出的四行文字填进去，按 480x352 渲染成 HTML，
 * 再交给 Chrome 无头截图，逐帧肉眼核对有没有溢出、有没有行被截断。
 *
 * 产物：docs/preview/hud-preview.html（不参与 AIUI 打包）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const INK = path.join(ROOT, 'aiui/pages/index/index.ink');
const OUT_DIR = path.join(ROOT, 'docs/preview');
const OUT_HTML = path.join(OUT_DIR, 'hud-preview.html');
const SIM = path.join(ROOT, 'aiui/pages/index/_sim.mjs');

const ink = fs.readFileSync(INK, 'utf8');

function extract(tag) {
  const open = '<script ' + tag + '>';
  const start = ink.indexOf(open);
  const bodyStart = start + open.length;
  const end = ink.indexOf('</script>', bodyStart);
  return ink.slice(bodyStart, end);
}

const style = ink.slice(ink.indexOf('<style>') + 7, ink.indexOf('</style>')).trim();

// 真实跑页面逻辑拿状态
const setup = extract('setup').replace(
  /import\s*\{\s*enhanceOpener\s*\}\s*from\s*'\.\.\/\.\.\/lib\/enhance\.js';?/,
  'const enhanceOpener = async () => null;'
);
fs.writeFileSync(SIM, setup, 'utf8');
const mod = await import(pathToFileURL(SIM).href + '?t=' + Date.now());
fs.unlinkSync(SIM);

function run(text, taps) {
  const logic = mod.default;
  const page = Object.assign({}, logic);
  page.data = JSON.parse(JSON.stringify(logic.data));
  page.setData = function (patch) { Object.assign(page.data, patch); };
  page.onLoad({ text: text });
  // taps 用来模拟镜腿轻触；每次先把 lastTap 归零绕过 650ms 防抖
  for (let i = 0; i < (taps || 0); i += 1) {
    page._lastTap = 0;
    page.onTap();
  }
  return page.data.state;
}

const scenes = [
  { key: 'standby', label: '待机', text: '' },
  { key: 'nearby', label: '临场候选', text: '这人是谁' },
  { key: 'next', label: '轻触换到第二位', text: '这人是谁', taps: 1 },
  { key: 'last', label: '最后一位候选', text: '这人是谁', taps: 4 },
  { key: 'find', label: '找人命中', text: '去深圳找个会前端开发的朋友' },
  { key: 'recall', label: '认人命中', text: '查小静' },
  { key: 'blank', label: '都没对上', text: '这人是谁', taps: 5 },
  { key: 'miss', label: '未命中', text: '帮我找个会开飞机的' },
];

// 把 <page> 模板转成 HTML：{{state.x}} → 值，去掉 ink:if
function renderFrame(state) {
  return (
    '<view class="screen">' +
    '<view class="top">' +
    '<text class="mark">档案眼 / ARCHIVE</text>' +
    '<text class="code">' + esc(state.code) + '</text>' +
    '</view>' +
    '<view class="rule"></view>' +
    '<view class="lines">' +
    state.lines.map(function (l, i) {
      return '<text class="line l' + (i + 1) + '">' + esc(l) + '</text>';
    }).join('') +
    '</view>' +
    '<view class="footer">' +
    '<text class="dot">' + esc(state.footer) + '</text>' +
    '<text class="time">' + esc(state.time) + '</text>' +
    '</view>' +
    '</view>'
  );
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c];
  });
}

function measure(state) {
  // 按各行的真实字号估算（16 / 12 / 14 / 14），用于提前发现超宽
  const sizes = [16, 12, 14, 14];
  return state.lines.map(function (l, i) {
    return Math.round(String(l).length * sizes[i]);
  });
}

const frames = scenes.map(function (s) {
  const state = run(s.text, s.taps);
  return { label: s.label, state: state, widths: measure(state) };
});

const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>档案眼 · 真机尺寸预览 480x352</title>
<style>
  body { margin:0; background:#111; color:#888; font-family:-apple-system,"Segoe UI",sans-serif; padding:24px; }
  h1 { font-size:14px; font-weight:500; color:#ccc; margin:0 0 4px; letter-spacing:.5px; }
  .note { font-size:11px; color:#666; margin:0 0 20px; line-height:1.7; }
  .grid { display:flex; flex-wrap:wrap; gap:20px; }
  .unit { }
  .cap { font-size:11px; color:#777; margin-bottom:6px; display:flex; justify-content:space-between; }
  .cap b { color:#4ade80; font-weight:500; }
  .w { font-size:10px; color:#555; }
  /* ---- 以下为 index.ink 原样样式，仅把 view/text 换成块级等价 ---- */
  .device { width:480px; height:352px; overflow:hidden; background:
     repeating-conic-gradient(#1a1a1a 0% 25%, #222 0% 50%) 50%/24px 24px; }
  /* 用类型选择器做默认块级复位，特异性低于任何 class 规则，
     避免把 .lines 的 display:flex 覆盖掉（这是预览器自身的坑，不是页面样式） */
  view, text { display:block; }
${style.replace(/\.screen\s*\{/, '.device .screen {')}
  .device .screen { border:1px solid #333; }
</style></head><body>
<h1>档案眼 · 真机尺寸预览</h1>
<p class="note">画布 480×352 px，安全区内缩 水平 16 / 垂直 12，主绿 #40FF5E。
下方各帧由 index.ink 的真实样式与真实页面逻辑输出生成，斜纹格代表真实环境（透明区会透出）。</p>
<div class="grid">
${frames.map(function (f) {
  return '  <div class="unit"><div class="cap"><span>' + f.label + ' · ' + f.state.phase +
    '</span><b>' + f.state.footer.replace('● ', '') + '</b></div>' +
    '<div class="device">' + renderFrame(f.state) + '</div>' +
    '<div class="w">行宽估算(px)：' + f.widths.join(' / ') + '　可用 448</div></div>';
}).join('\n')}
</div>
</body></html>`;

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT_HTML, html, 'utf8');

console.log('=== 各态渲染数据 ===');
for (const f of frames) {
  console.log('  [' + f.label + '] phase=' + f.state.phase + ' 行宽=' + f.widths.join(','));
  f.state.lines.forEach(function (l) { if (l) console.log('       ' + l); });
  const over = f.widths.filter(function (w) { return w > 448; });
  if (over.length) console.log('      !! 超宽行：' + over.join(','));
}
console.log('\n输出：' + OUT_HTML);
