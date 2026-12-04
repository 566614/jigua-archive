/*
 * enhance.js — 可选的大模型增强层（RAG 的 G 层升级版）。
 *
 * 定位：主链路不依赖它。检索与四行卡永远先出，本模块只在用户明确说
 * 「展开」「帮我说句话」时被调用，用来把档案证据扩写成一段更自然的邀约。
 *
 * 硬规则：
 *   1. 只喂检索命中的档案字段，不喂任何其他上下文，杜绝模型自由发挥。
 *   2. 系统提示词禁止编造，禁止提及用户没提供的经历、数据、承诺。
 *   3. 有超时。模型不可用、报错、超时，一律静默返回 null，由调用方回退模板。
 *   4. AIUI 的 prompt() 没有取消接口，超时后请求仍在后台跑，
 *      必须挂 catch 吃掉结果，避免未处理的 Promise 拒绝导致「点了没反应」。
 */

import { LanguageModel } from 'language-model';
import { careBrief, relBrief } from './compose.js';

const PROBE_TIMEOUT_MS = 3000;
const GENERATE_TIMEOUT_MS = 6000;

const SYSTEM_PROMPT = [
  '你是一个中文社交话术助手，只根据我给你的档案字段写一句邀约开场白。',
  '硬性要求：',
  '1. 只能使用我给的事实，禁止补充、推测、编造任何经历、数字、承诺或称呼。',
  '2. 输出一句中文，不超过 45 字，不要引号，不要解释，不要分行。',
  '3. 语气自然、口语、不油腻，像真人微信里发的第一句。',
  '4. 不要叫名字，不要出现姓名或称呼，因为佩戴者现场未必认得出对方。',
  '5. 如果资料不足以写出个性化的话，就输出通用的一句问候。'
].join('\n');

function withTimeout(promise, ms, tag) {
  return new Promise(function (resolve) {
    let settled = false;
    const timer = setTimeout(function () {
      if (settled) return;
      settled = true;
      resolve({ ok: false, reason: 'timeout:' + tag });
    }, ms);
    Promise.resolve(promise).then(function (value) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: true, value: value });
    }).catch(function (error) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok: false, reason: 'error:' + tag + ':' + String(error && error.message ? error.message : error) });
    });
  });
}

/* 只发送生成开场白必需的最小字段。
   刻意不发：name（产品主张「不叫名字」，模型层就不该拿到名字）、
   lastContact / note / resources（自由文本备注，既敏感又对写开场白无用）。
   这样即使模型被提示注入，也没有可泄露的原始档案字段。 */
function buildEvidence(person) {
  const p = person || {};
  const rows = [];
  if (p.city) rows.push('城市：' + p.city);
  if (p.skill) rows.push('专长：' + p.skill);
  const rel = relBrief(p.howMet);
  if (rel) rows.push('关系来源：' + rel);
  const care = careBrief(p, 30);
  if (care) rows.push('他在意：' + care);
  return rows.join('\n');
}

/* 输出事实门禁，抽成纯函数便于测试（不依赖 LanguageModel 桩）。 */
export function isSafeOpener(text) {
  const s = String(text || '');
  if (!s || s.length < 4 || s.length > 60) return false;
  return !/城市[:：]|专长[:：]|关系来源[:：]|在意[:：]|[0-9]|[A-Za-z]{2,}/.test(s);
}

/**
 * 探测模型可用性。
 * @returns {Promise<{available:boolean, reason:string}>}
 */
export async function probe() {
  if (typeof LanguageModel === 'undefined' || !LanguageModel || !LanguageModel.availability) {
    return { available: false, reason: 'no-api' };
  }
  const result = await withTimeout(LanguageModel.availability(), PROBE_TIMEOUT_MS, 'probe');
  if (!result.ok) return { available: false, reason: result.reason };
  const state = result.value;
  return { available: state === 'available', reason: 'state:' + String(state) };
}

/**
 * 用检索到的档案证据生成一句邀约。
 * 任何失败都返回 null，调用方必须准备好模板兜底。
 */
export async function enhanceOpener(person) {
  const evidence = buildEvidence(person);
  if (!evidence) return null;

  const gate = await probe();
  if (!gate.available) return null;

  let session = null;
  try {
    const created = await withTimeout(LanguageModel.create({
      initialPrompts: [{ role: 'system', content: SYSTEM_PROMPT }]
    }), PROBE_TIMEOUT_MS, 'create');
    if (!created.ok) return null;
    session = created.value;

    const userPrompt = '档案资料如下：\n' + evidence + '\n\n请写一句邀约开场白。';
    const generated = await withTimeout(session.prompt(userPrompt), GENERATE_TIMEOUT_MS, 'prompt');
    if (!generated.ok) return null;

    const text = String(generated.value || '').replace(/[\r\n]+/g, ' ').replace(/^["'「『]|["'」』]$/g, '').trim();
    if (!text || text.length < 4 || text.length > 60) return null;

    // 轻量事实门禁：开场白不该复述字段标签、数字或英文专名。
    // 命中就丢弃走模板，宁可平庸也不让模型编造的内容上屏。
    if (!isSafeOpener(text)) return null;

    return text;
  } catch (error) {
    return null;
  } finally {
    if (session && session.destroy) {
      try { session.destroy(); } catch (error) { /* ignore */ }
    }
  }
}

export const ENHANCE_CONFIG = {
  probeTimeoutMs: PROBE_TIMEOUT_MS,
  generateTimeoutMs: GENERATE_TIMEOUT_MS
};
