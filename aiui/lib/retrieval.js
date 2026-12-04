/*
 * retrieval.js — 档案眼端侧检索引擎（RAG 的 R 层）
 *
 * 约束：纯 JS、零依赖、不联网、不申请任何权限，可在 AIUI 的 QuickJS 运行时执行。
 * 语料只有 84 个分片，倒排索引在模块加载时一次性建好，单次查询 < 1ms。
 *
 * 算法：
 *   1. 分词：中文按「二元组 + 单字」切，英文/数字按词切。中文没有空格，
 *      二元组能在不引入词典的情况下拿到接近分词的召回率。
 *   2. 排序：BM25（k1=1.2, b=0.75）打分，再乘字段权重
 *      （identity 1.0 / cares 0.9 / relation 0.55）。
 *   3. 查询扩展：命中概念词典时，把同义词一起加入查询（权重 0.55），
 *      这样「做网站的」也能召回 skill 写「前端开发」的人。
 *   4. 先验加权：城市匹配、能力匹配、关系温度、圈层亲疏。
 *   5. 输出 0-100 的绝对匹配度（不做相对归一，避免人人都是 98 分）。
 */

import { PEOPLE, CHUNKS, META } from './kb.js';
import { LEXICON } from './lexicon.js';

const K1 = 1.2;
const B = 0.75;
const FIELD_WEIGHT = LEXICON.fieldWeight || { identity: 1, cares: 0.9, relation: 0.55 };
const W = LEXICON.weights || { bm25Max: 35, city: 18, concept: 32, warmth: 10, circle: 5 };
const CIRCLE_WEIGHT = LEXICON.circleWeight || {};
const CIRCLE_CN = LEXICON.circleCN || {};
const CONCEPTS = LEXICON.concepts || {};
const PROVINCES = LEXICON.provinces || {};
const CITY_ALIAS = LEXICON.cityAlias || {};

const CJK = /[\u4e00-\u9fa5]/;

// 低于这个分数说明查询既没命中城市也没命中能力，只是字面沾边。
// 该阈值由 eval/gold.json 上的分数分布确定（无信号最高 44，有信号最低 64）。
const CONFIDENCE_FLOOR = 50;

/* ------------------------------------------------------------------ *
 * 分词
 * ------------------------------------------------------------------ */

function isAsciiWord(ch) {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9');
}

export function tokenize(text) {
  const tokens = [];
  const src = String(text || '').toLowerCase();
  let i = 0;
  while (i < src.length) {
    const ch = src.charAt(i);
    if (isAsciiWord(ch)) {
      let j = i;
      while (j < src.length && isAsciiWord(src.charAt(j))) j += 1;
      const word = src.slice(i, j);
      if (word.length > 1 || /[0-9]/.test(word)) tokens.push(word);
      i = j;
      continue;
    }
    if (CJK.test(ch)) {
      let j = i;
      while (j < src.length && CJK.test(src.charAt(j))) j += 1;
      const run = src.slice(i, j);
      if (run.length === 1) {
        tokens.push(run);
      } else {
        for (let k = 0; k < run.length; k += 1) {
          tokens.push(run.charAt(k));
          if (k + 1 < run.length) tokens.push(run.slice(k, k + 2));
        }
      }
      i = j;
      continue;
    }
    i += 1;
  }
  return tokens;
}

/* ------------------------------------------------------------------ *
 * 倒排索引（模块加载时建一次）
 * ------------------------------------------------------------------ */

const DOC_TOKENS = [];
const DOC_LEN = [];
const DF = Object.create(null);
const POSTINGS = Object.create(null);
let AVG_LEN = 0;

(function buildIndex() {
  let total = 0;
  for (let d = 0; d < CHUNKS.length; d += 1) {
    const tokens = tokenize(CHUNKS[d].text);
    DOC_TOKENS.push(tokens);
    DOC_LEN.push(tokens.length);
    total += tokens.length;
    const seen = Object.create(null);
    for (let t = 0; t < tokens.length; t += 1) {
      const tok = tokens[t];
      if (!seen[tok]) {
        seen[tok] = 1;
        DF[tok] = (DF[tok] || 0) + 1;
      }
      if (!POSTINGS[tok]) POSTINGS[tok] = Object.create(null);
      POSTINGS[tok][d] = (POSTINGS[tok][d] || 0) + 1;
    }
  }
  AVG_LEN = CHUNKS.length ? total / CHUNKS.length : 1;
})();

function idf(token) {
  const df = DF[token] || 0;
  const n = CHUNKS.length;
  return Math.log(1 + (n - df + 0.5) / (df + 0.5));
}

function bm25Scores(queryTokens) {
  // 不用 Float64Array：AIUI 的 QuickJS 是裁剪版，typed array 未必可用，
  // 而这里只有 84 个分片，普通数组的性能差异可以忽略。
  const scores = new Array(CHUNKS.length).fill(0);
  const counted = Object.create(null);
  for (let q = 0; q < queryTokens.length; q += 1) {
    const token = queryTokens[q];
    if (counted[token]) continue; // 查询内同一词只计一次
    counted[token] = 1;
    const posting = POSTINGS[token];
    if (!posting) continue;
    const weight = idf(token);
    for (const key in posting) {
      const d = Number(key);
      const tf = posting[key];
      const len = DOC_LEN[d] || 1;
      scores[d] += weight * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * len) / AVG_LEN)));
    }
  }
  return scores;
}

/* ------------------------------------------------------------------ *
 * 查询理解
 * ------------------------------------------------------------------ */

const FIND_WORDS = ['找', '谁', '有没有', '推荐', '介绍', '认识', '能帮我', '帮我', '找个', '找人'];
const RECALL_WORDS = ['查', '档案', '调档', '资料', '是谁', '叫什么', '看看', '查一下'];
const CITY_LIST = (META.cities || []).slice();

export function classify(text) {
  const raw = String(text || '').trim();
  if (!raw) return 'empty';
  const hasFind = FIND_WORDS.some(function (w) { return raw.indexOf(w) >= 0; });
  const hasRecall = RECALL_WORDS.some(function (w) { return raw.indexOf(w) >= 0; });
  if (hasFind && !hasRecall) return 'find';
  if (hasRecall && !hasFind) return 'recall';
  if (hasFind && hasRecall) return raw.length > 10 ? 'find' : 'recall';
  return 'unknown';
}

/* ------------------------------------------------------------------ *
 * 临场认人：用户不知道对方叫什么，只知道「眼前这个人我认识」
 *
 * 这一层存在的理由：说名字调档、说需求找人，两个入口都要求用户
 * 先知道自己要什么。但真实的尴尬是「我不知道他叫什么，也不好意思问」，
 * 那种场合下前两个入口全都用不上。
 *
 * 所以这里接受的是「指代词」而不是姓名：
 *   「这人」「这位」「对面那个」「刚才那个」「我认识吗」「想不起来了」
 * ------------------------------------------------------------------ */

const SITUATIONAL_WORDS = [
  '这人', '这位', '这个人', '那位', '那个', '对面', '旁边', '眼前', '面前',
  '刚才那', '刚那', '站在我', '走过来', '跟我打招呼', '我认识吗', '这人是谁'
];
const BLANK_WORDS = [
  '不记得', '想不起来', '脸熟', '眼熟', '好像见过', '忘了叫啥', '叫不上名字',
  '记不清', '认不出', '记不住'
];

/* 是不是「我认不出眼前这个人」类请求。
   判断要点：有指代/记忆空白信号，且没有附带城市或能力 —— 一旦附带了具体
   条件（「找这个做前端的」），那就是找人需求，不能抢走。 */
export function isSituational(text) {
  const raw = String(text || '').trim();
  if (!raw) return false;

  for (let i = 0; i < BLANK_WORDS.length; i += 1) {
    if (raw.indexOf(BLANK_WORDS[i]) >= 0) return true;
  }

  let hasIndex = false;
  for (let i = 0; i < SITUATIONAL_WORDS.length; i += 1) {
    if (raw.indexOf(SITUATIONAL_WORDS[i]) >= 0) { hasIndex = true; break; }
  }
  if (!hasIndex) return false;

  if (extractCity(raw).cities.length) return false;
  if (extractConcepts(raw).length) return false;
  return true;
}

/* 距今天数。不直接用 new Date(str)，避免字符串被按 UTC 解析产生一天偏移。 */
export function daysSince(dateStr) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(dateStr || '').trim());
  if (!m) return -1;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const day = Number(m[3]);
  const then = Date.UTC(y, mo - 1, day);
  // Date.UTC 会把 2-30 归一化成 3-2、13-01 归一化成明年 1 月。
  // 必须回验，否则和 Python 的 datetime.date 行为分叉（实测差 277 天）。
  const dt = new Date(then);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== day) return -1;
  const d = new Date();
  const now = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = Math.round((now - then) / 86400000);
  return diff < 0 ? 0 : diff;
}

/* 场景候选：不假设 GPS、不读日历，只用库内三个真实信号
     ① 最近联系新鲜度（越近越可能再遇到）
     ② 关系强度 warmth
     ③ 档案完整度（有城市、有来由 = 更容易被认出来）
   刻意不叫「此刻在你身边的人」—— 那需要有定位，我们没有，也不该要。

   还有一个关键修正：不能只按「遇到概率」排。
   家人天天见，但你不会忘记奶奶的脸；真正需要眼镜的是一年见两次的弱联系。
   所以最终排序 = P(遇到) × P(认不出 | 遇到)，后面这个因子按圈层给。 */
const RECOGNITION = {
  zhijiao: 0.55,   // 至交家人：见到基本就认出来了
  core: 0.75,
  acquaint: 1.0,
  known: 1.05,
  weak: 1.1        // 弱联系：最容易当面叫不出名字
};

/* 物理偶遇可能性。「怎么认识的」其实暗示了见面频率：
   线上认识的（私信 / 评论区 / 群里）几乎不会在街上碰到，
   不压下去就会把「评论区的网友」排到「同组同事」前面 —— 那样整个列表就废了。 */
function meetWeight(howMet) {
  const how = String(howMet || '');
  if (!how) return 0.6;
  if (how.indexOf('现在工作') >= 0) return 1.2;
  if (how.indexOf('同组') >= 0 || how.indexOf('同事') >= 0) return 1.0;
  if (how.indexOf('同一层') >= 0 || how.indexOf('楼下') >= 0 || how.indexOf('店') >= 0 || how.indexOf('摊') >= 0) return 1.1;
  if (how.indexOf('同学') >= 0) return 0.9;
  if (how.indexOf('活动') >= 0 || how.indexOf('项目') >= 0 || how.indexOf('黑客松') >= 0 || how.indexOf('选修课') >= 0) return 0.9;
  if (how.indexOf('家人') >= 0 || how.indexOf('表哥') >= 0 || how.indexOf('亲戚') >= 0) return 0.8;
  if (how.indexOf('老师') >= 0 || how.indexOf('课程') >= 0) return 0.7;
  if (how.indexOf('私信') >= 0 || how.indexOf('评论') >= 0 || how.indexOf('小红') >= 0 || how.indexOf('群') >= 0 || how.indexOf('网上') >= 0 || how.indexOf('互联网') >= 0) return 0.35;
  return 0.6;
}

export function nearby(options) {
  const opts = options || {};
  const city = String(opts.city || '').trim();
  const topN = Math.max(0, Math.min(Number(opts.topN) || 3, 100));
  const rows = [];

  for (let i = 0; i < PEOPLE.length; i += 1) {
    const person = PEOPLE[i];
    if (city && String(person.city || '').indexOf(city) < 0) continue;

    const days = daysSince(person.lastContact);
    let fresh = 0;
    if (days >= 0) {
      if (days <= 7) fresh = 50;
      else if (days <= 30) fresh = 40;
      else if (days <= 60) fresh = 25;
      else if (days <= 120) fresh = 12;
      else fresh = 4;
    }
    const warm = (warmthOf(person) / 100) * 30;
    const complete = (person.city ? 4 : 0) + (person.howMet ? 4 : 0);
    const unknown = RECOGNITION[person.circle] === undefined ? 1 : RECOGNITION[person.circle];
    const meet = meetWeight(person.howMet);

    rows.push({
      person: person,
      days: days,
      warmth: warmthOf(person), // tie-break 必须用 clamp 后的值，与打分同源
      score: Math.round((fresh + warm + complete) * unknown * meet)
    });
  }

  rows.sort(function (a, b) {
    if (b.score !== a.score) return b.score - a.score;
    if (b.warmth !== a.warmth) return b.warmth - a.warmth;
    const aid = String(a.person.id);
    const bid = String(b.person.id);
    return aid < bid ? -1 : aid > bid ? 1 : 0; // 相等必须返回 0，比较器要对称
  });

  return {
    kind: 'nearby',
    city: city,
    pool: rows.length,
    items: rows.slice(0, topN)
  };
}

export function extractCity(text) {
  const raw = String(text || '');
  for (let i = 0; i < CITY_LIST.length; i += 1) {
    if (raw.indexOf(CITY_LIST[i]) >= 0) return { city: CITY_LIST[i], cities: [CITY_LIST[i]], via: 'direct' };
  }
  for (const alias in CITY_ALIAS) {
    if (raw.indexOf(alias) >= 0) {
      const city = CITY_ALIAS[alias];
      return { city: city, cities: [city], via: 'alias' };
    }
  }
  for (const province in PROVINCES) {
    if (raw.indexOf(province) >= 0) {
      const cities = PROVINCES[province] || [];
      return { city: province, cities: cities, via: 'province' };
    }
  }
  return { city: '', cities: [], via: '' };
}

export function extractConcepts(text) {
  const raw = String(text || '');
  const lowered = raw.toLowerCase();
  const hits = [];
  for (const name in CONCEPTS) {
    const syns = CONCEPTS[name] || [];
    for (let i = 0; i < syns.length; i += 1) {
      if (lowered.indexOf(String(syns[i]).toLowerCase()) >= 0) {
        hits.push(name);
        break;
      }
    }
  }
  return hits;
}

/* ------------------------------------------------------------------ *
 * 人物聚合
 * ------------------------------------------------------------------ */

const PERSON_INDEX = Object.create(null);
const PERSON_TEXT = Object.create(null);
(function buildPersonIndex() {
  for (let i = 0; i < PEOPLE.length; i += 1) PERSON_INDEX[PEOPLE[i].id] = PEOPLE[i];
  for (let c = 0; c < CHUNKS.length; c += 1) {
    const pid = CHUNKS[c].pid;
    PERSON_TEXT[pid] = (PERSON_TEXT[pid] || '') + ' ' + CHUNKS[c].text;
  }
  for (const pid in PERSON_TEXT) PERSON_TEXT[pid] = PERSON_TEXT[pid].toLowerCase();
})();

function conceptHit(personText, concept) {
  const syns = CONCEPTS[concept] || [];
  for (let i = 0; i < syns.length; i += 1) {
    if (personText.indexOf(String(syns[i]).toLowerCase()) >= 0) return true;
  }
  return false;
}

function warmthOf(person) {
  const w = Number(person.warmth);
  if (!isNaN(w)) return Math.max(0, Math.min(100, w));
  const freq = Number(person.freqDays);
  if (isNaN(freq)) return 40;
  if (freq <= 7) return 95;
  if (freq <= 30) return 80;
  if (freq <= 90) return 60;
  if (freq <= 180) return 40;
  return 20;
}

function circleText(key) {
  return CIRCLE_CN[key] || key || '未分组';
}

/* ------------------------------------------------------------------ *
 * 主入口：找人
 * ------------------------------------------------------------------ */

export function search(query, options) {
  const opts = options || {};
  const topN = opts.topN || 10;
  const raw = String(query || '').trim();
  const started = Date.now();

  const cityInfo = extractCity(raw);
  const concepts = extractConcepts(raw);

  // 查询词 + 同义词扩展（扩展词权重 0.55）
  const baseTokens = tokenize(raw);
  const expanded = [];
  const seen = Object.create(null);
  for (let i = 0; i < baseTokens.length; i += 1) {
    if (!seen[baseTokens[i]]) { seen[baseTokens[i]] = 1; expanded.push(baseTokens[i]); }
  }
  for (let i = 0; i < concepts.length; i += 1) {
    const syns = CONCEPTS[concepts[i]] || [];
    for (let j = 0; j < syns.length; j += 1) {
      const toks = tokenize(syns[j]);
      for (let k = 0; k < toks.length; k += 1) {
        if (!seen[toks[k]]) { seen[toks[k]] = 1; expanded.push(toks[k]); }
      }
    }
  }

  const bm25 = bm25Scores(expanded);

  // 分片分数按人聚合（取该人最强的分片，而不是求和，避免档案长的人占便宜）
  const perPerson = Object.create(null);
  for (let d = 0; d < CHUNKS.length; d += 1) {
    const pid = CHUNKS[d].pid;
    const fw = FIELD_WEIGHT[CHUNKS[d].field] || 0.5;
    const value = bm25[d] * fw;
    const prev = perPerson[pid];
    if (prev === undefined || value > prev) perPerson[pid] = value;
  }

  const K = 4.0;
  const results = [];
  for (let i = 0; i < PEOPLE.length; i += 1) {
    const person = PEOPLE[i];
    const pid = person.id;
    const text = PERSON_TEXT[pid] || '';

    const rawBm = perPerson[pid] || 0;
    const bmNorm = W.bm25Max * (1 - Math.exp(-rawBm / K));

    let cityScore = 0;
    let cityReason = '';
    if (cityInfo.cities.length) {
      for (let c = 0; c < cityInfo.cities.length; c += 1) {
        const target = cityInfo.cities[c];
        if ((person.city || '').indexOf(target) >= 0 || target.indexOf(person.city || '###') >= 0) {
          cityScore = W.city;
          cityReason = cityInfo.via === 'province' ? (cityInfo.city + '·' + target) : target;
          break;
        }
      }
    }

    let conceptScore = 0;
    const conceptReasons = [];
    for (let c = 0; c < concepts.length; c += 1) {
      if (conceptHit(text, concepts[c])) {
        conceptReasons.push(concepts[c]);
        // 第一个命中给主分，之后每个只加小头，避免靠堆词刷分
        conceptScore = W.concept * 0.8 + (conceptReasons.length - 1) * (W.concept * 0.1);
      }
    }
    if (conceptScore > W.concept) conceptScore = W.concept;
    conceptScore = Math.round(conceptScore * 10) / 10;
    const warmth = warmthOf(person);
    const warmthScore = (warmth / 100) * W.warmth;
    const circleScore = CIRCLE_WEIGHT[person.circle] || 0;

    const total = bmNorm + cityScore + conceptScore + warmthScore + circleScore;

    const reasons = [];
    if (cityReason) reasons.push('城市：' + cityReason);
    if (conceptReasons.length) reasons.push('能力：' + conceptReasons.join('/'));
    reasons.push('关系：' + circleText(person.circle) + '·' + (warmth >= 80 ? '热' : warmth >= 55 ? '温' : '冷'));

    results.push({
      id: pid,
      name: person.name,
      city: person.city || '',
      skill: person.skill || '',
      circle: circleText(person.circle),
      warmth: warmth,
      score: Math.max(0, Math.min(100, Math.round(total))),
      detail: {
        bm25: Math.round(bmNorm * 10) / 10,
        city: cityScore,
        concept: conceptScore,
        warmth: Math.round(warmthScore * 10) / 10,
        circle: circleScore
      },
      reasons: reasons,
      conceptHits: conceptReasons,
      _person: person
    });
  }

  results.sort(function (a, b) {
    if (b.score !== a.score) return b.score - a.score;
    if (b.warmth !== a.warmth) return b.warmth - a.warmth;
    // 同名时要返回 0。原来返回 1 会让比较器不对称，排序结果依赖引擎实现。
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });

  const matchedCity = cityInfo.cities.length
    ? results.some(function (r) { return r.detail.city > 0; })
    : false;

  // 概念是否在整个档案库里有人接得住：接不住要在界面上明说，不许假装匹配。
  const matchedConcepts = [];
  const missedConcepts = [];
  for (let i = 0; i < concepts.length; i += 1) {
    const anyone = results.some(function (r) {
      return r.conceptHits.indexOf(concepts[i]) >= 0;
    });
    if (anyone) matchedConcepts.push(concepts[i]); else missedConcepts.push(concepts[i]);
  }

  const notices = [];
  if (cityInfo.cities.length && !matchedCity) {
    notices.push('档案里暂无' + cityInfo.city + '的人，下面按能力与关系推荐');
  }
  if (cityInfo.cities.length && results.length && results[0].detail.city === 0) {
    notices.push('你要的' + cityInfo.city + '没有更合适的人，最接近的是' + (results[0].city || '异地') + '·' + results[0].name);
  }
  if (missedConcepts.length) {
    notices.push('暂无「' + missedConcepts.join('、') + '」的档案，下面按相近能力推荐');
  }

  // 置信度门槛：既没抽到城市也没抽到能力时，BM25 的分数只是「字面沾边」，
  // 这种时候必须明说没有，不能靠关系温度硬推一个人上去。
  const bestScore = results.length ? results[0].score : 0;
  const confident = bestScore >= CONFIDENCE_FLOOR;
  if (!confident && !notices.length) {
    notices.push('档案里没有这类人，换个说法或城市试试');
  }

  const matches = results.slice(0, topN).map(function (r) {
    const copy = {};
    for (const k in r) {
      if (k === '_person' || k === 'conceptHits') continue;
      copy[k] = r[k];
    }
    return copy;
  });

  return {
    query: raw,
    kind: 'find',
    extracted: {
      city: cityInfo.city,
      cities: cityInfo.cities,
      concepts: concepts,
      tokens: expanded.length
    },
    notice: notices.join('；'),
    confident: confident,
    matches: matches,
    latencyMs: Date.now() - started
  };
}

/* ------------------------------------------------------------------ *
 * 主入口：认人（按名字 / 别名 / 模糊匹配）
 * ------------------------------------------------------------------ */

function bigrams(text) {
  const out = [];
  const s = String(text || '');
  for (let i = 0; i + 1 < s.length; i += 1) out.push(s.slice(i, i + 2));
  return out.length ? out : [s];
}

export function dice(a, b) {
  const A = bigrams(a);
  const B2 = bigrams(b);
  if (!A.length || !B2.length) return 0;
  const pool = Object.create(null);
  for (let i = 0; i < A.length; i += 1) pool[A[i]] = (pool[A[i]] || 0) + 1;
  let hit = 0;
  for (let i = 0; i < B2.length; i += 1) {
    if (pool[B2[i]]) { pool[B2[i]] -= 1; hit += 1; }
  }
  return (2 * hit) / (A.length + B2.length);
}

export function recall(query) {
  const raw = String(query || '').trim().replace(/^查一下|^查|^看看|^调档/g, '').trim();
  const scored = [];
  for (let i = 0; i < PEOPLE.length; i += 1) {
    const person = PEOPLE[i];
    const labels = [person.name].concat(person.alias || []);
    let best = 0;
    let viaLabel = '';
    for (let j = 0; j < labels.length; j += 1) {
      const label = String(labels[j] || '');
      if (!label) continue;
      let value = 0;
      if (raw === label) value = 1;
      else if (raw.indexOf(label) >= 0 || label.indexOf(raw) >= 0) value = 0.85;
      else value = dice(raw, label) * 0.9;
      if (value > best) { best = value; viaLabel = label; }
    }
    scored.push({ person: person, score: best, label: viaLabel });
  }
  scored.sort(function (a, b) { return b.score - a.score; });

  const top = scored[0];
  const found = !!top && top.score >= 0.5;
  return {
    query: raw,
    kind: 'recall',
    found: found,
    score: top ? Math.round(top.score * 100) / 100 : 0,
    person: found ? top.person : null,
    matchedLabel: found ? top.label : '',
    candidates: scored.slice(0, 3).filter(function (s) { return s.score >= 0.4; }).map(function (s) {
      return { name: s.person.name, score: Math.round(s.score * 100) / 100 };
    })
  };
}

export const STATS = {
  version: META.version,
  built: META.built,
  people: META.people,
  chunks: META.chunks,
  entries: Object.keys(POSTINGS).length,
  avgChunkLen: Math.round(AVG_LEN * 10) / 10
};
