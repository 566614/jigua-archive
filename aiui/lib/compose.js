/*
 * compose.js — 把检索结果组装成眼镜上能一屏读完的四行档案卡。
 *
 * 原则：
 *   1. 一次一屏，四行，每行不超过 22 个汉字（超过就截断加省略号）。
 *   2. 只使用档案里真实存在的字段，绝不编造身份、公司、关系。
 *   3. 话术模板是确定性的：同一份档案任何时候都生成同一句话，
 *      方便演示复现，也方便事后核对。
 */

const MAX_LINE = 22;

import { LEXICON } from './lexicon.js';
import { META } from './kb.js';

/* 年份从知识库构建日期取，不硬编码 2026。
   知识库是哪年建的，档案编号就标哪年，跨年不会变成「过期编号」。 */
const ARCHIVE_YEAR = String(META && META.built || '').slice(0, 4) || String(new Date().getFullYear());

export function emptyCode() { return 'RF-000 / ' + ARCHIVE_YEAR; }
export function codeFor(id) {
  const digits = String(id || '').replace(/[^0-9]/g, '');
  return 'RF-' + (digits || '000') + ' / ' + ARCHIVE_YEAR;
}

const CIRCLE_CN = LEXICON.circleCN || {};

function circleText(key) {
  const raw = String(key || '').trim();
  if (!raw) return '未分组';
  return CIRCLE_CN[raw] || raw;
}

export function cut(text, n) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  const limit = n || MAX_LINE;
  if (s.length <= limit) return s;
  return s.slice(0, limit - 1) + '…';
}

function stripBrackets(text) {
  return String(text || '').replace(/[《》()（）\[\]【】「」]/g, '').trim();
}

/* 取「在意什么」的第一个分句，去掉括号与多余标点 */
export function careBrief(person, limit) {
  const raw = stripBrackets(person && person.cares);
  if (!raw) return '';
  const first = raw.split(/[，,、；;。]/)[0].trim() || raw;
  return cut(first, limit || 14);
}

/* 「怎么认识的」压成口语短语 */
export function relBrief(howMet) {
  const raw = String(howMet || '').trim();
  if (!raw) return '';
  if (raw.indexOf('同学') >= 0) return '老同学';
  if (raw.indexOf('同事') >= 0) return '前同事';
  if (raw.indexOf('合作') >= 0) return '合作过';
  if (raw.indexOf('活动') >= 0) return '活动认识';
  if (raw.indexOf('实习') >= 0) return '实习认识';
  if (raw.indexOf('互联网') >= 0) return '网上认识';
  if (raw.indexOf('小红书') >= 0) return '小红书认识';
  if (raw.length <= 6) return raw;
  return cut(raw, 6);
}

/* 一句能直接发出去的开口话，控制在 22 字内。
   includeCare=false 时不再复述「在意什么」，避免和上一行重复占屏。 */
export function openerShort(person, includeCare) {
  const withCare = includeCare !== false;
  const care = careBrief(person, 10);
  if (withCare && care) return cut('记得你看重' + care + '，最近忙啥？', MAX_LINE);
  const rel = relBrief(person && person.howMet);
  if (rel && rel !== '网上认识' && rel !== '活动认识') {
    return cut(rel + '，最近忙啥？想找你参谋件事', MAX_LINE);
  }
  return '好久没联系，最近忙啥？';
}

/* 完整邀约话术，用于「展开」时的可复制版本 */
export function invitationFull(person) {
  const p = person || {};
  const how = relBrief(p.howMet);
  const care = careBrief(p, 12);
  const head = how && how !== '网上认识' && how !== '活动认识' ? how + '，' : '';
  if (care) {
    return head + '一直记得你挺看重' + care + '。最近有件事想找你参谋下，方便聊聊吗？';
  }
  return head + '好久没联系啦，最近有件事想找你聊聊，方便吗？';
}

/* 认人结果 → 四行档案卡 */
export function profileLines(person) {
  if (!person) {
    return ['未建立档案', '换个名字再试', '或直接说需求找人', ''];
  }
  const p = person;
  const city = p.city || '城市未记录';
  const skill = p.skill || '专长未记录';
  const rel = relBrief(p.howMet);
  const last = p.lastContact || '未记录';
  const care = careBrief(p, 12) || '偏好未记录';

  return [
    '01 ' + cut(p.name + ' · ' + circleText(p.circle) + ' · ' + city, MAX_LINE),
    '02 ' + cut((rel ? rel + ' · ' : '') + '上次 ' + last, MAX_LINE),
    '03 ' + cut('在意 ' + care + '｜' + skill, MAX_LINE),
    '04 ' + openerShort(p, false)
  ];
}

/* 命中理由压成一行：只保留城市与能力，关系标签留给第一行 */
export function reasonBrief(match) {
  const parts = (match && match.reasons || []).map(function (r) {
    return String(r).split('：')[1] || '';
  }).filter(Boolean);
  const kept = parts.filter(function (p) { return p.indexOf('·') < 0; });
  return (kept.length ? kept : parts).slice(0, 2).join('/');
}

/* 找人结果 → 四行候选卡 */
export function findLines(top, others) {
  if (!top) {
    return ['没有匹配的人', '换个城市或能力说法', '', ''];
  }
  const city = top.city || '城市未记录';
  const skill = top.skill || '专长未记录';
  const reason = reasonBrief(top);

  const rest = (others || []).slice(0, 2).map(function (m) {
    return m.name;
  });

  return [
    '01 ' + cut(top.name + ' · ' + city + ' · ' + skill, MAX_LINE),
    '02 ' + cut('匹配' + top.score + '分 · ' + reason, MAX_LINE),
    '03 ' + openerShort(top),
    '04 ' + (rest.length ? cut('另选 ' + rest.join(' / '), MAX_LINE) : '说「换一个」看下一位')
  ];
}

/* 未命中 → 四行解释卡，必须给出下一步怎么做 */
export function missLines(notice, fallbackName) {
  return [
    '没有找到',
    cut(notice || '换个城市、能力或名字试试', MAX_LINE),
    fallbackName ? '最近的是 ' + cut(fallbackName, 12) : '可以说「找深圳做前端的」',
    ''
  ];
}

/* ------------------------------------------------------------------ *
 * 临场认人（用户认不出眼前这个人）
 *
 * 设计前提：这种场合下最危险的动作是「叫名字」。叫错比不叫更尴尬，
 * 而且 HUD 上打全名万一被对方瞥见，等于当场承认「我在查你」。
 *
 * 所以这里给的不是人名，是「一句问不露馅的话」：
 * 句子本身不含任何具体事实，但能逼对方自己把信息补出来。
 *   「最近还在原来那边忙吗？」→ 在 = 确认；换工作了 = 他会主动说换到哪
 * 两种回答你都不吃亏，这是这个功能真正的解法。
 * ------------------------------------------------------------------ */

/* 记忆锚点：让人一眼能核对「是不是他」。
   名字容易被误认，但「上次 8-14 · 高中同学」这种组合能立刻确认或排除。 */
export function anchorLine(person) {
  const p = person || {};
  const raw = String(p.lastContact || '').trim();
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw);
  const when = m ? Number(m[2]) + '-' + Number(m[3]) : '未记录';
  const rel = relBrief(p.howMet);
  return '上次 ' + when + (rel ? ' · ' + rel : '');
}

/* 安全开场白：按关系类型给不同句式，共同点是「不含姓名、不含具体事实」。
   家人可以直接一点；越疏远越要留退路。 */
export function safetyOpener(person) {
  const p = person || {};
  const how = String(p.howMet || '');

  if (how.indexOf('家人') >= 0 || how.indexOf('亲戚') >= 0) return '最近还好吧，家里都挺顺的？';
  if (how.indexOf('同学') >= 0) return '好久没见，你现在在哪儿呢？';
  if (how.indexOf('工作') >= 0 || how.indexOf('同组') >= 0 || how.indexOf('同事') >= 0) {
    return '最近还在原来那边忙吗？';
  }
  if (how.indexOf('黑客松') >= 0 || how.indexOf('项目') >= 0 || how.indexOf('活动') >= 0 || how.indexOf('合作') >= 0) {
    return '上次那事儿之后就没联系，后来还顺吗？';
  }
  if (how.indexOf('私信') >= 0 || how.indexOf('小红') >= 0 || how.indexOf('群') >= 0 || how.indexOf('评论') >= 0) {
    return '好久没聊了，最近在忙什么？';
  }
  if (how.indexOf('店') >= 0 || how.indexOf('摊') >= 0 || how.indexOf('同一层') >= 0) {
    return '哎，最近还忙吗？';
  }
  return '哎，好久不见，最近怎么样？';
}

/* 场景候选 → 四行临场卡。
   第三行分两种情况：关系近的人叫名字风险低，直接给「在意什么」（最好聊的切入点）；
   关系远的人一律提醒「先别叫名字」。 */
export function nearbyLines(entry) {
  const p = (entry && entry.person) || entry;
  if (!p) return blankLines();

  const near = p.circle === 'zhijiao' || p.circle === 'core';
  const care = careBrief(p, 12);

  return [
    '01 ' + cut(p.name + ' · ' + circleText(p.circle) + ' · ' + (p.city || '城市未记录'), MAX_LINE),
    '02 ' + cut(anchorLine(p), MAX_LINE),
    near && care
      ? '03 ' + cut('在意 ' + care + (p.skill ? '｜' + p.skill : ''), MAX_LINE)
      : '03 先别叫名字，问下面这句',
    '04 ' + cut(safetyOpener(p), MAX_LINE)
  ];
}

/* 库里根本没有这个人 —— 这时候「换个说法试试」毫无用处，现场没法重来。
   必须给一句放之四海皆准、且不会暴露「我不记得你」的救场话。 */
export function blankLines() {
  return [
    '01 没查到这个人 · 别慌',
    '02 先别叫名字',
    '03 哎，好久不见，最近还好吗？',
    '04 等 TA 说近况，再对号'
  ];
}

/* 档案编号：RF-{序号} / {年份}，科幻档案感来自这里 */
export function archiveCode(person) {
  if (!person || !person.id) return emptyCode();
  return codeFor(person.id);
}
