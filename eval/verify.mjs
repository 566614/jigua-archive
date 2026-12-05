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
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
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

const defRaw = extract(inkRaw, 'def');
const setupRaw = extract(inkRaw, 'setup');
check('抽出 <script def>', defRaw.length > 0);
check('抽出 <script setup>', setupRaw.length > 0);

let defJson = null;
try { defJson = JSON.parse(defRaw); } catch (e) { /* handled below */ }
check('script def 是合法 JSON', !!defJson);
check('schema 声明了 text 入参', !!(defJson && defJson.schema && defJson.schema.data && defJson.schema.data.properties && defJson.schema.data.properties.text));
check('schema 支持无文字启动', defJson.schema.data.properties.text.type === 'string' &&
  !(defJson.schema.data.required || []).includes('text'));
// onTap 只能挂一次：挂在 .screen 上即整屏可点；若 footer 也挂，冒泡会让一次点击执行两次
check('onTap 只绑定一次（避免冒泡双触发）', (inkRaw.match(/bindtap="onTap"/g) || []).length === 1,
  String((inkRaw.match(/bindtap="onTap"/g) || []).length));
check('onTap 挂在整屏而非 24px 底条', /<view class="screen" bindtap="onTap">/.test(inkRaw));
// 官方 events.md 说镜腿触摸可能只经 onKeyDown/GlobalHook 上报，且映射未验证。
// 只靠 bindtap 是单点失败，必须有备用路径且共用同一个 lastTap 门控。
check('有 onKeyDown 备用手势路径', /onKeyDown\s*\(/.test(setupRaw));
check('onKeyDown 同时接 GlobalHook 与 Enter', /GlobalHook/.test(setupRaw) && /'Enter'/.test(setupRaw));
check('两条手势路径共用同一个 _tap 门控',
  /onTap\(\)\s*\{\s*this\._tap\(\);\s*\}/.test(setupRaw) && /this\._tap\(\);/.test(setupRaw));

// 本轮 JS/智能体侧优化防御项
check('门控状态不进渲染 data', !/data\.lastTap/.test(setupRaw) && /this\._lastTap/.test(setupRaw));
check('有 onUnload 清理定时器', /onUnload\s*\(\)/.test(setupRaw) && /clearTimeout\(this\._resetTimer\)/.test(setupRaw));
const composeRaw = fs.readFileSync(path.join(ROOT, 'aiui/lib/compose.js'), 'utf8');
check('档案编号按知识库年份动态生成',
  !/\/ 2026/.test(setupRaw) && !/'RF-000 \/ 2026'/.test(composeRaw) && /META\.built/.test(composeRaw));
check('WXSS 不用 background 简写', !/^\s*background:/m.test(inkRaw));
check('焦点态有可见样式', /\.screen:focus \.footer/.test(inkRaw));

// 官方 framework.md 只保证 Array .length 绑定，下标访问不在承诺范围
check('模板不依赖数组下标绑定', !/\{\{state\.lines\[/.test(inkRaw));
check('四行已平铺为独立绑定字段',
  ['line1', 'line2', 'line3', 'line4'].every(function (k) { return inkRaw.indexOf('{{state.' + k + '}}') >= 0; }));
// framework.md:313 lifetime 只属于 agentWorkers，取值仅 instant/foreground
check('app.json 顶层无非法 lifetime', !!appJson && !('lifetime' in appJson));
// framework.md:148 官方示例是 <script def>，不带 type 属性
check('def 块用官方写法', /<script def>/.test(inkRaw) && !/type="application\/json"/.test(inkRaw));

// 模型输出门禁是纯函数，但 enhance.js 依赖 language-model 无法直接 import。
// 用源码抽出函数体求值，验证的是同一份实现，不是复制品。
const enhanceRaw = fs.readFileSync(path.join(ROOT, 'aiui/lib/enhance.js'), 'utf8');
const gateMatch = enhanceRaw.match(/export function isSafeOpener\(text\) \{([\s\S]*?)\n\}/);
check('大模型输出有事实门禁函数', !!gateMatch);
if (gateMatch) {
  const isSafe = new Function('text', gateMatch[1]); // eslint-disable-line no-new-func
  check('门禁放行正常开场白', isSafe('哎，好久不见，最近怎么样？') === true);
  check('门禁拦下编造的数字', isSafe('我上次借你的 500 块还没还') === false);
  check('门禁拦下字段标签泄漏', isSafe('城市：深圳，好久不见') === false);
  check('门禁拦下英文专名', isSafe('上次说的 OpenAI 项目进展如何') === false);
}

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
check('首位人选显示模拟拨号口令', s1.line3.includes('说「打电话」模拟拨号'));
q1.onTap();
check('翻页后仍可模拟拨号', q1.data.state.line3.includes('说「打电话」模拟拨号'));
const lastFind = q1._results.length - 1;
q1.showFindAt(lastFind);
const lastFindFooter = q1.data.state.footer;
q1._lastTap = 0;
q1.onTap();
check('末位提示回首位且轻触后切回', lastFindFooter.includes('轻触回首位') &&
  q1._index === 0 && q1.data.state.line1.includes(q1._results[0].name));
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
check('无口令启动只显示查询提示', s4.phase === 'standby' &&
  s4.line1 === '想找谁？' && !/许星禾|林一帆|程知夏/.test(s4.lines.join('')));

// 翻页
const q5 = run('我想找深圳做前端的');
check('深圳前端显示五位虚构演示人选', q5._results.length === 5 &&
  ['许星禾', '林一帆', '顾晨曦', '唐予安', '沈乐宁'].every(name => q5._results.some(item => item.name === name)));
const before = q5.data.state.lines[0];
q5._lastTap = 0;
q5.onTap();
const after = q5.data.state.lines[0];
console.log('  翻页前: ' + before);
console.log('  翻页后: ' + after + '  footer=' + q5.data.state.footer);
check('轻触只换人，明确说打电话才呼叫当前人选', before !== after &&
  q5.data.state.phase === 'result' && q5._index === 1 &&
  q5.data.state.line1.includes(q5._results[1].name));
const selectedName = q5._results[1].name;
q5.handle('打电话');
check('打电话使用当前人选', q5.data.state.phase === 'demo-call' &&
  q5.data.state.line1.endsWith(selectedName));

console.log('\n=== 4. 临场认人（不认识眼前这个人） ===');

const z1 = run('看档案候选');
const zs1 = dump('看档案候选', z1);
check('明确口令进入档案浏览', zs1.phase === 'result' && zs1.footer.indexOf('/') > 0, zs1.footer);
check('临场第一行标明候选', /^01 候选 .+ · .+$/.test(zs1.lines[0]), zs1.lines[0]);
check('第二行先展示认识经过再展示日期', /^02 .+ · 上次 \d{1,2}-\d{1,2}$/.test(zs1.lines[1]), zs1.lines[1]);
check('第四行是不含姓名的开场白', zs1.lines[3].indexOf('另选') < 0 && zs1.lines[3].length > 4, zs1.lines[3]);

// 排序要满足两条性质，而不是钉死某个名字（日子一过天数就变，钉死会假挂）
const topPerson = (z1._results || [])[0] ? z1._results[0].person : {};
check('首位不是在线上才认识的人', !/私信|评论|群|小红/.test(String(topPerson.howMet || '')), String(topPerson.howMet));
check('家人不排第一（认得出的人不需要眼镜）', ['阿奶', '爸爸'].every(function (n) { return zs1.lines[0].indexOf(n) < 0; }), zs1.lines[0]);

const z2 = run('这人是谁');
dump('临场·不记得', z2);
check('无身份线索时要求补充并清空候选', z2.data.state.line1 === '需要一点线索' && !z2._results.length);

const z3 = run('我认不出这人');
dump('临场·认不出', z3);
check('表示认不出时也要求补充线索', z3.data.state.line1 === '需要一点线索');

// 指代词 + 具体能力 = 还是找人，不能被临场抢走
const z4 = run('帮我找这人做前端的');
dump('指代但带能力', z4);
check('指代+能力仍走找人', z4.data.state.phase === 'result' && z4.data.state.footer.startsWith('人选 '), z4.data.state.footer);

// 待机态轻触镜腿（相当于扶了一下眼镜）
const z5 = run('');
z5._lastTap = 0;
z5.onTap();
const zs5 = dump('待机轻触', z5);
check('首页轻触保持查询提示', zs5.phase === 'standby' && zs5.line1 === '想找谁？');
const call = run('模拟拨打林一帆');
const calling = call.data.state;
const stages = ['已接通', '通话已结束', '林一帆'];
const reached = stages.every(stage => {
  call._lastTap = 0;
  call.onTap();
  return call.data.state.line2 === stage ||
    (stage === '林一帆' && call.data.state.phase === 'standby');
});
check('指定姓名模拟拨号可接听挂断并返回', calling.line1.endsWith('林一帆') && reached);

const recallMiss = run('查张三丰');
recallMiss.onTap();
const firstCandidate = recallMiss.data.state;
check('查档未命中后轻触直接进入临场', firstCandidate.footer.includes('候选 1/'));
recallMiss.onKeyDown({ code: 'Enter' });
check('轻触与紧随的按键事件只翻一次', recallMiss.data.state === firstCandidate);

// 翻完所有候选 → 救场卡；再点 → 回待机
const z6 = run('看档案候选');
let guard = 0;
while (z6.data.state.phase === 'result' && guard < 20) {
  z6._lastTap = 0;
  z6.onTap();
  guard += 1;
}
const zs6 = dump('翻完候选', z6);
check('翻完候选给救场卡', zs6.phase === 'blank', zs6.phase);
check('救场卡含万能开场', zs6.lines.join('').indexOf('好久不见') >= 0, JSON.stringify(zs6.lines));
check('救场卡提醒别叫名字', zs6.lines.join('').indexOf('叫名字') >= 0, JSON.stringify(zs6.lines));

z6._lastTap = 0;
z6.onTap();
check('救场卡再点回待机', z6.data.state.phase === 'standby', z6.data.state.phase);

const directOpener = run('给句开场白。');
check('语音可直接打开通用开场白', directOpener.data.state.phase === 'blank' &&
  directOpener.data.state.lines[0] === '01 开场白' &&
  directOpener.data.state.line4.includes('好久不见'));

const pendingHelp = run('我记得有人托我改东西，但想不起是哪件').data.state;
check('自然描述想不起的托付时显示待办和下一步',
  pendingHelp.lines[0] === '程知夏 · 待办' &&
  pendingHelp.lines[1] === '帮她核对活动海报标题' &&
  pendingHelp.lines[3] === '核对后把修改版发给她');
check('帮过别人的事显示完成记录', run('我上次帮林一帆做了什么').data.state.lines.join(' ').includes('林一帆 · 已帮完 帮他补好按钮的读屏提示'));
fs.unlinkSync(SIM);

console.log('\n=== 结果 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail === 0 ? 0 : 1);
