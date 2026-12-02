"""Self-test for the Jigua Archive Eye local engine.

Run with: python test_engine.py
All checks are plain asserts; no network and no test dependencies.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import engine

HERE = Path(__file__).resolve().parent
SAMPLE = engine.SAMPLE_PEOPLE

# Anonymized aliases used by the development sample.
ALLOWED_ALIASES = {
    "沐沐", "知夏", "云舒", "星野", "小鹿", "砚舟",
    "小沐", "满满", "夏夏", "阿云", "阿星", "鹿鹿", "阿砚",
}

RESULTS: list[tuple[str, bool, str]] = []


def check(name: str, fn) -> None:
    try:
        fn()
    except Exception as exc:  # noqa: BLE001 - self-test reports every case
        RESULTS.append((name, False, "%s: %s" % (type(exc).__name__, exc)))
        print("FAIL  %s  %s: %s" % (name, type(exc).__name__, exc))
    else:
        RESULTS.append((name, True, ""))
        print("PASS  %s" % name)


def test_load_archive() -> None:
    data = engine.load_archive()
    assert data["source"] in ("archive", "sample")
    assert data["count"] == len(data["people"])
    assert data["count"] > 0
    for person in data["people"]:
        assert person["name"]
        assert isinstance(person["alias"], list)
        assert isinstance(person["tags"], list)


def test_sample_is_anonymized() -> None:
    for person in SAMPLE:
        assert person["name"] in ALLOWED_ALIASES, person["name"]
        for alias in person["alias"]:
            assert alias in ALLOWED_ALIASES, alias
        if person.get("contact"):
            assert "anon_" in person["contact"]


def test_city_match() -> None:
    result = engine.find_people("找个在长沙的朋友", people=SAMPLE)
    assert "长沙" in result["matches"][0]["city"]
    assert any("城市匹配" in reason for reason in result["matches"][0]["reasons"])


def test_skill_resource_match() -> None:
    result = engine.find_people("想找个懂公众号运营和私域的人", people=SAMPLE)
    assert result["matches"][0]["name"] == "砚舟"
    assert any("能力/资源匹配" in reason for reason in result["matches"][0]["reasons"])
    assert result["extracted"]["concepts"]


def test_top3_shape_and_notice() -> None:
    result = engine.find_people("去深圳找个会前端开发的朋友", people=SAMPLE)
    assert len(result["matches"]) == 3
    assert "深圳" in result["notice"]
    assert "前端" in result["notice"]
    for index, item in enumerate(result["matches"], start=1):
        assert item["rank"] == index
        assert item["name"] and item["score"] > 0 and item["reasons"]


def test_warmth_ordering() -> None:
    result = engine.find_people("找个人聊聊", people=SAMPLE)
    assert result["matches"][0]["name"] == "沐沐"
    assert result["matches"][0]["warmth"] > result["matches"][1]["warmth"]


def test_invitation_from_cares_and_howmet() -> None:
    opener = engine.build_invitation(SAMPLE[0])
    assert "高中同学" in opener
    assert "小细节的情感价值" in opener
    assert opener.endswith("吗？")


def test_invitation_avoids_awkward_howmet() -> None:
    opener = engine.build_invitation(SAMPLE[5])
    assert "我们是之前" not in opener
    assert "赚钱变现" in opener
    assert opener.endswith("吗？")


def test_narrative_care_invitation() -> None:
    target = next(p for p in engine.load_archive()["people"] if p["name"] == "谷雨")
    opener = engine.build_invitation(target)
    assert "挺看重聊起" not in opener
    assert "之前聊到" in opener


def test_recall_exact_name() -> None:
    result = engine.recall_person("砚舟", people=SAMPLE)
    assert result["found"] is True
    assert result["person"]["name"] == "砚舟"
    assert "华东师范大学" in result["person"]["identity"]


def test_recall_by_alias() -> None:
    result = engine.recall_person("小沐", people=SAMPLE)
    assert result["found"] is True
    assert result["person"]["name"] == "沐沐"


def test_recall_fuzzy() -> None:
    assert engine.recall_person("沐沐儿", people=SAMPLE)["person"]["name"] == "沐沐"


def test_recall_not_found() -> None:
    result = engine.recall_person("查无此人", people=SAMPLE)
    assert result["found"] is False
    assert result["person"] == {}
    assert result["candidates"] == []


def test_profile_card_four_lines() -> None:
    card = engine.format_profile_card(engine.recall_person("砚舟", people=SAMPLE))
    assert len(card) == 4
    assert card[0].startswith("身份｜")
    assert card[1].startswith("关系｜")
    assert card[2].startswith("在意什么｜")
    assert card[3].startswith("怎么开口｜")
    assert card[3].endswith("吗？")


def test_custom_people_input() -> None:
    custom = [{
        "name": "测试甲", "city": "深圳", "tags": ["前端"], "resources": "",
        "freqDays": 7, "lastContact": "今天", "howMet": "同事", "cares": "代码质量",
    }]
    result = engine.find_people("去深圳找个会前端开发的人", people=custom)
    assert result["source"] == "custom"
    assert result["matches"][0]["name"] == "测试甲"
    assert any("城市匹配" in reason for reason in result["matches"][0]["reasons"])


def test_archive_shenzhen_frontend() -> None:
    result = engine.find_people("去深圳找个会前端开发的朋友")
    assert result["source"] == "archive"
    assert result["notice"] == ""
    assert "深圳" in result["matches"][0]["city"]
    assert any("前端" in reason or "开发" in reason
               for reason in result["matches"][0]["reasons"])


def test_archive_recall() -> None:
    result = engine.recall_person("谷雨")
    assert result["found"] is True
    assert result["person"]["name"] == "谷雨"
    assert result["person"]["identity"]


def test_all_archive_records_robust() -> None:
    people = engine.load_archive()["people"]
    assert len(people) == 28
    for person in people:
        opener = engine.build_invitation(person)
        card = engine.format_profile_card(engine.recall_person(person["name"]))
        assert opener and len(card) == 4
        assert "known" not in " ".join(card)


def test_json_serializable() -> None:
    json.dumps(engine.find_people("找个朋友"), ensure_ascii=False)
    json.dumps(engine.recall_person("砚舟"), ensure_ascii=False)
    json.dumps(engine.load_archive(), ensure_ascii=False)


def test_no_replacement_char_and_offline() -> None:
    replacement = chr(0xFFFD)
    sources = [HERE / "engine.py", HERE / "test_engine.py", HERE / "README.md"]
    for path in sources:
        if not path.exists():
            continue
        assert replacement not in path.read_text(encoding="utf-8"), str(path)
    source = (HERE / "engine.py").read_text(encoding="utf-8")
    assert "http://" not in source
    assert "https://" not in source
    assert "import requests" not in source
    assert "import urllib" not in source


def main() -> int:
    tests = [
        ("加载数据源", test_load_archive),
        ("样本已脱敏", test_sample_is_anonymized),
        ("城市匹配", test_city_match),
        ("技能/资源匹配", test_skill_resource_match),
        ("Top3 结构与降级提示", test_top3_shape_and_notice),
        ("关系温度排序", test_warmth_ordering),
        ("话术含 howMet/cares", test_invitation_from_cares_and_howmet),
        ("话术规避尴尬句式", test_invitation_avoids_awkward_howmet),
        ("叙事型 cares 话术自然", test_narrative_care_invitation),
        ("认人-精确姓名", test_recall_exact_name),
        ("认人-alias 匹配", test_recall_by_alias),
        ("认人-模糊匹配", test_recall_fuzzy),
        ("认人-未找到", test_recall_not_found),
        ("四行档案卡", test_profile_card_four_lines),
        ("自定义数据输入", test_custom_people_input),
        ("正式数据-深圳前端命中", test_archive_shenzhen_frontend),
        ("正式数据-认人", test_archive_recall),
        ("28条全量兜底(含known圈层)", test_all_archive_records_robust),
        ("输出可 JSON 序列化", test_json_serializable),
        ("无替换字符且完全离线", test_no_replacement_char_and_offline),
    ]
    print("=== 引擎自测开始（%d 项）===" % len(tests))
    for name, fn in tests:
        check(name, fn)
    passed = sum(1 for _, ok, _ in RESULTS if ok)
    print("=== 结果：%d/%d 通过 ===" % (passed, len(RESULTS)))
    return 0 if passed == len(RESULTS) else 1


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except AttributeError:
        pass
    sys.exit(main())
