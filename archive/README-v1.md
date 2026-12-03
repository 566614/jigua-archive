# v1 规则引擎（已归档）

> 这是第一版实现：纯关键词命中 + 城市/圈层加权 + 模板话术，跑在 src/ 下。
> 已被 aiui/lib/retrieval.js 的 BM25 检索引擎取代。同一份 eval/gold.json 实测：
> v1 Recall@1 55.6% / Recall@3 77.8%，v2 为 92.6% / 100%（`python eval/eval_v1.py` 可复现）。
> 保留原因：作为迭代记录，被问「怎么演进的」时可以拿出来对比。不要在生产链路引用。

# 记挂 · 档案眼 — 本地数据引擎

完全离线的规则引擎，把「写下要办的事 → 找到合适的人 → 生成开场白 → 认人调档」这条链路复刻到眼镜端。纯 Python 标准库实现，不联网、不调用任何 AI API、不采集人脸或生物特征，输出均为可直接序列化的 `dict` / `list`。

## 文件

| 文件 | 作用 |
| --- | --- |
| `engine.py` | 核心引擎，含三个能力与数据加载器 |
| `test_engine.py` | 自测脚本，19 项断言 |
| `README.md` | 本文档 |

## 运行

```bash
cd C:/Users/Lenovo/Desktop/jigua-archive/src
python engine.py        # 演示：找人匹配 + 邀约话术 + 认人调档
python test_engine.py   # 自测，期望 19/19 通过
```

## 数据源与加载规则

`load_archive()` 按以下顺序取数：

1. **优先** `C:/Users/Lenovo/Desktop/jigua-archive/data/archive.json`（数据 Agent 产出，28 人：6 条真实脱敏 + 22 条合成）。
2. 文件不存在时，回退到 `engine.py` 内的 `SAMPLE_PEOPLE`（6 人开发样本，真实姓名与联系方式已全部替换为化名，如 `anon_001`）。

兼容两种顶层结构：`{"people": [...]}` 或直接是人物数组。缺失字段一律有兜底值，不会抛异常。

引擎实际读取的字段（其余字段原样保留、不参与计算）：

| 字段 | 类型 | 用途 |
| --- | --- | --- |
| `id` / `name` | str | 标识与显示。认人还支持 `alias` |
| `alias` | str 或 list | 认人模糊匹配 |
| `city` | str | 城市匹配，如「深圳」「湖南长沙」 |
| `tags` | list 或 str | 技能/标签匹配 |
| `skill` | str | 技能匹配（正式数据的 `前端开发` 等） |
| `resources` / `resource` | list 或 str | 资源匹配，命中额外加权 |
| `company` / `position` / `categories` | str / list | 身份行与技能匹配 |
| `howMet` | str | 邀约话术的相识背景 |
| `cares` | str | 邀约话术与「在意什么」 |
| `note` | str | 技能匹配兜底 |
| `freqDays` | int | 关系温度（越小越热），缺失时按 `warmth` 或默认分处理 |
| `warmth` | 0-100 | 正式数据预计算温度，优先使用并归一化到 0-25 |
| `lastContact` | str | 「昨天」等近期词或日期，辅助温度判断 |
| `circle` | str | 圈层权重，`zhijiao`/`core`/`acquaint`/`known`/`weak`（兼容 `xiangshi`/`shuren`） |

## 函数接口

### `load_archive(path=None) -> dict`

加载并归一化数据。传入 `path` 可覆盖默认路径。

```python
{
  "source": "archive",          # "archive" | "sample"
  "path": ".../data/archive.json",
  "count": 28,
  "people": [ ...归一化后的人物 dict... ]
}
```

### `find_people(query, top_n=3, people=None, source=None) -> dict`

找人匹配。从自然语言中抽取城市与能力概念，按 **城市 + 技能/资源 + 关系温度** 排序，返回 Top N 及逐人匹配理由。

- `query`：需求自然语言，如「去深圳找个会前端开发的朋友」「谁能帮我对接医院资源」。
- `top_n`：返回条数，默认 3。
- `people` / `source`：可选，显式传入数据集，便于测试或前端自定义数据源。

```python
{
  "query": "去深圳找个会前端开发的朋友",
  "source": "archive",
  "extracted": {
    "city": "深圳",
    "concepts": ["前端", "开发"],
    "topN": 3
  },
  "notice": "",                 # 无城市/能力命中时给出降级提示
  "matches": [
    {
      "rank": 1,
      "id": "p016",
      "name": "谷雨",
      "score": 129.0,
      "city": "深圳",
      "identity": "某工作室 前端工程师 项目搭子",
      "warmth": 18.0,
      "reasons": [
        "城市匹配：深圳",
        "能力/资源匹配：前端",
        "能力/资源匹配：开发",
        "关系温度：近期联系（约 14 天）"
      ]
    }
  ]
}
```

评分规则（可按需在文件顶部常量调整）：基础分 8 + 圈层权重 1~6 + 温度 0~25 + 城市命中 38 + 每个能力概念 24（来自 `resources` 再加 6）。同分时按温度、姓名稳定排序。

内置概念词典覆盖：前端、后端、开发、设计、运营、医院资源、面试求职、理财变现、高考志愿、情感支持、测绘地理、芯片半导体、生物医学。词典在 `SKILL_KEYWORDS`，新增关键词只需加同义词，无需改算法。

### `build_invitation(person) -> str`

对选中人生成一句可复制、得体的邀约开场白。只基于 `howMet` / `cares`，规则驱动、无网络调用。叙事型 `cares`（如「他说会把项目代码整理好发我一份」）自动改用「之前聊到……」句式，避免「挺看重聊起……」的尬句。

```python
"我们是高中同学，一直记得你挺看重小细节的情感价值。最近有件事想找你参谋下，方便聊聊吗？"
```

### `recall_person(name_or_alias, people=None, source=None) -> dict`

认人调档。支持精确姓名、`alias` 精确/包含匹配，以及 `difflib` 模糊匹配（相似度阈值 0.5）。

```python
{
  "query": "小静",
  "source": "archive",
  "found": true,
  "person": {
    "id": "p001",
    "name": "林A",
    "identity": "某高校 测绘工程（在读） 亲密朋友",
    "relationship": "至交｜高中同学｜最近联系：2026-08-14",
    "cares": "小细节的情感价值",
    "opening": "我们是高中同学，一直记得你挺看重小细节的情感价值。最近有件事想找你参谋下，方便聊聊吗？",
    "matchScore": 1.0
  },
  "candidates": [ {"name": "林A", "id": "p001", "score": 1.0} ]
}
```

### `format_profile_card(recall_result) -> list[str]`

把 `recall_person()` 结果渲染成眼镜端四行档案卡：

```
身份｜某高校 测绘工程（在读） 亲密朋友
关系｜至交｜高中同学｜最近联系：2026-08-14
在意什么｜小细节的情感价值
怎么开口｜我们是高中同学，一直记得你挺看重小细节的情感价值。最近有件事想找你参谋下，方便聊聊吗？
```

未找到时返回四行 `—` 占位，前端无需判空。

## 前端对接建议

- 找人页：调用 `find_people(query)`，把 `matches` 渲染为 Top 3 卡片，展示 `name`、`identity`、`reasons`；`notice` 非空时作为降级说明显示。
- 邀约按钮：对选中的 match 用 `id` 回查人物对象，调用 `build_invitation(person)`，结果可直接写入剪贴板。
- 认人页：调用 `recall_person(输入)` → `format_profile_card()`，四行直接渲染；`found=false` 时展示候选或空态。
- 所有函数都是同步纯计算，可在 WebView2 / 本地 Python 进程中直接调用，无需服务端。

## 自测覆盖

`python test_engine.py` 共 19 项：数据加载、样本脱敏、城市匹配、技能/资源匹配、Top3 结构与降级提示、关系温度排序、两类话术质量、叙事型话术、认人精确/别名/模糊/未找到、四行档案卡、自定义数据、正式数据深圳前端命中、正式数据认人、JSON 可序列化、无替换字符与离线约束。
