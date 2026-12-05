"""
cross_check.py — 校验 Python 后端与 JS 端检索引擎排序一致。

做法：用 node 跑线上那份 retrieval.js 拿到 30 条 gold 查询的排序，
再用 server/search_engine.py 跑同样查询，逐条比对 top1 与 top3 集合。

任何一条不一致都说明两份实现漂移，必须修到一致再交付。
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
GOLD = BASE / "eval" / "gold.json"

sys.path.insert(0, str(BASE / "server"))
import search_engine as engine  # noqa: E402


NODE_DUMP = r"""
import fs from 'node:fs';
import { search, recall, nearby } from './aiui/lib/retrieval.js';
const gold = JSON.parse(fs.readFileSync('./eval/gold.json', 'utf8'));
const out = {};
for (const item of gold.queries) {
  if (item.mode === 'recall') {
    const r = recall(item.text);
    out[item.id] = { ids: r.person ? [r.person.id] : [], confident: r.found };
  } else {
    const r = search(item.text, { topN: 5 });
    out[item.id] = { ids: r.matches.map(m => m.id), confident: r.confident };
  }
}
out.__nearby = {};
for (const c of ['', '深圳', '成都', '上海', '北京', '长沙']) {
  const r = nearby({ city: c, topN: 5 });
  out.__nearby[c || '_'] = r.items.map(it => ({ id: it.person.id, score: it.score, days: it.days }));
}
process.stdout.write(JSON.stringify(out));
"""


def main() -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except AttributeError:
        pass

    proc = subprocess.run(
        ["node", "--input-type=module", "-e", NODE_DUMP],
        cwd=str(BASE),
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=120,
    )
    if proc.returncode != 0:
        print("FATAL node 侧执行失败：", file=sys.stderr)
        print(proc.stderr[:2000], file=sys.stderr)
        return 2

    js = json.loads(proc.stdout)
    gold = json.loads(GOLD.read_text(encoding="utf-8"))

    same_top1 = 0
    same_top3 = 0
    total = 0
    rows = []

    for item in gold["queries"]:
        if item["mode"] == "recall":
            r = engine.recall(item["text"])
            py_ids = [r["person"]["id"]] if r["found"] and r["person"] else []
            py_conf = r["found"]
        else:
            r = engine.search(item["text"], top_n=5)
            py_ids = [m["id"] for m in r["matches"]]
            py_conf = r["confident"]

        js_ids = js[item["id"]]["ids"]
        js_conf = js[item["id"]]["confident"]

        total += 1
        top1_ok = (py_ids[:1] == js_ids[:1])
        top3_ok = (set(py_ids[:3]) == set(js_ids[:3]))
        conf_ok = (py_conf == js_conf)

        if top1_ok:
            same_top1 += 1
        if top3_ok:
            same_top3 += 1

        rows.append({
            "id": item["id"],
            "text": item["text"],
            "js": js_ids[:3],
            "py": py_ids[:3],
            "top1": top1_ok,
            "top3": top3_ok,
            "conf": conf_ok,
        })

    print("=== 一致性逐条比对 ===")
    bad = 0
    for row in rows:
        flag = "OK  "
        if not (row["top1"] and row["top3"] and row["conf"]):
            flag = "DIFF"
            bad += 1
        print("  %s %s  js=%s  py=%s  %s" % (
            flag, row["id"], ",".join(row["js"]) or "-", ",".join(row["py"]) or "-", row["text"]))

    print("\n=== 汇总 ===")
    print("  查询数        %d" % total)
    print("  top1 一致      %d/%d" % (same_top1, total))
    print("  top3 一致      %d/%d" % (same_top3, total))
    print("  置信度一致     %d/%d" % (sum(1 for r in rows if r["conf"]), total))

    print("\n=== 临场候选 nearby 一致性 ===")
    nb_rows = []
    nb_bad = 0
    for key, js_items in (js.get("__nearby") or {}).items():
        city = "" if key == "_" else key
        py = engine.nearby(city=city, top_n=5)
        py_items = [{"id": it["person"]["id"], "score": it["score"], "days": it["days"]}
                    for it in py["items"]]
        same = py_items == js_items
        if not same:
            nb_bad += 1
        print("  %s %-4s js=%s py=%s" % (
            "OK  " if same else "DIFF",
            city or "全国",
            ",".join("%s(%s)" % (i["id"], i["score"]) for i in js_items) or "-",
            ",".join("%s(%s)" % (i["id"], i["score"]) for i in py_items) or "-"))
        nb_rows.append({"city": city, "js": js_items, "py": py_items, "same": same})

    print("  nearby 一致      %d/%d" % (len(nb_rows) - nb_bad, len(nb_rows)))

    if "--no-report" not in sys.argv:
        out = BASE / "eval" / "cross_check.json"
        out.write_text(json.dumps({"total": total, "top1": same_top1, "top3": same_top3,
                                   "nearby": nb_rows, "rows": rows},
                                  ensure_ascii=False, indent=2), encoding="utf-8")
        print("  明细已写入 eval/cross_check.json")

    return 0 if (bad == 0 and nb_bad == 0) else 1


if __name__ == "__main__":
    raise SystemExit(main())
