/*
 * smoke.mjs — 端侧检索冒烟测试。直接 import 线上同一份 retrieval.js，
 * 不复制逻辑、不 mock，跑出来的就是真机要执行的代码。
 */
import { search, recall, classify, extractCity, extractConcepts, STATS, nearby, isSituational } from '../aiui/lib/retrieval.js';

let pass = 0;
let fail = 0;

function check(name, cond, extra) {
  if (cond) {
    pass += 1;
    console.log('  PASS  ' + name);
  } else {
    fail += 1;
    console.log('  FAIL  ' + name + (extra ? '  -> ' + extra : ''));
  }
}

console.log('=== STATS ===');
console.log(JSON.stringify(STATS));

console.log('\n=== 查询理解 ===');
const q1 = '去深圳找个会前端开发的朋友';
console.log('query =', q1);
console.log('kind  =', classify(q1));
console.log('city  =', JSON.stringify(extractCity(q1)));
console.log('conc  =', JSON.stringify(extractConcepts(q1)));
check('识别为找人意图', classify(q1) === 'find');
check('抽出城市深圳', extractCity(q1).city === '深圳');
check('抽出前端概念', extractConcepts(q1).indexOf('前端开发') >= 0);

console.log('\n=== 找人：深圳前端 ===');
const r = search(q1, { topN: 5 });
console.log('notice =', r.notice || '(无)');
r.matches.forEach(function (m) {
  console.log('  ' + m.score + '分  ' + m.name + ' · ' + m.city + ' · ' + m.skill + '  [' + m.reasons.join(' / ') + ']');
});
check('有召回', r.matches.length > 0);
check('第一名在深圳', r.matches[0] && r.matches[0].city.indexOf('深圳') >= 0, r.matches[0] && r.matches[0].city);
check('第一名是前端', r.matches[0] && (r.matches[0].skill.indexOf('前端') >= 0 || r.matches[0].reasons.join('').indexOf('前端开发') >= 0), r.matches[0] && r.matches[0].skill);
check('分数在 0-100', r.matches.every(function (m) { return m.score >= 0 && m.score <= 100; }));

console.log('\n=== 找人：口语化「做网站的」 ===');
const r2 = search('有没有做网站的人', { topN: 3 });
r2.matches.forEach(function (m) {
  console.log('  ' + m.score + '分  ' + m.name + ' · ' + m.skill);
});
check('同义词扩展生效（做网站→前端）', r2.matches.some(function (m) { return m.skill.indexOf('前端') >= 0; }));

console.log('\n=== 找人：省份「去广东」 ===');
const r3 = search('广东有没有做内容的', { topN: 3 });
console.log('extracted =', JSON.stringify(r3.extracted));
r3.matches.forEach(function (m) {
  console.log('  ' + m.score + '分  ' + m.name + ' · ' + m.city + ' · ' + m.skill);
});
check('省份展开为城市列表', r3.extracted.cities.length > 1);

console.log('\n=== 认人 ===');
for (const name of ['查小静', '林A', '沈知远', '王二狗']) {
  const x = recall(name);
  console.log('  ' + name + ' -> found=' + x.found + ' name=' + (x.person ? x.person.name : '-') + ' score=' + x.score);
}
check('别名小静命中', recall('查小静').person && recall('查小静').person.name === '林A');
check('本名林A命中', recall('林A').person && recall('林A').person.name === '林A');
check('不存在的人不硬凑', recall('王二狗').found === false || recall('王二狗').score < 0.9);

console.log('\n=== 全量 31 人自召回 ===');
const people = STATS.people;
let selfHit = 0;
const { PEOPLE } = await import('../aiui/lib/kb.js');
for (const p of PEOPLE) {
  const res = recall(p.name);
  if (res.found && res.person.id === p.id) selfHit += 1;
}
console.log('  自召回 ' + selfHit + '/' + people);
check('按本名 100% 自召回', selfHit === people, selfHit + '/' + people);

console.log('\n=== 临场认人：意图归属 ===');
// 该进临场的：只有指代或记忆空白，没有城市/能力
const situationalYes = ['这人是谁', '这位', '对面那个', '想不起来了', '脸熟但叫不上名字', '我认识吗', '旁边这位'];
// 不该进临场的：带了城市或能力，属于找人
const situationalNo = ['帮我找这人做前端的', '成都那个做设计的', '找个会写代码的', '深圳前端'];
situationalYes.forEach(function (t) { console.log('  YES ' + t + ' -> ' + isSituational(t)); });
situationalNo.forEach(function (t) { console.log('  NO  ' + t + ' -> ' + isSituational(t)); });
check('指代/记忆空白走临场', situationalYes.every(function (t) { return isSituational(t); }));
check('带城市或能力不抢走找人', situationalNo.every(function (t) { return !isSituational(t); }));

console.log('\n=== 临场认人：候选排序 ===');
const nb = nearby({ topN: 6 });
nb.items.forEach(function (it) {
  console.log('  ' + String(it.score).padStart(3) + '  ' + it.days + '天  ' +
    it.person.name + ' · ' + it.person.circle + ' · ' + (it.person.city || '-') +
    ' · ' + (it.person.howMet || '-'));
});
check('候选非空', nb.items.length > 0);
check('纯线上认识的人不进前排', nb.items.slice(0, 3).every(function (it) {
  return !/私信|评论|群|小红/.test(String(it.person.howMet || ''));
}), nb.items.slice(0, 3).map(function (it) { return it.person.howMet; }).join('|'));
check('分数单调不增', nb.items.every(function (it, i) {
  return i === 0 || nb.items[i - 1].score >= it.score;
}));
const nbSz = nearby({ city: '深圳', topN: 6 });
check('城市过滤生效', nbSz.items.length > 0 && nbSz.items.every(function (it) {
  return String(it.person.city).indexOf('深圳') >= 0;
}));
check('空城市返回空而不是崩', nearby({ city: '火星' }).items.length === 0);

console.log('\n=== 结果 ===');
console.log('PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail === 0 ? 0 : 1);
