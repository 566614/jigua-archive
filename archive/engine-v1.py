"""
engine.py - Jigua Archive Eye offline local rule engine.

Design constraints:
  * 100% offline: no HTTP calls, no AI API, no biometric input.
  * Standard library only, keyword/rule based, no ML model.
  * Public functions return plain dict/list objects that are JSON serializable.

Public API:
  load_archive(path=None) -> dict
  find_people(query, top_n=3, people=None, source=None) -> dict
  build_invitation(person) -> str
  recall_person(name_or_alias, people=None, source=None) -> dict
  format_profile_card(recall_result) -> list[str]
"""

from __future__ import annotations

import difflib
import json
import re
import sys
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent.parent
ARCHIVE_PATH = BASE_DIR / "data" / "archive.json"

# Anonymized development sample derived from the 6-person export.
# All real personal names and contact handles are replaced with aliases.
SAMPLE_PEOPLE: list[dict[str, Any]] = [
    {
        "id": "p1",
        "name": "沐沐",
        "circle": "zhijiao",
        "categories": ["亲密朋友"],
        "tags": ["闺蜜", "情绪支持"],
        "lastContact": "昨天",
        "alias": ["小沐", "满满"],
        "company": "湖南大学",
        "position": "测绘专业",
        "city": "湖南长沙",
        "contact": "微信：anon_001",
        "howMet": "高中同学",
        "cares": "小细节的情感价值",
        "freqDays": 30,
    },
    {
        "id": "p2",
        "name": "知夏",
        "circle": "zhijiao",
        "categories": ["亲密朋友", "同学校友"],
        "tags": [],
        "alias": ["夏夏"],
        "company": "武汉科技大学",
        "position": "集成电路专业",
        "city": "武汉",
        "howMet": "初中的时候认识",
        "cares": "天官赐福之类的",
        "note": "之前过生日的时候，送我 200 往上的玩偶，还给我写过很多信",
        "lastContact": "未记录",
        "freqDays": 30,
    },
    {
        "id": "p3",
        "name": "云舒",
        "circle": "zhijiao",
        "categories": ["亲密朋友", "同学校友"],
        "tags": [],
        "alias": ["阿云"],
        "company": "北京理工大学",
        "position": "卓越班",
        "city": "北京",
        "howMet": "高中同学",
        "note": "喜欢明星常华森",
        "lastContact": "未记录",
        "freqDays": 30,
    },
    {
        "id": "p4",
        "name": "星野",
        "circle": "core",
        "categories": ["同学校友"],
        "tags": [],
        "alias": ["阿星"],
        "cares": "钟离、达达利亚，喜欢玩《原神》、《崩铁》",
        "note": "极度看重情感，情感大于理性，内向。生日的时候还给我送了我喜欢的人物的痛包。",
        "lastContact": "未记录",
        "freqDays": 30,
    },
    {
        "id": "p5",
        "name": "小鹿",
        "circle": "xiangshi",
        "categories": ["合作伙伴", "同行或创业者"],
        "tags": ["一人公司"],
        "alias": ["鹿鹿"],
        "howMet": "互联网",
        "resources": "一人公司，面试",
        "lastContact": "未记录",
        "freqDays": 30,
    },
    {
        "id": "p6",
        "name": "砚舟",
        "circle": "shuren",
        "categories": ["导师前辈"],
        "tags": [],
        "alias": ["阿砚"],
        "company": "华东师范大学",
        "position": "生物专业",
        "city": "上海",
        "howMet": "之前在小红书上刷到他的志愿课",
        "resources": "懂得很多，公众号、私域运营都会，高考志愿课这方面也会，理财方面也会",
        "cares": "赚钱变现，理想情怀，人非常好",
        "note": "之前给我送了一个 399 的优志愿会员，还教我们公众号运营知识，都是干货",
        "lastContact": "未记录",
        "freqDays": 30,
    },
]

CITY_KEYWORDS = [
    "深圳", "北京", "上海", "广州", "杭州", "成都", "南京", "武汉", "长沙",
    "西安", "重庆", "苏州", "天津", "厦门", "青岛", "大连", "宁波", "无锡",
    "东莞", "佛山", "合肥", "郑州", "昆明", "贵阳", "福州", "济南", "沈阳",
    "哈尔滨", "长春", "石家庄", "太原", "南昌", "南宁", "海口", "珠海",
    "惠州", "中山", "温州", "嘉兴", "绍兴", "东莞",
]

PROVINCES = [
    "湖南", "湖北", "河南", "河北", "山东", "山西", "江苏", "浙江", "四川",
    "安徽", "福建", "江西", "辽宁", "吉林", "黑龙江", "云南", "贵州", "陕西",
    "甘肃", "青海", "海南", "内蒙古", "广西", "西藏", "宁夏", "新疆",
]

# concept -> synonyms; matches both the query and the archive fields.
SKILL_KEYWORDS: dict[str, list[str]] = {
    "前端": ["前端", "vue", "react", "h5", "网页", "页面", "javascript"],
    "后端": ["后端", "服务端", "java", "python", "golang", "node", "数据库"],
    "开发": ["开发", "编程", "代码", "程序员", "全栈"],
    "设计": ["设计", "ui", "ux", "视觉", "海报", "美工"],
    "运营": ["运营", "公众号", "私域", "社群", "内容", "小红书", "涨粉", "用户增长"],
    "医院资源": ["医院", "医疗", "看病", "就医", "挂号", "医生", "健康"],
    "面试求职": ["面试", "招聘", "求职", "找工作", "简历", "内推", "一人公司"],
    "理财变现": ["理财", "投资", "基金", "赚钱", "变现", "副业"],
    "高考志愿": ["志愿", "高考", "填报", "选校", "报考"],
    "情感支持": ["情感", "情绪", "倾听", "心理", "聊天", "陪伴"],
    "测绘地理": ["测绘", "地图", "gis", "遥感"],
    "芯片半导体": ["集成电路", "芯片", "半导体", "微电子"],
    "生物医学": ["生物", "基因", "实验", "制药"],
}

CIRCLE_CN = {
    "zhijiao": "至交",
    "core": "核心圈",
    "xiangshi": "相识",
    "shuren": "熟人",
    "acquaint": "认识",
    "known": "相识",
    "weak": "弱关系",
}

CIRCLE_BONUS = {
    "zhijiao": 6, "core": 5, "xiangshi": 3, "shuren": 2,
    "acquaint": 2, "known": 2, "weak": 1,
}

BASE_SCORE = 8.0
CITY_WEIGHT = 38.0
CONCEPT_WEIGHT = 24.0
RESOURCE_EXTRA = 6.0


# --------------------------------------------------------------------------- #
# Data loading and normalization
# --------------------------------------------------------------------------- #
def _normalize_person(raw: dict[str, Any]) -> dict[str, Any]:
    """Normalize one archive record into the internal schema."""
    p = dict(raw or {})

    alias = p.get("alias") or []
    if isinstance(alias, str):
        alias = [alias]
    p["alias"] = [str(a).strip() for a in alias if str(a).strip()]

    tags = p.get("tags") or []
    if isinstance(tags, str):
        tags = [tags]
    p["tags"] = [str(t).strip() for t in tags if str(t).strip()]

    resources = p.get("resources") or p.get("resource") or ""
    if isinstance(resources, list):
        resources = "，".join(str(x) for x in resources)
    p["resources"] = str(resources)
    p["skill"] = str(p.get("skill") or "")

    try:
        p["freqDays"] = int(p.get("freqDays")) if p.get("freqDays") not in (None, "") else None
    except (TypeError, ValueError):
        p["freqDays"] = None

    p["name"] = str(p.get("name") or "未命名").strip()
    p["city"] = str(p.get("city") or "").strip()
    p["circle"] = str(p.get("circle") or "").strip()
    p["howMet"] = str(p.get("howMet") or "").strip()
    p["cares"] = str(p.get("cares") or "").strip()
    p["note"] = str(p.get("note") or "").strip()
    p["lastContact"] = str(p.get("lastContact") or "").strip()
    p["company"] = str(p.get("company") or "").strip()
    p["position"] = str(p.get("position") or "").strip()
    cats = p.get("categories") or []
    if isinstance(cats, str):
        cats = [cats]
    p["categories"] = [str(c).strip() for c in cats if str(c).strip()]
    return p


def load_archive(path: str | Path | None = None) -> dict[str, Any]:
    """Load data/archive.json when present, otherwise use the anonymized sample."""
    target = Path(path) if path else ARCHIVE_PATH
    source = "archive"
    if target.exists():
        try:
            payload = json.loads(target.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            payload = {}
        if isinstance(payload, list):
            raw_people = payload
        elif isinstance(payload, dict):
            raw_people = payload.get("people") or []
        else:
            raw_people = []
    else:
        raw_people = SAMPLE_PEOPLE
        source = "sample"

    people = [_normalize_person(p) for p in raw_people if isinstance(p, dict)]
    return {
        "source": source,
        "path": str(target),
        "count": len(people),
        "people": people,
    }


def _resolve_context(people: list[dict[str, Any]] | None, source: str | None) -> dict[str, Any]:
    if people is None:
        data = load_archive()
        return {"people": data["people"], "source": source or data["source"]}
    return {
        "people": [_normalize_person(p) for p in people if isinstance(p, dict)],
        "source": source or "custom",
    }


# --------------------------------------------------------------------------- #
# Keyword helpers
# --------------------------------------------------------------------------- #
def _contains(text: str, token: str) -> bool:
    """Substring check for CJK, word-boundary check for short ASCII tokens."""
    if not text or not token:
        return False
    if re.fullmatch(r"[a-z0-9]+", token, flags=re.IGNORECASE):
        pattern = r"(?<![a-z0-9])" + re.escape(token) + r"(?![a-z0-9])"
        return re.search(pattern, text, flags=re.IGNORECASE) is not None
    return token in text


def _city_variants(city: str) -> list[str]:
    variants = [city]
    for province in PROVINCES:
        if city.startswith(province) and len(city) - len(province) >= 2:
            variants.append(city[len(province):])
    return [v for v in dict.fromkeys(variants) if v]


def _extract_city(query: str, people: list[dict[str, Any]]) -> str | None:
    for city in CITY_KEYWORDS:
        if city in query:
            return city
    for person in people:
        for variant in _city_variants(person.get("city") or ""):
            if variant in query:
                return variant
    match = re.search(r"(?:在|去|到|来自|住)\s*([\u4e00-\u9fa5]{2,4}?)(?:市|找|有|的|话)", query)
    return match.group(1) if match else None


def _extract_concepts(query: str) -> list[str]:
    lowered = query.lower()
    return [name for name, syns in SKILL_KEYWORDS.items() if any(_contains(lowered, s) for s in syns)]


def _concept_match(person: dict[str, Any], concept: str) -> tuple[bool, bool]:
    """Return (matched, via_resources)."""
    syns = SKILL_KEYWORDS.get(concept, [])
    resources = person.get("resources") or ""
    tags = " ".join(person.get("tags") or [])
    categories = " ".join(person.get("categories") or [])
    extra = " ".join(str(person.get(k) or "") for k in ("position", "company", "skill", "cares", "note"))
    via_resources = any(_contains(resources, s) for s in syns)
    via_other = any(_contains(tags, s) or _contains(categories, s) or _contains(extra, s) for s in syns)
    return via_resources or via_other, via_resources


def _warmth(person: dict[str, Any]) -> tuple[float, Any]:
    """Return (warmth_score, freq_days); smaller freqDays means warmer."""
    freq = person.get("freqDays")
    heat = person.get("warmth")
    if isinstance(heat, (int, float)):
        # archive.json carries a precomputed 0-100 warmth value.
        score = max(0.0, min(25.0, float(heat) / 100.0 * 25.0))
    elif not isinstance(freq, (int, float)):
        score = 6.0
    elif freq <= 7:
        score = 20.0
    elif freq <= 30:
        score = 16.0
    elif freq <= 90:
        score = 12.0
    elif freq <= 180:
        score = 8.0
    elif freq <= 365:
        score = 4.0
    else:
        score = 0.0

    contact = person.get("lastContact") or ""
    if any(k in contact for k in ("昨天", "今天", "刚刚", "刚才")):
        score += 5.0
    elif any(k in contact for k in ("前几天", "前几", "两天", "三天")):
        score += 3.0
    return min(score, 25.0), freq


def _short_cares(cares: str, limit: int = 12) -> str:
    if not cares:
        return ""
    text = re.sub(r"[《》()（）\[\]【】]", "", str(cares))
    first = re.split(r"[，,、；;。]", text)[0].strip() or text.strip()
    return first[:limit]


def _is_narrative_care(care: str) -> bool:
    """Narrative cares need a '聊到' opener instead of '挺看重'."""
    return any(k in care for k in ("聊起", "他说", "她说", "说好了", "推荐了", "报了", "我去", "想找天"))


def _care_phrase(care: str) -> str:
    """Trim narrative prefixes so the opener does not repeat a verb."""
    text = _short_cares(care, limit=20)
    for prefix in ("聊起", "他说", "她说", "说好了", "一起报了", "之前", "最近"):
        if text.startswith(prefix):
            text = text[len(prefix):]
            break
    return text.strip("，,。")


def _identity_line(person: dict[str, Any]) -> str:
    parts: list[str] = []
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
    parts: list[str] = []
    circle = person.get("circle")
    if circle:
        parts.append(CIRCLE_CN.get(circle, circle))
    if person.get("howMet"):
        parts.append(person["howMet"])
    if person.get("lastContact"):
        parts.append("最近联系：" + person["lastContact"])
    return "｜".join(parts) if parts else "关系未记录"


def _cares_line(person: dict[str, Any]) -> str:
    cares = _short_cares(person.get("cares"), limit=20)
    if cares:
        return cares
    if person.get("tags"):
        return "、".join(person["tags"])
    if person.get("note"):
        return person["note"][:24]
    return "未记录"


# --------------------------------------------------------------------------- #
# Capability 1: find people
# --------------------------------------------------------------------------- #
def find_people(
    query: str,
    top_n: int = 3,
    people: list[dict[str, Any]] | None = None,
    source: str | None = None,
) -> dict[str, Any]:
    """Rank archive contacts by city + skills/resources + relationship warmth."""
    q = str(query or "").strip()
    ctx = _resolve_context(people, source)
    city = _extract_city(q, ctx["people"])
    concepts = _extract_concepts(q)

    ranked: list[dict[str, Any]] = []
    city_hits = 0
    matched_concepts: set[str] = set()
    for person in ctx["people"]:
        score = BASE_SCORE + CIRCLE_BONUS.get(person.get("circle"), 0)
        warmth, freq = _warmth(person)
        score += warmth
        reasons: list[str] = []

        person_city = person.get("city") or ""
        if city and person_city and (city in person_city or person_city in city):
            score += CITY_WEIGHT
            city_hits += 1
            reasons.append("城市匹配：" + person_city)

        for concept in concepts:
            matched, via_resources = _concept_match(person, concept)
            if matched:
                score += CONCEPT_WEIGHT + (RESOURCE_EXTRA if via_resources else 0)
                matched_concepts.add(concept)
                reasons.append("能力/资源匹配：" + concept)

        freq_text = freq if freq is not None else "未记录"
        if warmth >= 16:
            reasons.append("关系温度：近期联系（约 %s 天）" % freq_text)
        elif warmth >= 8:
            reasons.append("关系温度：仍有往来（约 %s 天）" % freq_text)
        elif freq is not None:
            reasons.append("关系温度：联系较少（约 %s 天）" % freq_text)

        if not reasons:
            reasons.append("基础推荐：档案信息完整")

        ranked.append({
            "id": person.get("id"),
            "name": person["name"],
            "score": round(score, 1),
            "city": person_city,
            "identity": _identity_line(person),
            "warmth": round(warmth, 1),
            "reasons": reasons,
            "_warmth": warmth,
        })

    ranked.sort(key=lambda r: (-r["score"], -r["_warmth"], r["name"]))
    matches = []
    for index, item in enumerate(ranked[:max(0, top_n)], start=1):
        item.pop("_warmth", None)
        item["rank"] = index
        matches.append(item)

    notices: list[str] = []
    if city and city_hits == 0:
        notices.append("档案库中暂无 %s 的联系人，以下按关系温度推荐" % city)
    unmatched = [c for c in concepts if c not in matched_concepts]
    if unmatched:
        notices.append("档案库中暂无匹配 %s 的联系人，以下按关系温度推荐" % "、".join(unmatched))

    return {
        "query": q,
        "source": ctx["source"],
        "extracted": {"city": city, "concepts": concepts, "topN": top_n},
        "notice": "；".join(notices),
        "matches": matches,
    }


# --------------------------------------------------------------------------- #
# Capability 2: invitation opener
# --------------------------------------------------------------------------- #
def _relation_clause(how: str) -> str:
    """Only use howMet as a relation clause when it reads naturally."""
    if not how or len(how) > 12:
        return ""
    relation_words = ("同学", "同事", "朋友", "同乡", "老乡", "邻居", "室友", "校友")
    if any(word in how for word in relation_words):
        return "我们是%s，" % how
    if how.endswith("认识"):
        return "我们%s的，" % how
    return ""


def build_invitation(person: dict[str, Any]) -> str:
    """Build one polite, copyable opener from howMet / cares only."""
    p = _normalize_person(person) if isinstance(person, dict) else {}
    clause = _relation_clause(p.get("howMet") or "")
    raw_care = p.get("cares") or ""
    care = _short_cares(raw_care)
    narrative = _is_narrative_care(care)
    phrase = _care_phrase(raw_care)
    if care and clause:
        if narrative:
            return clause + "之前聊到%s，最近正好有件事想找你参谋下，方便聊聊吗？" % phrase
        return clause + "一直记得你挺看重%s。最近有件事想找你参谋下，方便聊聊吗？" % care
    if care:
        if narrative:
            return "之前聊到%s，最近正好有件事想找你参谋下，方便聊聊吗？" % phrase
        return "一直记得你挺看重%s，最近有件事想听听你的想法，方便聊聊吗？" % care
    if clause:
        return clause + "好久没联系啦。最近有件事想找你帮忙参谋下，方便聊聊吗？"
    return "好久没联系啦，最近有件事想找你聊聊，方便吗？"


# --------------------------------------------------------------------------- #
# Capability 3: recall a person by name / alias
# --------------------------------------------------------------------------- #
def recall_person(
    name_or_alias: str,
    people: list[dict[str, Any]] | None = None,
    source: str | None = None,
) -> dict[str, Any]:
    """Find one contact by exact name, alias, substring or fuzzy match."""
    q = str(name_or_alias or "").strip()
    ctx = _resolve_context(people, source)
    scored: list[tuple[float, dict[str, Any]]] = []

    for person in ctx["people"]:
        labels = [person["name"]] + person.get("alias", [])
        best = 0.0
        for label in labels:
            if q and q == label:
                best = max(best, 1.0)
            elif q and (q in label or label in q):
                best = max(best, 0.8)
            elif q and label:
                best = max(best, difflib.SequenceMatcher(None, q, label).ratio())
        scored.append((round(best, 3), person))

    scored.sort(key=lambda item: (-item[0], item[1]["name"]))
    found = bool(scored and scored[0][0] >= 0.5)
    best_score, best = scored[0] if scored else (0.0, {})

    candidates = [
        {"name": p["name"], "id": p.get("id"), "score": s}
        for s, p in scored[:3] if s >= 0.5
    ]

    profile: dict[str, Any] = {}
    if found:
        profile = {
            "id": best.get("id"),
            "name": best["name"],
            "identity": _identity_line(best),
            "relationship": _relationship_line(best),
            "cares": _cares_line(best),
            "opening": build_invitation(best),
            "matchScore": best_score,
        }

    return {
        "query": q,
        "source": ctx["source"],
        "found": found,
        "person": profile,
        "candidates": candidates,
    }


def format_profile_card(recall_result: dict[str, Any]) -> list[str]:
    """Render the four-line archive card for the glasses UI."""
    person = (recall_result or {}).get("person") or {}
    if not person:
        return ["身份｜—", "关系｜—", "在意什么｜—", "怎么开口｜—"]
    return [
        "身份｜" + str(person.get("identity") or "—"),
        "关系｜" + str(person.get("relationship") or "—"),
        "在意什么｜" + str(person.get("cares") or "—"),
        "怎么开口｜" + str(person.get("opening") or "—"),
    ]


# --------------------------------------------------------------------------- #
# CLI demo
# --------------------------------------------------------------------------- #
def _demo() -> None:
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except AttributeError:
        pass

    data = load_archive()
    print("数据源: %s (%d 人)" % (data["source"], data["count"]))

    print("\n=== 找人匹配 ===")
    for query in ("找个懂公众号运营和私域的朋友", "去深圳找个会前端开发的朋友"):
        print(json.dumps(find_people(query), ensure_ascii=False, indent=2))

    print("\n=== 邀约话术 + 认人调档 ===")
    for name in ("谷雨", "小静"):
        result = recall_person(name)
        print("[%s]" % name)
        for line in format_profile_card(result):
            print(line)


if __name__ == "__main__":
    _demo()
