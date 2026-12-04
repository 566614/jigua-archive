"""
search_engine.py — 后端检索引擎，与 aiui/lib/retrieval.js 同一套算法、同一份参数。

为什么要写两份：AIUI 智能体跑的是 JS，后端服务跑的是 Python。
两边共用 server/kb.json 与 kb/lexicon.json，并由 eval/cross_check.py 逐条比对排序结果，
任何一侧改动导致排序漂移都会被抓出来。
"""

from __future__ import annotations

import json
import math
import re
from datetime import date
from pathlib import Path
from typing import Any

BASE = Path(__file__).resolve().parent.parent
KB_PATH = BASE / "server" / "kb.json"
LEXICON_PATH = BASE / "kb" / "lexicon.json"

K1 = 1.2
B = 0.75
CJK_RE = re.compile(r"[\u4e00-\u9fa5]")
ASCII_RE = re.compile(r"[a-z0-9]")

CONFIDENCE_FLOOR = 50

FIND_WORDS = ["找", "谁", "有没有", "推荐", "介绍", "认识", "能帮我", "帮我", "找个", "找人"]
RECALL_WORDS = ["查", "档案", "调档", "资料", "是谁", "叫什么", "看看", "查一下"]


def _load():
    kb = json.loads(KB_PATH.read_text(encoding="utf-8"))
    lex = json.loads(LEXICON_PATH.read_text(encoding="utf-8"))
    return kb, lex


KB, LEX = _load()
PEOPLE: list[dict[str, Any]] = KB["people"]
CHUNKS: list[dict[str, Any]] = KB["chunks"]
META: dict[str, Any] = KB["meta"]

FIELD_WEIGHT = LEX.get("fieldWeight") or {"identity": 1.0, "cares": 0.9, "relation": 0.55}
W = LEX.get("weights") or {"bm25Max": 35, "city": 18, "concept": 32, "warmth": 10, "circle": 5}
CIRCLE_WEIGHT = LEX.get("circleWeight") or {}
CIRCLE_CN = LEX.get("circleCN") or {}
CONCEPTS = LEX.get("concepts") or {}
PROVINCES = LEX.get("provinces") or {}
CITY_ALIAS = LEX.get("cityAlias") or {}


# --------------------------------------------------------------------------- #
# 分词：与 JS 端逐字对齐（中文二元组 + 单字，英文数字按词）
# --------------------------------------------------------------------------- #
def tokenize(text: str) -> list[str]:
    tokens: list[str] = []
    src = str(text or "").lower()
    i = 0
    n = len(src)
    while i < n:
        ch = src[i]
        if ASCII_RE.match(ch):
            j = i
            while j < n and ASCII_RE.match(src[j]):
                j += 1
            word = src[i:j]
            if len(word) > 1 or word.isdigit():
                tokens.append(word)
            i = j
            continue
        if CJK_RE.match(ch):
            j = i
            while j < n and CJK_RE.match(src[j]):
                j += 1
            run = src[i:j]
            if len(run) == 1:
                tokens.append(run)
            else:
                for k in range(len(run)):
                    tokens.append(run[k])
                    if k + 1 < len(run):
                        tokens.append(run[k:k + 2])
            i = j
            continue
        i += 1
    return tokens


DOC_TOKENS: list[list[str]] = []
DOC_LEN: list[int] = []
DF: dict[str, int] = {}
POSTINGS: dict[str, dict[int, int]] = {}
AVG_LEN = 0.0

for _d, _chunk in enumerate(CHUNKS):
    _tokens = tokenize(_chunk["text"])
    DOC_TOKENS.append(_tokens)
    DOC_LEN.append(len(_tokens))
    _seen = set()
    for _tok in _tokens:
        if _tok not in _seen:
            _seen.add(_tok)
            DF[_tok] = DF.get(_tok, 0) + 1
        POSTINGS.setdefault(_tok, {})
        POSTINGS[_tok][_d] = POSTINGS[_tok].get(_d, 0) + 1

AVG_LEN = (sum(DOC_LEN) / len(CHUNKS)) if CHUNKS else 1.0


def _idf(token: str) -> float:
    df = DF.get(token, 0)
    n = len(CHUNKS)
    return math.log(1 + (n - df + 0.5) / (df + 0.5))


def bm25_scores(query_tokens: list[str]) -> list[float]:
    scores = [0.0] * len(CHUNKS)
    counted = set()
    for token in query_tokens:
        if token in counted:
            continue
        counted.add(token)
        posting = POSTINGS.get(token)
        if not posting:
            continue
        weight = _idf(token)
        for d, tf in posting.items():
            length = DOC_LEN[d] or 1
            denom = tf + K1 * (1 - B + B * length / AVG_LEN)
            scores[d] += weight * (tf * (K1 + 1) / denom)
    return scores


# --------------------------------------------------------------------------- #
# 查询理解
# --------------------------------------------------------------------------- #
CITY_LIST = list(META.get("cities") or [])


def classify(text: str) -> str:
    raw = str(text or "").strip()
    if not raw:
        return "empty"
    has_find = any(w in raw for w in FIND_WORDS)
    has_recall = any(w in raw for w in RECALL_WORDS)
    if has_find and not has_recall:
        return "find"
    if has_recall and not has_find:
        return "recall"
    if has_find and has_recall:
        # JS 的 raw.length 按 UTF-16 码元计数，Python len() 按 Unicode 码点。
        # 含 emoji 的口语会因此走不同意图分支（实测「找查😀一二三四五六七」），
        # 这里显式换算成 UTF-16 长度，端侧是权威实现。
        utf16_units = len(raw.encode('utf-16-le', 'surrogatepass')) // 2
        return "find" if utf16_units > 10 else "recall"
    return "unknown"


def extract_city(text: str) -> dict[str, Any]:
    raw = str(text or "")
    for city in CITY_LIST:
        if city and city in raw:
            return {"city": city, "cities": [city], "via": "direct"}
    for alias, city in CITY_ALIAS.items():
        if alias in raw:
            return {"city": city, "cities": [city], "via": "alias"}
    for province, cities in PROVINCES.items():
        if province in raw:
            return {"city": province, "cities": list(cities), "via": "province"}
    return {"city": "", "cities": [], "via": ""}


def extract_concepts(text: str) -> list[str]:
    lowered = str(text or "").lower()
    hits = []
    for name, syns in CONCEPTS.items():
        for syn in syns:
            if str(syn).lower() in lowered:
                hits.append(name)
                break
    return hits


PERSON_TEXT: dict[str, str] = {}
for _chunk in CHUNKS:
    PERSON_TEXT[_chunk["pid"]] = (PERSON_TEXT.get(_chunk["pid"], "") + " " + _chunk["text"]).lower()


def _concept_hit(person_text: str, concept: str) -> bool:
    return any(str(s).lower() in person_text for s in CONCEPTS.get(concept, []))


def _warmth(person: dict[str, Any]) -> int:
    try:
        value = float(person.get("warmth"))
        return int(max(0, min(100, value)))
    except (TypeError, ValueError):
        pass
    try:
        freq = float(person.get("freqDays"))
    except (TypeError, ValueError):
        return 40
    if freq <= 7:
        return 95
    if freq <= 30:
        return 80
    if freq <= 90:
        return 60
    if freq <= 180:
        return 40
    return 20


# --------------------------------------------------------------------------- #
# 主入口
# --------------------------------------------------------------------------- #
def search(query: str, top_n: int = 10) -> dict[str, Any]:
    raw = str(query or "").strip()
    city_info = extract_city(raw)
    concepts = extract_concepts(raw)

    base_tokens = tokenize(raw)
    expanded: list[str] = []
    seen = set()
    for tok in base_tokens:
        if tok not in seen:
            seen.add(tok)
            expanded.append(tok)
    for concept in concepts:
        for syn in CONCEPTS.get(concept, []):
            for tok in tokenize(syn):
                if tok not in seen:
                    seen.add(tok)
                    expanded.append(tok)

    bm25 = bm25_scores(expanded)

    per_person: dict[str, float] = {}
    for d, chunk in enumerate(CHUNKS):
        pid = chunk["pid"]
        value = bm25[d] * FIELD_WEIGHT.get(chunk["field"], 0.5)
        if pid not in per_person or value > per_person[pid]:
            per_person[pid] = value

    K = 4.0
    results = []
    for person in PEOPLE:
        pid = person["id"]
        text = PERSON_TEXT.get(pid, "")
        bm_norm = W["bm25Max"] * (1 - math.exp(-per_person.get(pid, 0.0) / K))

        city_score = 0.0
        city_reason = ""
        for target in city_info["cities"]:
            p_city = person.get("city") or ""
            if target and (target in p_city or (p_city and p_city in target)):
                city_score = W["city"]
                city_reason = (city_info["city"] + "·" + target) if city_info["via"] == "province" else target
                break

        concept_reasons = []
        concept_score = 0.0
        for concept in concepts:
            if _concept_hit(text, concept):
                concept_reasons.append(concept)
                concept_score = W["concept"] * 0.8 + (len(concept_reasons) - 1) * (W["concept"] * 0.1)
        concept_score = min(concept_score, W["concept"])
        concept_score = round(concept_score, 1)

        warmth = _warmth(person)
        warmth_score = warmth / 100 * W["warmth"]
        circle_score = CIRCLE_WEIGHT.get(person.get("circle"), 0)

        total = bm_norm + city_score + concept_score + warmth_score + circle_score

        reasons = []
        if city_reason:
            reasons.append("城市：" + city_reason)
        if concept_reasons:
            reasons.append("能力：" + "/".join(concept_reasons))
        warmth_tag = "热" if warmth >= 80 else ("温" if warmth >= 55 else "冷")
        reasons.append("关系：" + CIRCLE_CN.get(person.get("circle"), person.get("circle") or "未分组") + "·" + warmth_tag)

        results.append({
            "id": pid,
            "name": person["name"],
            "city": person.get("city") or "",
            "skill": person.get("skill") or "",
            "circle": CIRCLE_CN.get(person.get("circle"), person.get("circle") or "未分组"),
            "warmth": warmth,
            # JS Math.round 是四舍五入（.5 进一），Python round 是银行家舍入。
            # nearby 里已修过，这里必须同步，否则 total 落在 x.5 时两端分数差 1。
            "score": int(max(0, min(100, math.floor(total + 0.5)))),
            "detail": {
                "bm25": round(bm_norm, 1),
                "city": city_score,
                "concept": concept_score,
                "warmth": round(warmth_score, 1),
                "circle": circle_score,
            },
            "reasons": reasons,
            "conceptHits": concept_reasons,
        })

    results.sort(key=lambda r: (-r["score"], -r["warmth"], r["name"]))

    matched_city = any(r["detail"]["city"] > 0 for r in results) if city_info["cities"] else False
    matched_concepts = [c for c in concepts if any(c in r["conceptHits"] for r in results)]
    missed_concepts = [c for c in concepts if c not in matched_concepts]

    notices = []
    if city_info["cities"] and not matched_city:
        notices.append("档案里暂无%s的人，下面按能力与关系推荐" % city_info["city"])
    if city_info["cities"] and results and results[0]["detail"]["city"] == 0:
        notices.append("你要的%s没有更合适的人，最接近的是%s·%s" % (
            city_info["city"], results[0]["city"] or "异地", results[0]["name"]))
    if missed_concepts:
        notices.append("暂无「%s」的档案，下面按相近能力推荐" % "、".join(missed_concepts))

    best_score = results[0]["score"] if results else 0
    confident = best_score >= CONFIDENCE_FLOOR
    if not confident and not notices:
        notices.append("档案里没有这类人，换个说法或城市试试")

    matches = []
    for item in results[: max(0, top_n)]:
        copy = dict(item)
        copy.pop("conceptHits", None)
        matches.append(copy)

    return {
        "query": raw,
        "kind": "find",
        "extracted": {
            "city": city_info["city"],
            "cities": city_info["cities"],
            "concepts": concepts,
            "tokens": len(expanded),
        },
        "notice": "；".join(notices),
        "confident": confident,
        "matches": matches,
    }


def _care_brief(person: dict[str, Any], limit: int = 14) -> str:
    raw = re.sub(r"[《》()（）\[\]【】「」]", "", str(person.get("cares") or "")).strip()
    if not raw:
        return ""
    first = re.split(r"[，,、；;。]", raw)[0].strip() or raw
    return first[:limit]


def _rel_brief(how_met: str) -> str:
    raw = str(how_met or "").strip()
    if not raw:
        return ""
    for key, value in (("同学", "老同学"), ("同事", "前同事"), ("合作", "合作过"),
                       ("活动", "活动认识"), ("实习", "实习认识"), ("互联网", "网上认识"),
                       ("小红书", "小红书认识")):
        if key in raw:
            return value
    return raw[:6]


def _identity_line(person: dict[str, Any]) -> str:
    parts = []
    if person.get("company"):
        parts.append(person["company"])
    if person.get("position"):
        parts.append(person["position"])
    if person.get("categories"):
        parts.append(" / ".join(person["categories"]))
    if not parts:
        parts.append(CIRCLE_CN.get(person.get("circle"), "联系人"))
    return " ".join(parts)


def _relationship_line(person: dict[str, Any]) -> str:
    parts = []
    circle = person.get("circle")
    if circle:
        parts.append(CIRCLE_CN.get(circle, circle))
    if person.get("howMet"):
        parts.append(person["howMet"])
    if person.get("lastContact"):
        parts.append("最近联系：" + str(person["lastContact"]))
    return "｜".join(parts) if parts else "关系未记录"


def _opening(person: dict[str, Any]) -> str:
    how = _rel_brief(person.get("howMet"))
    care = _care_brief(person, 12)
    head = (how + "，") if how and how not in ("网上认识", "活动认识") else ""
    if care:
        return head + "一直记得你挺看重" + care + "。最近有件事想找你参谋下，方便聊聊吗？"
    return head + "好久没联系啦，最近有件事想找你聊聊，方便吗？"


def build_profile(person: dict[str, Any], score: float) -> dict[str, Any]:
    """把原始档案整理成控制台 / 后端客户能直接渲染的档案卡。"""
    return {
        "id": person.get("id"),
        "name": person["name"],
        "identity": _identity_line(person),
        "relationship": _relationship_line(person),
        "cares": _care_brief(person, 20) or "未记录",
        "opening": _opening(person),
        "matchScore": round(score, 2),
    }


def _bigrams(text: str) -> list[str]:
    s = str(text or "")
    out = [s[i:i + 2] for i in range(len(s) - 1)]
    return out or [s]


def dice(a: str, b: str) -> float:
    A = _bigrams(a)
    Bg = _bigrams(b)
    if not A or not Bg:
        return 0.0
    pool: dict[str, int] = {}
    for item in A:
        pool[item] = pool.get(item, 0) + 1
    hit = 0
    for item in Bg:
        if pool.get(item):
            pool[item] -= 1
            hit += 1
    return 2 * hit / (len(A) + len(Bg))


def recall(query: str) -> dict[str, Any]:
    raw = re.sub(r"^(查一下|查|看看|调档)", "", str(query or "").strip()).strip()
    scored = []
    for person in PEOPLE:
        labels = [person["name"]] + list(person.get("alias") or [])
        best = 0.0
        via = ""
        for label in labels:
            label = str(label or "")
            if not label:
                continue
            if raw == label:
                value = 1.0
            elif label in raw or raw in label:
                value = 0.85
            else:
                value = dice(raw, label) * 0.9
            if value > best:
                best = value
                via = label
        scored.append({"person": person, "score": best, "label": via})
    scored.sort(key=lambda s: -s["score"])

    top = scored[0] if scored else None
    found = bool(top and top["score"] >= 0.5)
    return {
        "query": raw,
        "kind": "recall",
        "found": found,
        "score": round(top["score"], 2) if top else 0,
        "person": build_profile(top["person"], top["score"]) if found else {},
        "matchedLabel": top["label"] if found else "",
        "candidates": [
            {"name": s["person"]["name"], "score": round(s["score"], 2)}
            for s in scored[:3] if s["score"] >= 0.4
        ],
    }


SITUATIONAL_WORDS = [
    "这人", "这位", "这个人", "那位", "那个", "对面", "旁边", "眼前", "面前",
    "刚才那", "刚那", "站在我", "走过来", "跟我打招呼", "我认识吗", "这人是谁",
]
BLANK_WORDS = [
    "不记得", "想不起来", "脸熟", "眼熟", "好像见过", "忘了叫啥", "叫不上名字",
    "记不清", "认不出", "记不住",
]

RECOGNITION = {"zhijiao": 0.55, "core": 0.75, "acquaint": 1.0, "known": 1.05, "weak": 1.1}


def is_situational(text: str) -> bool:
    """与 JS 侧 isSituational 同一套判断。"""
    raw = str(text or "").strip()
    if not raw:
        return False
    if any(w in raw for w in BLANK_WORDS):
        return True
    if not any(w in raw for w in SITUATIONAL_WORDS):
        return False
    if extract_city(raw)["cities"]:
        return False
    if extract_concepts(raw):
        return False
    return True


def days_since(date_str: str) -> int:
    """距今天数。用 date 对象直接相减，不依赖字符串解析的时区行为。"""
    m = re.match(r"^(\d{4})-(\d{1,2})-(\d{1,2})$", str(date_str or "").strip())
    if not m:
        return -1
    try:
        then = date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except ValueError:
        return -1
    diff = (date.today() - then).days
    return 0 if diff < 0 else diff


def _meet_weight(how_met: str) -> float:
    how = str(how_met or "")
    if not how:
        return 0.6
    if "现在工作" in how:
        return 1.2
    if "同组" in how or "同事" in how:
        return 1.0
    if "同一层" in how or "楼下" in how or "店" in how or "摊" in how:
        return 1.1
    if "同学" in how:
        return 0.9
    if "活动" in how or "项目" in how or "黑客松" in how or "选修课" in how:
        return 0.9
    if "家人" in how or "表哥" in how or "亲戚" in how:
        return 0.8
    if "老师" in how or "课程" in how:
        return 0.7
    if any(w in how for w in ("私信", "评论", "小红", "群", "网上", "互联网")):
        return 0.35
    return 0.6


def _safety_opener(person: dict[str, Any]) -> str:
    """不露馅的开场白：不含姓名、不含具体事实，但能逼对方自己补信息。
    与 JS 侧 safetyOpener 同一套分支。"""
    how = str(person.get("howMet") or "")
    if "家人" in how or "亲戚" in how:
        return "最近还好吧，家里都挺顺的？"
    if "同学" in how:
        return "好久没见，你现在在哪儿呢？"
    if "工作" in how or "同组" in how or "同事" in how:
        return "最近还在原来那边忙吗？"
    if any(w in how for w in ("黑客松", "项目", "活动", "合作")):
        return "上次那事儿之后就没联系，后来还顺吗？"
    if any(w in how for w in ("私信", "小红", "群", "评论")):
        return "好久没聊了，最近在忙什么？"
    if any(w in how for w in ("店", "摊", "同一层")):
        return "哎，最近还忙吗？"
    return "哎，好久不见，最近怎么样？"


def nearby(city: str = "", top_n: int = 3) -> dict[str, Any]:
    """场景候选：P(最近联系) × P(能偶遇) × P(认不出)，与 JS 侧 nearby 完全一致。"""
    city = str(city or "").strip()
    top_n = max(0, min(int(top_n or 3), 100))
    rows: list[dict[str, Any]] = []

    for person in PEOPLE:
        if city and city not in str(person.get("city") or ""):
            continue

        days = days_since(person.get("lastContact", ""))
        if days < 0:
            fresh = 0
        elif days <= 7:
            fresh = 50
        elif days <= 30:
            fresh = 40
        elif days <= 60:
            fresh = 25
        elif days <= 120:
            fresh = 12
        else:
            fresh = 4

        warm = (_warmth(person) / 100) * 30
        complete = (4 if person.get("city") else 0) + (4 if person.get("howMet") else 0)
        unknown = RECOGNITION.get(str(person.get("circle") or ""), 1.0)
        meet = _meet_weight(person.get("howMet", ""))

        # JS 的 Math.round 是四舍五入（.5 进一），Python round 是银行家舍入，必须手写才一致
        score = int(math.floor((fresh + warm + complete) * unknown * meet + 0.5))

        rows.append({"person": person, "days": days, "score": score})

    # tie-break 用 _warmth() 的 clamp 值，与 JS 侧 warmthOf() 同源
    rows.sort(key=lambda r: (-r["score"], -_warmth(r["person"]), str(r["person"]["id"])))

    return {
        "kind": "nearby",
        "city": city,
        "pool": len(rows),
        "items": [
            {
                "person": build_profile(r["person"], r["score"]),
                "days": r["days"],
                "score": r["score"],
                "safety": _safety_opener(r["person"]),
            }
            for r in rows[:top_n]
        ],
    }


STATS = {
    "version": META["version"],
    "built": META["built"],
    "people": META["people"],
    "chunks": META["chunks"],
    "entries": len(POSTINGS),
    "avgChunkLen": round(AVG_LEN, 1),
}
