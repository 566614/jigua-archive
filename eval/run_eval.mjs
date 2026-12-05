/*
 * run_eval.mjs — 检索质量实测。跑的是线上同一份检索代码，不放水、不改参数。
 *
 * 指标：
 *   Recall@1 / Recall@3  正例命中率（负例不计入召回）
 *   MRR                  第一个正确答案排名的倒数均值
 *   负例准确率            该说「没有」时是否真的说了
 *   延迟                  p50 / p95
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { search, recall } from '../aiui/lib/retrieval.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const gold = JSON.parse(fs.readFileSync(path.join(ROOT, 'eval/gold.json'), 'utf8'));

const rows = [];
let positives = 0;
let negatives = 0;
let hit1 = 0;
let hit3 = 0;
let rrSum = 0;
let negOk = 0;
const latencies = [];

for (const item of gold.queries) {
  let ranked = [];
  let notice = '';
  const t0 = process.hrtime.bigint();

  let r = null;
  if (item.mode === 'recall') {
    r = recall(item.text);
    latencies.push(Number(process.hrtime.bigint() - t0) / 1e6);
    ranked = r.person ? [r.person.id] : [];
    if (!r.found) notice = '未找到该姓名';
  } else {
    r = search(item.text, { topN: 5 });
    latencies.push(Number(process.hrtime.bigint() - t0) / 1e6);
    ranked = r.matches.map(function (m) { return m.id; });
    notice = r.notice;
  }

  if (!item.accept.length) {
    negatives += 1;
    // 负例判定：必须给出「没有」的明确信号，而不是硬塞一个人
    const saidNo = item.mode === 'recall'
      ? ranked.length === 0
      : (!!notice || !r.confident || ranked.length === 0);
    if (saidNo) negOk += 1;
    rows.push({ id: item.id, text: item.text, ok: saidNo, rank: '-', notice: notice, top: ranked[0] || '-' });
    continue;
  }

  positives += 1;
  let rank = 0;
  for (let i = 0; i < ranked.length; i += 1) {
    if (item.accept.indexOf(ranked[i]) >= 0) { rank = i + 1; break; }
  }
  if (rank === 1) hit1 += 1;
  if (rank > 0 && rank <= 3) hit3 += 1;
  if (rank > 0) rrSum += 1 / rank;
  rows.push({ id: item.id, text: item.text, ok: rank > 0, rank: rank || '-', notice: notice, top: ranked[0] || '-' });
}

console.log('=== 逐条结果 ===');
for (const r of rows) {
  console.log(
    (r.ok ? '  OK   ' : '  MISS ') +
    r.id + '  rank=' + String(r.rank).padEnd(2) +
    ' top=' + String(r.top).padEnd(5) +
    ' ' + r.text + (r.notice ? '   [' + r.notice + ']' : '')
  );
}

latencies.sort(function (a, b) { return a - b; });
const pct = function (p) {
  const idx = Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length));
  return latencies[idx];
};

const metrics = {
  positives: positives,
  negatives: negatives,
  recall_at_1: positives ? hit1 / positives : 0,
  recall_at_3: positives ? hit3 / positives : 0,
  mrr: positives ? rrSum / positives : 0,
  negative_accuracy: negatives ? negOk / negatives : 0,
  latency_p50_ms: Math.round(pct(50) * 1000) / 1000,
  latency_p95_ms: Math.round(pct(95) * 1000) / 1000,
  samples: gold.queries.length
};

console.log('\n=== 汇总 ===');
console.log('  正例 ' + positives + ' 条 / 负例 ' + negatives + ' 条 / 合计 ' + gold.queries.length + ' 条');
console.log('  Recall@1        ' + (metrics.recall_at_1 * 100).toFixed(1) + '%  (' + hit1 + '/' + positives + ')');
console.log('  Recall@3        ' + (metrics.recall_at_3 * 100).toFixed(1) + '%  (' + hit3 + '/' + positives + ')');
console.log('  MRR             ' + metrics.mrr.toFixed(3));
console.log('  负例准确率      ' + (metrics.negative_accuracy * 100).toFixed(1) + '%  (' + negOk + '/' + negatives + ')');
console.log('  延迟 p50/p95    ' + metrics.latency_p50_ms.toFixed(3) + ' ms / ' + metrics.latency_p95_ms.toFixed(3) + ' ms');

if (!process.argv.includes('--no-report')) {
  const out = path.join(ROOT, 'eval/report.json');
  fs.writeFileSync(out, JSON.stringify({ generatedAt: new Date().toISOString(), metrics: metrics, rows: rows }, null, 2), 'utf8');
  console.log('\n  明细已写入 eval/report.json');
}

process.exit(metrics.recall_at_3 >= 0.9 && metrics.negative_accuracy >= 0.9 ? 0 : 1);
