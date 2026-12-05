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
  { key: 'standby', label: '等待语音查询', text: '' },
  { key: 'demo-dial', label: '模拟呼叫', text: '模拟拨打林一帆' },
  { key: 'demo-connect', label: '模拟接通', text: '模拟拨打林一帆', taps: 1 },
  { key: 'demo-end', label: '模拟挂断', text: '模拟拨打林一帆', taps: 2 },
  { key: 'nearby', label: '临场候选', text: '看档案候选' },
  { key: 'next', label: '轻触换到第二位', text: '看档案候选', taps: 1 },
  { key: 'last', label: '最后一位候选', text: '看档案候选', taps: 4 },
  { key: 'find', label: '找人命中', text: '去深圳找个会前端开发的朋友' },
  { key: 'find-next', label: '轻触对比第二位人选', text: '去深圳找个会前端开发的朋友', taps: 1 },
  { key: 'recall', label: '认人命中', text: '查小静' },
  { key: 'opener', label: '直接打开场白', text: '给句开场白' },
  { key: 'help-pending', label: '别人托我的事', text: '我记得有人托我改东西，但想不起是哪件' },
  { key: 'help-done', label: '我帮过林一帆的事', text: '我上次帮林一帆做了什么' },
  { key: 'blank', label: '都没对上', text: '看档案候选', taps: 5 },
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
  return { key: s.key, label: s.label, state: state, widths: measure(state) };
});

const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>档案眼 · 真机尺寸预览 480x352</title>
<style>
  body { margin:0; background:#111; color:#888; font-family:-apple-system,"Segoe UI",sans-serif; padding:24px; }
  h1 { font-size:14px; font-weight:500; color:#ccc; margin:0 0 4px; letter-spacing:.5px; }
  .note { font-size:11px; color:#666; margin:0 0 20px; line-height:1.7; }
  .grid { display:flex; flex-wrap:wrap; gap:20px; }
  .grid[hidden], .stage[hidden] { display:none; }
  .stage { display:grid; justify-items:center; gap:12px; }
  .stage .device { width:min(480px, 100%); aspect-ratio:480 / 352; height:auto; }
  .recording h1, .recording .controls, .recording .stage > button { display:none; }
  .recording { margin:0; padding:0; background:#000; }
  .recording .stage { min-height:calc(100vh - 34px); align-content:center; }
  .recording .stage .device { width:min(96vw, 480px); }
  .recording .note { margin:0; padding:10px; text-align:center; }
  .controls { display:flex; flex-wrap:wrap; justify-content:center; gap:8px; }
  button { font:inherit; color:#ccc; border:1px solid #555; background:#181818; padding:8px 12px; cursor:pointer; }
  button[aria-pressed="true"] { color:#40FF5E; border-color:#40FF5E; }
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
<h1>档案眼 · 眼镜画面预览</h1>
<p class="note" id="preview-note">浏览器预览 · ← / → 切换演示画面</p>
<section class="stage" id="stage" hidden>
  <div class="device" id="screen"></div>
  <div class="controls" id="controls"></div>
  <button id="show-all">查看全部画面</button>
  <button id="record">录屏模式</button>
</section>
<div class="grid" id="frames">
${frames.map(function (f) {
  return '  <div class="unit" data-scene="' + f.key + '"><div class="cap"><span>' + f.label + ' · ' + f.state.phase +
    '</span><b>' + f.state.footer.replace('● ', '') + '</b></div>' +
    '<div class="device">' + renderFrame(f.state) + '</div>' +
    '<div class="w">行宽估算(px)：' + f.widths.join(' / ') + '　可用 448</div></div>';
}).join('\n')}
</div>
<script>
const sequence = [
  ['standby', '等待查询'], ['find', '我想找深圳做前端的'], ['find-next', '轻触换人'],
  ['demo-dial', '模拟呼叫'], ['demo-connect', '模拟接通'], ['demo-end', '模拟挂断'],
  ['help-pending', '别人托我的事'], ['help-done', '我帮过的事'],
  ['recall', '查小静'], ['opener', '给句开场白'], ['miss', '找会开飞机的']
];
const stage = document.getElementById('stage');
const frames = document.getElementById('frames');
const screen = document.getElementById('screen');
const previewNote = document.getElementById('preview-note');
let current = 0;
const buttons = sequence.map(([key, label], index) => {
  const button = document.createElement('button');
  button.textContent = label;
  button.addEventListener('click', () => show(index));
  document.getElementById('controls').append(button);
  return button;
});
function show(index) {
  current = Math.max(0, Math.min(sequence.length - 1, index));
  const scene = frames.querySelector('[data-scene="' + sequence[current][0] + '"] .screen');
  screen.replaceChildren(scene.cloneNode(true));
  buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(current === i)));
}
document.getElementById('show-all').addEventListener('click', (event) => {
  frames.hidden = !frames.hidden;
  event.currentTarget.textContent = frames.hidden ? '查看全部画面' : '收起全部画面';
});
function setRecording(enabled) {
  document.body.classList.toggle('recording', enabled);
  frames.hidden = true;
  document.getElementById('show-all').textContent = '查看全部画面';
  previewNote.textContent = enabled ? 'HUD 浏览器预览' : '浏览器预览 · ← / → 切换演示画面';
}
document.getElementById('record').addEventListener('click', () => setRecording(true));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && document.body.classList.contains('recording')) {
    setRecording(false);
    document.getElementById('record').focus();
    return;
  }
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  show(current + (event.key === 'ArrowRight' ? 1 : -1));
});
show(0);
stage.hidden = false;
frames.hidden = true;
</script>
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
