"""
eval_v1.py — 用同一份 gold 评测集测 v1 规则引擎，拿到真实对比数字。

v1 在 archive/engine-v1.py（文件名带连字符，用 importlib 按路径加载）。
用途：路演时能说出「v1 是多少、v2 是多少」，而不是空口说升级了。
"""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
GOLD = BASE / "eval" / "gold.json"
V1 = BASE / "archive" / "engine-v1.py"

spec = importlib.util.spec_from_file_location("engine_v1", V1)
v1 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v1)

gold = json.loads(GOLD.read_text(encoding="utf-8"))


def main() -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except AttributeError:
        pass

    positives = 0
    hit1 = 0
    hit3 = 0
    rows = []

    for item in gold["queries"]:
        if not item["accept"]:
            continue
        positives += 1

        if item["mode"] == "recall":
            result = v1.recall_person(item["text"])
            ids = [result["person"]["id"]] if result.get("found") and result.get("person") else []
        else:
            result = v1.find_people(item["text"], top_n=5)
            ids = [m["id"] for m in result.get("matches") or []]

        rank = 0
        for i, pid in enumerate(ids):
            if pid in item["accept"]:
                rank = i + 1
                break
        if rank == 1:
            hit1 += 1
        if 0 < rank <= 3:
            hit3 += 1
        rows.append((item["id"], item["text"], ids[:3], rank))

    print("=== v1 规则引擎在同一 gold 集上的表现 ===")
    for rid, text, ids, rank in rows:
        print("  %s rank=%s top=%s  %s" % (rid, rank or "-", ",".join(ids) or "-", text))

    print("\n=== 对比 ===")
    print("  正例数      %d" % positives)
    print("  v1 Recall@1 %.1f%%  (%d/%d)" % (hit1 / positives * 100, hit1, positives))
    print("  v1 Recall@3 %.1f%%  (%d/%d)" % (hit3 / positives * 100, hit3, positives))

    out = BASE / "eval" / "v1_report.json"
    out.write_text(json.dumps({
        "positives": positives,
        "recall_at_1": round(hit1 / positives, 4),
        "recall_at_3": round(hit3 / positives, 4),
        "rows": [{"id": r[0], "text": r[1], "ids": r[2], "rank": r[3]} for r in rows],
    }, ensure_ascii=False, indent=2), encoding="utf-8")
    print("  明细已写入 eval/v1_report.json")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
