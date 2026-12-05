# -*- coding: utf-8 -*-
"""记挂 · 档案眼 —— 统一档案库生成脚本（可重跑，全本地，不联网）。

数据来源
  1) 记挂真实导出：C:/Users/Lenovo/Desktop/记挂NETWORK-OS-我的数据导出-20260815.json
     - 6 人 / 4 条互动。本脚本读取该文件；若文件缺失则回退到内置快照 REAL_SNAPSHOT。
     - 严格脱敏：真实姓名 -> 化名，学校/公司 -> 泛化描述，微信号等联系方式 -> 删除，
       具体明星名 / 金额 / 商品名 -> 泛化。
  2) 拾记虚构样本：C:/Users/Lenovo/Desktop/阮/Outputs/拾记/src/notebook.js 的 seedData()
     - 22 位虚构人物 + 14 条线头。人物本就是化名，按 source="synthetic" 标注，
       并补齐 city / skill / resource / circle 等字段以便检索。

输出
  archive.json —— 顶层 {"people": [...], "meta": {...}}，包含演示用虚构档案。

用法
  python prepare_data.py
"""
from __future__ import annotations

import json
import re
from datetime import date, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
REAL_EXPORT = Path("C:/Users/Lenovo/Desktop/记挂NETWORK-OS-我的数据导出-20260815.json")
OUT = HERE / "archive.json"

# 参考日期：真实导出的日期 / 拾记 seed 生成日期
REAL_REF_DATE = date(2026, 8, 15)
SYN_REF_DATE = date(2026, 12, 2)

# ---------------------------------------------------------------------------
# 1. 真实数据快照（原样保留，仅用于导出文件缺失时回退；运行时会同样脱敏）
# ---------------------------------------------------------------------------
REAL_SNAPSHOT = {
    "people": [
        {
            "id": "p1", "name": "杨美琪", "circle": "zhijiao",
            "categories": ["亲密朋友"], "tags": ["闺蜜", "情绪支持"],
            "lastContact": "昨天", "alias": "静怡", "company": "湖南大学",
            "position": "测绘专业", "city": "湖南长沙", "contact": "微信：mgo0077",
            "howMet": "高中同学", "cares": "小细节的情感价值", "freqDays": 30,
        },
        {
            "id": "p1786581831655", "name": "张欣月", "circle": "zhijiao",
            "categories": ["亲密朋友", "同学校友"], "tags": [],
            "company": "武汉科技大学", "position": "集成电路专业", "city": "武汉",
            "howMet": "初中的时候认识", "cares": "天官赐福之类的",
            "note": "我之前过生日的时候，送我 200 往上的玩偶，还给我写过很多信",
            "lastContact": "未记录", "freqDays": 30,
        },
        {
            "id": "p1786582162614", "name": "宋玉霞", "circle": "zhijiao",
            "categories": ["亲密朋友", "同学校友"], "tags": [],
            "company": "北京理工大学", "position": "卓越班", "city": "北京",
            "howMet": "高中同学", "note": "喜欢明星常华森",
            "lastContact": "未记录", "freqDays": 30,
        },
        {
            "id": "p1786583117622", "name": "刘静雯", "circle": "core",
            "categories": ["同学校友"], "tags": [],
            "cares": "钟离、达达利亚，喜欢玩《原神》、《崩铁》",
            "note": "极度看重情感，情感大于理性，内向。生日的时候我没给她送礼物时，她还给我送了 100 多的我喜欢的人物的痛包。",
            "lastContact": "未记录", "freqDays": 30,
        },
        {
            "id": "p1786583269701", "name": "酪酪", "circle": "xiangshi",
            "categories": ["合作伙伴", "同行或创业者"], "tags": ["一人公司"],
            "howMet": "互联网", "resources": "一人公司，面试",
            "lastContact": "未记录", "freqDays": 30,
        },
        {
            "id": "p1786633801311", "name": "澄明", "circle": "shuren",
            "categories": ["导师前辈"], "tags": [], "company": "华东师范大学",
            "position": "生物专业", "city": "上海",
            "howMet": "之前在小红书上刷到他的志愿课",
            "resources": "懂得很多，公众号、私域运营都会，高考志愿课这方面也会，理财方面也会",
            "cares": "赚钱变现，理想情怀，人非常好",
            "note": "之前给我送了一个 399 的优志愿会员，我靠这个会员一分都不浪费上了现在的学校。还教我们公众号运营知识，卖的非常便宜，而且都是干货",
            "lastContact": "未记录", "freqDays": 30,
        },
    ],
    "interactions": [
        {"personId": "p1786583117622", "date": "2026-08-13"},
        {"personId": "p1786581831655", "date": "2026-08-13"},
        {"personId": "p1786582162614", "date": "2026-08-13"},
        {"personId": "p1786583269701", "date": "2026-08-13"},
    ],
}

# ---------------------------------------------------------------------------
# 2. 脱敏规则
# ---------------------------------------------------------------------------
NAME_MAP = {
    "杨美琪": "林A", "张欣月": "林B", "宋玉霞": "林C",
    "刘静雯": "林D", "酪酪": "林E", "澄明": "林F",
}
ALIAS_MAP = {"静怡": "小静"}
COMPANY_MAP = {
    "湖南大学": "某高校", "武汉科技大学": "某高校",
    "北京理工大学": "某高校", "华东师范大学": "某高校",
}
CIRCLE_MAP = {"zhijiao": "zhijiao", "core": "core", "xiangshi": "acquaint", "shuren": "known"}

# 具体个人信息 -> 泛化描述（避免出现真实姓名、明星名、金额、商品名）
TEXT_REPLACEMENTS = [
    (r"微信[：:]\s*\S+", ""),                       # 删除微信号等联系方式
    (r"喜欢明星常华森", "追星（某位青年演员）"),
    (r"常华森", "某位青年演员"),
    (r"优志愿会员", "某志愿填报会员"),
    (r"\d+\s*往上的玩偶", "价格不低的玩偶"),
    (r"\d+\s*多的(?:我喜欢的人物的)?痛包", "我喜欢的角色周边"),
    (r"\d+\s*的(?:优志愿会员|某志愿填报会员)", "价格不低的某志愿填报会员"),
    (r"钟离、达达利亚，?喜欢玩", "喜欢玩"),
]

# 用于检索标签补全（按化名 id 覆盖）
REAL_PROFILE = {
    "林A": {
        "position": "测绘工程（在读）", "skill": "测绘/地理信息",
        "tags": ["闺蜜", "情绪支持", "长沙"], "resource": [],
    },
    "林B": {
        "position": "集成电路（在读）", "skill": "集成电路",
        "tags": ["亲密朋友", "同学", "武汉", "二次元"], "resource": [],
    },
    "林C": {
        "position": "卓越班（在读）", "skill": "理工科在读",
        "tags": ["亲密朋友", "同学", "北京", "追星"], "resource": [],
    },
    "林D": {
        "position": "在读学生", "skill": "在读学生",
        "tags": ["同学", "二次元", "游戏"], "resource": [],
    },
    "林E": {
        "position": "创始人", "skill": "创业/招聘面试",
        "company": "某一人公司/自由职业",
        "tags": ["一人公司", "合作伙伴", "创业"], "resource": ["面试经验", "一人公司经营咨询"],
    },
    "林F": {
        "position": "生物专业（在读）", "skill": "内容运营/理财顾问",
        "tags": ["导师前辈", "上海", "运营", "理财"],
        "resource": ["公众号运营", "私域运营", "高考志愿咨询", "理财建议"],
    },
}


def sanitize(text: str) -> str:
    """泛化文本中的具体个人/商业信息，删除联系方式。"""
    if not text:
        return ""
    for pattern, repl in TEXT_REPLACEMENTS:
        text = re.sub(pattern, repl, text)
    # 兜底：任何残留的 3~4 位以上连续金额数字（如 399、200）泛化
    text = re.sub(r"(?<!\d)\d{2,4}(?=\s*(?:元|块|多))", "价格不低的", text)
    return text.strip()


CIRCLE_BASE = {"zhijiao": 92, "core": 78, "acquaint": 62, "known": 48, "weak": 32}


def to_warmth(circle: str, freq_days: int, days_since: int | None) -> int:
    """关系热度 0-100：圈层打底，越久未联系越冷，近期联系小幅加分。"""
    base = CIRCLE_BASE.get(circle, 50)
    if days_since is None:
        value = base - 15
    else:
        overdue = max(0, days_since - freq_days)
        value = base - overdue // 2 + (5 if days_since <= 7 else 0)
    return max(5, min(100, int(value)))


def iso_last_contact(raw: str, interactions: dict[str, str], ref: date) -> str:
    """把 '昨天'/'未记录'/互动日期统一成 YYYY-MM-DD；无记录返回空串。"""
    if raw in ("昨天", "1天前"):
        return (ref - timedelta(days=1)).isoformat()
    if raw and re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(raw)):
        return str(raw)
    # 优先用互动记录补齐
    return ""


def load_real() -> dict:
    if REAL_EXPORT.exists():
        with REAL_EXPORT.open("r", encoding="utf-8") as fh:
            data = json.load(fh)
        print(f"[real] 读取真实导出：{REAL_EXPORT}")
        return data
    print("[real] 导出文件缺失，回退内置快照")
    return REAL_SNAPSHOT


def build_real(data: dict) -> list[dict]:
    interactions: dict[str, str] = {}
    for item in data.get("interactions", []):
        pid, d = item.get("personId"), item.get("date")
        if pid and d and (pid not in interactions or d > interactions[pid]):
            interactions[pid] = d

    out = []
    for idx, p in enumerate(data.get("people", []), start=1):
        original_name = p.get("name", "")
        pseudonym = NAME_MAP.get(original_name, f"化名{idx}")
        raw_contact = p.get("lastContact", "")
        last = iso_last_contact(raw_contact, {}, REAL_REF_DATE)
        if not last:
            last = interactions.get(p.get("id"), "")
        freq = int(p.get("freqDays") or 30)
        days_since = (REAL_REF_DATE - date.fromisoformat(last)).days if last else None
        profile = REAL_PROFILE.get(pseudonym, {})

        alias = p.get("alias", "")
        aliases = [ALIAS_MAP.get(alias, "小静")] if alias else []

        resources = list(profile.get("resource") or [])
        cares = sanitize(p.get("cares", ""))
        if pseudonym == "林B" and not cares:
            cares = "二次元、国漫作品"

        out.append({
            "id": f"p{idx:03d}",
            "name": pseudonym,
            "alias": aliases,
            "circle": CIRCLE_MAP.get(p.get("circle", ""), "acquaint"),
            "categories": p.get("categories", []),
            "tags": profile.get("tags", p.get("tags", [])),
            "city": (p.get("city") or "").replace("湖南长沙", "长沙"),
            "company": COMPANY_MAP.get(p.get("company", ""), profile.get("company", "")),
            "position": profile.get("position", sanitize(p.get("position", ""))),
            "skill": profile.get("skill", ""),
            "resource": resources,
            "resources": resources,  # 兼容 be-dev 引擎字段命名
            "howMet": sanitize(p.get("howMet", "")),
            "cares": cares,
            "note": sanitize(p.get("note", "")),
            "lastContact": last,
            "freqDays": freq,
            "warmth": to_warmth(CIRCLE_MAP.get(p.get("circle", ""), "acquaint"), freq, days_since),
            "source": "real-anonymized",
            "openThread": None,
        })
    return out


# ---------------------------------------------------------------------------
# 3. 拾记虚构样本（源自 notebook.js seedData()；22 人 / 14 线头）
#    days_ago 为相对 SYN_REF_DATE 的最近一次来往天数，用于生成 lastContact。
# ---------------------------------------------------------------------------
SYNTHETIC = [
    dict(name="阿奶", scene="家人亲戚", circle="zhijiao", city="长沙", company="某社区",
         position="退休", skill="家庭支持", tags=["家人", "长沙", "情感支持"], resource=[],
         howMet="家人", cares="每周日的视频通话，问我吃没吃饭", note="每周日晚上视频，她只问我吃没吃饭",
         freqDays=14, days_ago=2),
    dict(name="爸爸", scene="家人亲戚", circle="zhijiao", city="长沙", company="某单位",
         position="职工", skill="职工", tags=["家人", "长沙"], resource=[],
         howMet="家人", cares="话少，但会认真看我发的东西", note="话少，但我发的东西他都会看",
         freqDays=30, days_ago=5),
    dict(name="邱野", scene="高中旧友", circle="core", city="北京", company="某企业",
         position="运营", skill="用户运营", tags=["高中同学", "北京", "运营"], resource=["行业信息"],
         howMet="高中同桌", cares="上次说回来聚一次，后来没约成", note="高中同桌，现在在北方工作",
         freqDays=90, days_ago=180,
         thread=("上次说回来聚一次，后来没约成", "下次有空再约", "none", 180)),
    dict(name="温澜", scene="朋友", circle="core", city="成都", company="自由职业",
         position="摄影", skill="摄影/旅行", tags=["朋友", "成都", "摄影", "旅行"], resource=["旅行攻略"],
         howMet="一起旅行的朋友", cares="上次聚会答应把照片发给她，还没挑好", note="一起旅行的朋友，上次聚会拍了很多照片",
         freqDays=60, days_ago=210,
         thread=("上次聚会我答应把照片发给她，还没挑好", "挑好照片发过去", "me", 210)),
    dict(name="简宁", scene="大学同班", circle="core", city="深圳", company="某高校",
         position="在读", skill="前端开发（在读）", tags=["同学", "深圳", "前端", "在读"], resource=["学习资料"],
         howMet="选修课认识，一起去过图书馆", cares="一起报了读书打卡，已经坚持两周", note="选修课认识的，一起去过图书馆",
         freqDays=30, days_ago=11,
         thread=("她说要一起报那个读书打卡", "已经一起打卡两周了", "none", 64, 41)),
    dict(name="傅清和", scene="合作伙伴", circle="acquaint", city="北京", company="某咨询工作室",
         position="合伙人", skill="商业咨询/投融资", tags=["合作伙伴", "北京", "金融", "咨询"],
         resource=["商业咨询", "融资建议", "方案评审"],
         howMet="一起做项目", cares="他帮忙看完了合作方案，给了几条具体建议", note="一起做项目的合作伙伴，帮我看过合作方案",
         freqDays=60, days_ago=96,
         thread=("他帮忙看完了合作方案，给了几条具体建议", "把修改版发过去，并说明采纳了哪些意见", "me", 96)),
    dict(name="白鹭", scene="同事", circle="acquaint", city="深圳", company="某企业",
         position="HR", skill="招聘/HR", tags=["前同事", "深圳", "招聘"], resource=["岗位内推", "面试反馈"],
         howMet="上一份工作同组", cares="前同事推荐了一个岗位，我去面试了", note="前同事，求职时推荐了一个岗位",
         freqDays=90, days_ago=140,
         thread=("前同事推荐了一个岗位，我去面试了", "告诉她面试结果", "me", 140)),
    dict(name="何允之", scene="老师", circle="known", city="上海", company="某高校",
         position="教师", skill="高校教师/课程设计", tags=["老师", "上海", "教育"], resource=["作业建议", "课程指导"],
         howMet="课程老师", cares="他给了课程作业建议，让我试试另一种思路", note="课程老师，给过课程作业建议",
         freqDays=45, days_ago=54,
         thread=("他给了课程作业建议，让我试试另一种思路", "反馈课程作业的进展", "me", 54)),
    dict(name="柳成蹊", scene="家人亲戚", circle="core", city="武汉", company="某企业",
         position="物流", skill="物流/仓储", tags=["表哥", "武汉", "家人"], resource=["搬家帮忙"],
         howMet="表哥", cares="上次搬家来帮了忙，一起搬到很晚", note="住在邻市的表哥，上次搬家来帮了忙",
         freqDays=30, days_ago=12,
         thread=("他上次搬家来帮了忙，一起搬到很晚", "告诉他已经安顿好了", "me", 12)),
    dict(name="谷雨", scene="项目搭子", circle="core", city="深圳", company="某工作室",
         position="前端工程师", skill="前端开发", tags=["黑客松队友", "深圳", "前端", "项目协作"],
         resource=["前端技术答疑", "代码评审"],
         howMet="黑客松队友", cares="他说会把项目代码整理好发我一份", note="黑客松队友，负责前端",
         freqDays=14, days_ago=26,
         thread=("他说会把项目代码整理好发我一份", "问一下还整理吗，不整理也没关系", "them", 26)),
    dict(name="程七", scene="项目搭子", circle="core", city="深圳", company="某工作室",
         position="后端工程师", skill="后端开发", tags=["黑客松队友", "深圳", "后端", "项目协作"],
         resource=["后端技术答疑", "组队参赛"],
         howMet="黑客松队友", cares="说好了下次有比赛还一起组", note="黑客松队友，说下次还一起",
         freqDays=21, days_ago=26,
         thread=("说好了下次有比赛还一起组", "等有具体比赛了再找他", "none", 26)),
    dict(name="苏迟", scene="线上同好", circle="weak", city="上海", company="自由职业",
         position="写作者", skill="内容创作/写作", tags=["线上同好", "上海", "写作", "内容"],
         resource=["互相看稿"],
         howMet="评论区私信", cares="约好互相看下一稿", note="都在写长文，互相看稿",
         freqDays=14, days_ago=5,
         thread=("约好互相看下一稿", "等我这稿写完了再分享", "none", 5)),
    dict(name="叶小满", scene="线上同好", circle="weak", city="北京", company="某媒体",
         position="编辑", skill="内容编辑", tags=["线上同好", "北京", "编辑", "内容"],
         resource=["长文修改建议"],
         howMet="私信", cares="她给我那篇长文提了五条很具体的修改意见", note="给我提过一次很具体的长文修改意见",
         freqDays=30, days_ago=73,
         thread=("她给我那篇长文提了五条很具体的修改意见", "分享新版，并说清哪条采纳了", "me", 73)),
    dict(name="阿栎", scene="社群群友", circle="weak", city="武汉", company="某教育机构",
         position="教师", skill="教育/阅读推广", tags=["读书群", "武汉", "教育"], resource=["书单推荐"],
         howMet="读书群里常见", cares="群里聊到一本书，聊过两次", note="读书群里常见，聊过两次",
         freqDays=30, days_ago=14),
    dict(name="老陈", scene="生活服务", circle="weak", city="成都", company="某打印店",
         position="店主", skill="图文打印服务", tags=["生活服务", "成都", "打印"], resource=["打印/装订服务"],
         howMet="街角打印店", cares="打印活动资料", note="街角的打印店，留个联系方式备用",
         freqDays=30, days_ago=33),
    dict(name="修车师傅", scene="生活服务", circle="weak", city="广州", company="某自行车摊",
         position="维修师", skill="维修服务", tags=["生活服务", "广州", "维修"], resource=["自行车维修"],
         howMet="自行车摊", cares="补胎", note="自行车摊，只记得姓王",
         freqDays=30, days_ago=61),
    dict(name="纪桐", scene="合作伙伴", circle="acquaint", city="成都", company="某活动工作室",
         position="活动运营", skill="活动运营/视觉设计", tags=["合作伙伴", "成都", "运营", "设计"],
         resource=["活动合作", "排版设计", "资源对接"],
         howMet="一起办过活动", cares="活动结束时她多做了一版排版", note="一起办过活动，做事很稳",
         freqDays=45, days_ago=7,
         thread=("活动结束时她多做了一版排版", "当面说了谢谢", "me", 88, 80)),
    dict(name="宋铃", scene="社群群友", circle="weak", city="杭州", company="某社区",
         position="社群运营", skill="社群运营", tags=["读书会", "杭州", "社群运营"], resource=["读书会活动"],
         howMet="读书会活动同组", cares="读书会活动最后一次线下", note="读书会活动同组，活动结束后各自忙了",
         freqDays=60, days_ago=96),
    dict(name="柏舟", scene="线上同好", circle="weak", city="深圳", company="独立开发者",
         position="全栈工程师", skill="独立开发/全栈", tags=["线上同好", "深圳", "独立开发", "全栈"],
         resource=["工具选型建议", "技术咨询"],
         howMet="私信", cares="做独立开发的，聊过一次工具选择", note="做独立开发的，聊过一次工具选择",
         freqDays=30, days_ago=18),
    dict(name="贺兰", scene="同事", circle="acquaint", city="深圳", company="某企业",
         position="产品经理", skill="产品经理", tags=["前同事", "深圳", "产品"], resource=["交接模板", "产品经验"],
         howMet="上一份工作同组", cares="她说会把整理好的交接模板发我", note="上一份工作同组，离职后各自忙了",
         freqDays=30, days_ago=9,
         thread=("她说会把整理好的交接模板发我", "等她方便时再问一句", "them", 9)),
    dict(name="周砚", scene="同事", circle="core", city="深圳", company="某企业",
         position="测试工程师", skill="测试/质量保障", tags=["同事", "深圳", "测试", "质量"],
         resource=["质量保障建议"],
         howMet="现在工作同组", cares="聊起附近一家新开的店，想找天一起吃饭", note="现在工作同组，做事很细",
         freqDays=14, days_ago=3,
         thread=("聊起附近一家新开的店，想找天一起吃饭", "等两个人都有空", "none", 3)),
    dict(name="楼下阿姨", scene="邻居同城", circle="weak", city="上海", company="某社区",
         position="居民", skill="社区服务", tags=["邻居", "上海", "社区"], resource=["代收快递"],
         howMet="住同一层", cares="帮我收过两次快递，还送过一次饺子", note="住同一层，帮我收过两次快递",
         freqDays=30, days_ago=20),
    dict(name="许星禾", scene="项目搭子", circle="core", city="深圳", company="虚构工作室",
         position="前端工程师", skill="前端开发/键盘导航",
         tags=["虚构演示", "深圳", "前端开发", "无障碍适配"], resource=["无障碍表单评审"],
         howMet="一起做过无障碍表单", cares="最近在检查键盘导航", note="可以聊表单的键盘导航和焦点顺序",
         freqDays=7, days_ago=4),
    dict(name="林一帆", scene="项目搭子", circle="core", city="深圳", company="虚构工作室",
         position="前端工程师", skill="前端开发/读屏适配",
         tags=["虚构演示", "深圳", "前端开发", "无障碍适配"], resource=["无障碍组件评审"],
         howMet="一起评审过组件库", cares="最近在给组件做读屏适配", note="可以请他看组件的读屏提示",
         demoTask=dict(status="done", text="帮他补好按钮的读屏提示", date="2026-12-01", next="已发给林一帆"),
         freqDays=14, days_ago=9),
    dict(name="程知夏", scene="活动认识", circle="acquaint", city="成都", company="虚构工作室",
         position="视觉设计师", skill="活动运营/视觉设计",
         tags=["虚构演示", "成都", "设计", "海报"], resource=["活动海报版式"],
         howMet="一起做过活动海报", cares="最近在试远距离更易阅读的版式", note="可以请她看活动海报的标题层级",
         demoTask=dict(status="pending", text="帮她核对活动海报标题", date="2026-12-02", next="核对后把修改版发给她"),
         freqDays=30, days_ago=12),
    dict(name="顾晨曦", scene="项目搭子", circle="acquaint", city="深圳", company="虚构工作室",
         position="前端工程师", skill="前端开发/页面性能",
         tags=["虚构演示", "深圳", "前端开发"], resource=["性能排查"],
         howMet="一起排查过页面卡顿", cares="最近在优化首屏加载", note="擅长定位长任务",
         freqDays=30, days_ago=16),
    dict(name="唐予安", scene="项目搭子", circle="acquaint", city="深圳", company="虚构工作室",
         position="前端工程师", skill="前端开发/组件库",
         tags=["虚构演示", "深圳", "前端开发"], resource=["组件库评审"],
         howMet="一起做过组件迁移", cares="最近在整理组件文档", note="熟悉组件库维护",
         freqDays=30, days_ago=24),
    dict(name="沈乐宁", scene="项目搭子", circle="acquaint", city="深圳", company="虚构工作室",
         position="前端工程师", skill="前端开发/移动端适配",
         tags=["虚构演示", "深圳", "前端开发"], resource=["移动端样式排查"],
         howMet="一起做过移动活动页", cares="最近在测试小屏布局", note="擅长响应式页面",
         freqDays=30, days_ago=34),
]


def build_synthetic() -> list[dict]:
    out = []
    for idx, s in enumerate(SYNTHETIC, start=len(REAL_SNAPSHOT["people"]) + 1):
        last = (SYN_REF_DATE - timedelta(days=s["days_ago"])).isoformat()
        freq = int(s["freqDays"])
        open_thread = None
        if s.get("thread"):
            what, nxt, owes, since = s["thread"][:4]
            open_thread = {
                "what": what, "next": nxt, "owes": owes,
                "since": (SYN_REF_DATE - timedelta(days=since)).isoformat(),
            }
            if len(s["thread"]) == 5:
                open_thread["closedAt"] = (SYN_REF_DATE - timedelta(days=s["thread"][4])).isoformat()
        resources = list(s["resource"])
        out.append({
            "id": f"p{idx:03d}",
            "name": s["name"],
            "alias": [],
            "circle": s["circle"],
            "categories": [s["scene"]],
            "tags": list(s["tags"]),
            "city": s["city"],
            "company": s["company"],
            "position": s["position"],
            "skill": s["skill"],
            "resource": resources,
            "resources": resources,  # 兼容 be-dev 引擎字段命名
            "howMet": s["howMet"],
            "cares": s["cares"],
            "note": s["note"],
            "lastContact": last,
            "freqDays": freq,
            "warmth": to_warmth(s["circle"], freq, s["days_ago"]),
            "source": "synthetic",
            "openThread": open_thread,
            **({"helpTask": s["demoTask"]} if "demoTask" in s else {}),
        })
    return out


def validate(people: list[dict]) -> None:
    expected = len(REAL_SNAPSHOT["people"]) + len(SYNTHETIC)
    assert len(people) == expected, f"期望 {expected} 条，实际 {len(people)} 条"
    ids = [p["id"] for p in people]
    assert len(ids) == len(set(ids)), "存在重复 id"
    required = {"id", "name", "alias", "circle", "tags", "city", "company", "skill",
                "resource", "resources", "howMet", "cares", "lastContact", "freqDays",
                "warmth", "source"}
    for p in people:
        missing = required - p.keys()
        assert not missing, f"{p['id']} 缺字段：{missing}"
        assert p["source"] in ("real-anonymized", "synthetic"), p["source"]
        assert p["circle"] in ("zhijiao", "core", "acquaint", "known", "weak"), p["circle"]
        assert isinstance(p["freqDays"], int) and p["freqDays"] > 0
        assert 0 <= p["warmth"] <= 100
        blob = json.dumps(p, ensure_ascii=False)
        assert "\ufffd" not in blob, f"{p['id']} 含 U+FFFD 替换字符"
        assert "微信" not in blob and "mgo0077" not in blob, f"{p['id']} 残留联系方式"
    for real_name in NAME_MAP:
        assert all(real_name not in json.dumps(p, ensure_ascii=False) for p in people), \
            f"真实姓名 {real_name} 未脱敏"


def main() -> None:
    people = build_real(load_real()) + build_synthetic()
    validate(people)
    payload = {
        "meta": {
            "title": "记挂 · 档案眼 统一档案库",
            "version": "1.0",
            "generatedBy": "prepare_data.py",
            "owner": "我",
            "total": len(people),
            "realAnonymized": sum(p["source"] == "real-anonymized" for p in people),
            "synthetic": sum(p["source"] == "synthetic" for p in people),
            "cities": sorted({p["city"] for p in people if p["city"]}),
            "skills": sorted({p["skill"] for p in people if p["skill"]}),
            "note": "全本地生成，不联网、不上传；真实姓名已换化名，联系方式已删除。",
        },
        "people": people,
    }
    with OUT.open("w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    print(f"[ok] 已写入 {OUT}")
    print(f"[ok] 共 {len(people)} 条：真实脱敏 {payload['meta']['realAnonymized']} / 虚构 {payload['meta']['synthetic']}")
    print(f"[ok] 城市 {len(payload['meta']['cities'])} 个，技能 {len(payload['meta']['skills'])} 类")
    print(f"[ok] 校验通过：JSON 合法、字段齐全、无 U+FFFD、无真实姓名/联系方式残留")


if __name__ == "__main__":
    main()
