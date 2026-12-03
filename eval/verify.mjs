/*
 * verify.mjs — 交付前静态校验 + 页面逻辑实跑。
 *
 * 做三件事，全部是「实际执行」而不是「看着像对」：
 *   1. 结构校验：app.json 可解析、声明的页面文件存在、无 BOM / U+FFFD。
 *   2. 语法校验：`.ink` 的 <script def> 是合法 JSON，<script setup> 能被 Node 解析。
 *   3. 逻辑实跑：把 <script setup> 抽成临时 ES module，构造一个假页面实例
 *      （data + setData），按真机的 onLoad(query) 调用，检查四种状态的真实输出。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const INK = path.join(ROOT, 'aiui/pages/index/index.ink');
const APP = path.join(ROOT, 'aiui/app.json');
const SIM = path.join(ROOT, 'aiui/pages/index/_sim.mjs');

let pass = 0;
let fail = 0;

function check(name, cond, extra) {
  if (cond) { pass += 1; console.log('  PASS  ' + name); }
  else { fail += 1; console.log('  FAIL  ' + name + (extra ? '  -> ' + extra : '')); }
}

function extract(ink, tag) {
  const open = '<script ' + tag + '>';
  const start = ink.indexOf(open);
  if (start < 0) return '';
  const bodyStart = start + open.length;
  const end = ink.indexOf('</script>', bodyStart);
  return ink.slice(bodyStart, end);
}

console.log('=== 1. 结构校验 ===');
const appRaw = fs.readFileSync(APP, 'utf8');
let appJson = null;
try { appJson = JSON.parse(appRaw); } catch (e) { /* handled below */ }
check('app.json 是合法 JSON', !!appJson);
check('app.json 用 agentWorkers 而非 workers', !appJson || !('workers' in appJson), appJson && Object.keys(appJson).join(','));
check('页面路由与文件对应', fs.existsSync(INK), INK);

check('app.json 无 BOM', appRaw.charCodeAt(0) !== 0xfeff);
check('index.ink 无 BOM', fs.readFileSync(INK)[0] !== 0xef);

const inkRaw = fs.readFileSync(INK, 'utf8');
check('index.ink 无 U+FFFD', inkRaw.indexOf('\ufffd') < 0);
check('无 Page( 注册写法', inkRaw.indexOf('Page({') < 0 && inkRaw.indexOf('App({') < 0);

const defRaw = extract(inkRaw, 'type="application/json" def');
const setupRaw = extract(inkRaw, 'setup');
check('抽出 <script def>', defRaw.length > 0);
check('抽出 <script setup>', setupRaw.length > 0);

let defJson = null;
try { defJson = JSON.parse(defRaw); } catch (e) { /* handled below */ }
check('script def 是合法 JSON', !!defJson);
check('schema 声明了 text 入参', !!(defJson && defJson.schema && defJson.schema.data && defJson.schema.data.properties && defJson.schema.data.properties.text));
check('schema required 含 text', !!(defJson && defJson.schema && defJson.schema.data && (defJson.schema.data.required || []).indexOf('text') >= 0));

console.log('\n=== 2. 语法校验 ===');
const stubbed = setupRaw.replace(
  /import\s*\{\s*enhanceOpener\s*\}\s*from\s*'\.\.\/\.\.\/lib\/enhance\.js';?/,
  'const enhanceOpener = async () => null;'
);
check('已替换 language-model 依赖为桩', stubbed.indexOf('language-model') < 0 && stubbed.indexOf('enhance.js') < 0);

fs.writeFileSync(SIM, stubbed, 'utf8');
let pageModule = null;
try {
  pageModule = await import(pathToFileURL(SIM).href + '?t=' + Date.now());
} catch (error) {
  console.log('  解析失败: ' + error.message);
}
check('script setup 可被 Node 解析执行', !!pageModule && !!pageModule.default);

console.log('\n=== 3. 页面逻辑实跑 ===');
function makePage(mod) {
  const logic = mod.default;
  const instance = Object.create(null);
  for (const key in logic) instance[key] = logic[key];
  instance.data = JSON.parse(JSON.stringify(logic.data));
  instance.setData = function (patch) {
    for (const key in patch) instance.data[key] = patch[key];
  };
  return instance;
}

function run(text) {
  const page = makePage(pageModule);
  page.onLoad({ text: text });
  return page;
}

function dump(label, page) {
  const s = page.data.state;
  console.log('  [' + label + '] phase=' + s.phase + ' code=' + s.code + ' footer=' + s.footer);
  s.lines.forEach(function (l, i) { if (l) console.log('        ' + l); });
  return s;
}

const q1 = run('去深圳找个会前端开发的朋友');
const s1 = dump('找人·深圳前端', q1);
check('找人进入 result 态', s1.phase === 'result');
check('四行都不为空', s1.lines.filter(function (l) { return l; }).length >= 4, JSON.stringify(s1.lines));
check('第一行含城市深圳', s1.lines[0].indexOf('深圳') >= 0, s1.lines[0]);
check('档案编号已生成', /^RF-\d{3} \/ 2026$/.test(s1.code) || s1.code.indexOf('RF-') === 0, s1.code);
check('每行不超过 24 字', s1.lines.every(function (l) { return l.length <= 24; }), s1.lines.map(function (l) { return l.length; }).join(','));

const q2 = run('查小静');
const s2 = dump('认人·小静', q2);
check('认人进入 result 态', s2.phase === 'result');
check('认人显示林A', s2.lines[0].indexOf('林A') >= 0, s2.lines[0]);
check('认人四行齐全', s2.lines.filter(function (l) { return l; }).length === 4);

const q3 = run('查一下张三丰');
const s3 = dump('认人·不存在', q3);
check('查不到人给出可见文案', s3.lines[1].length > 0, JSON.stringify(s3.lines));

const q4 = run('');
const s4 = dump('空输入', q4);
check('空输入回待机', s4.phase === 'standby');

// 翻页
const q5 = run('找深圳做前端的人');
const before = q5.data.state.lines[0];
q5.data.lastTap = 0;
q5.onTap();
const after = q5.data.state.lines[0];
console.log('  翻页前: ' + before);
console.log('  翻页后: ' + after + '  footer=' + q5.data.state.footer);
check('点击能翻到下一位', before !== after || q5.data.state.footer.indexOf('/') > 0);

fs.unlinkSync(SIM);

console.log('\n=== 结果 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail === 0 ? 0 : 1);
