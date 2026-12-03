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

/* 档案编号：RF-{序号} / {年份}，科幻档案感来自这里 */
export function archiveCode(person) {
  if (!person || !person.id) return 'RF-000 / 2026';
  const digits = String(person.id).replace(/[^0-9]/g, '');
  return 'RF-' + (digits || '000') + ' / 2026';
}
