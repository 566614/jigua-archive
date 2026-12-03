# 记挂 · 档案眼 JIGUA ARCHIVE

> Rokid Glasses 上的关系档案检索智能体。说一句「去深圳找个会前端的」，四行绿字浮出人选、档案和开口话术——只有佩戴者看得见。

参赛：Spatial Joy 2026 · Rokid AIUI 智能体黑客松 · 成都站

---

## 它解决什么

两件在中国人的社交里天天发生、但没人解决的事：

| 痛点 | 现状 | 档案眼 |
| --- | --- | --- |
| 想找某类人（如深圳会前端的），翻遍微信几百个好友找不到 | 靠记忆、靠问人、靠翻三年前的聊天记录 | 说一句话，按城市 + 能力 + 关系温度排出人选与匹配理由 |
| 见面认得这张脸，就是想不起名字，掏手机查很尴尬 | 硬撑，或者假装记得 | 低声说个名字，四行档案浮在眼前，对方看不见 |

手机做不到的不是「查」，是**当场、不掏手机、不让对方看见**。这是眼镜形态独占的能力。

## 三个硬数字（全部实测，可复现）

| 指标 | 数值 | 怎么来的 |
| --- | --- | --- |
| 知识库规模 | 28 人 / 84 个检索分片 | `python kb/build_kb.py` |
| Recall@1 / Recall@3 | **92.6% / 100%** | `node eval/run_eval.mjs`，30 条人工标注查询 |
| 检索延迟 p50 / p95 | **0.26 ms / 1.20 ms** | 同上，端侧单线程 |
| 负例准确率 | **100%**（3/3） | 该说「没有」时真的说了，不硬凑 |
| 前后端排序一致性 | **30/30** | `python eval/cross_check.py`，JS 与 Python 双实现逐条比对 |

评测集是人工标注后**才开始跑分**，跑分结果没有回改标注。`eval/report.json` 保留逐条明细。

### 同一个评测集上的迭代对比

| 版本 | 做法 | Recall@1 | Recall@3 |
| --- | --- | --- | --- |
| v1（`archive/engine-v1.py`） | 关键词命中 + 城市/圈层硬加权 | 55.6% | 77.8% |
| v2（`aiui/lib/retrieval.js`） | BM25 + 二元分词 + 同义词扩展 + 置信度门槛 | **92.6%** | **100%** |

复现：`python eval/eval_v1.py` 与 `node eval/run_eval.mjs`。

## 架构

```
        ┌─────────────────────── 端侧（AIUI / QuickJS，主链路） ───────────────────────┐
语音 ──▶ │  retrieval.js  分词 → BM25 → 同义词扩展 → 城市/能力/温度先验 → 置信度门槛   │
        │       │                                                                     │
        │       ▼                                                                     │
        │  compose.js    四行档案卡 / 邀约话术（确定性模板，同一档案永远同一句）        │
        │       │                                                                     │
        │       ▼                                                                     │
        │  enhance.js    可选：宿主 LanguageModel 把话术写自然，6 秒超时静默回退        │
        └───────────────┬─────────────────────────────────────────────────────────────┘
                        │  同一份 kb.json + lexicon.json
        ┌───────────────▼───────────────┐
        │  后端（Python 标准库，零依赖）  │  server/api.py
        │  /api/search  /api/recall      │  浏览器控制台 + 评测对照 + 未来档案同步入口
        │  /health      /stats           │
        └───────────────────────────────┘
```

**为什么后端不是运行时依赖**：Rokid 眼镜端不直连外网，任何依赖云端的链路在会场断网就翻车。
所以主链路全离线，后端承担的是档案服务、演示控制台和双实现交叉验证。

## 目录

```
aiui/                   AIUI 智能体工程（GitHub 导入时目录填这个）
├── AGENTS.md           身份、意图路由、行为铁律
├── app.json            lifetime=cut + pages
├── lib/
│   ├── kb.js           知识库分片（自动生成，勿手改）
│   ├── lexicon.js      概念词典（自动生成，勿手改）
│   ├── retrieval.js    BM25 检索引擎
│   ├── compose.js      四行卡与话术生成
│   └── enhance.js      大模型增强 + 超时兜底
└── pages/index/index.ink

kb/                     知识库构建
├── lexicon.json        概念词典唯一数据源（29 概念 / 8 省 / 8 城市别名）
└── build_kb.py         切分片并生成端侧 + 后端产物，硬校验不过就退出

server/                 后端
├── search_engine.py    与 JS 同算法的 Python 实现
└── api.py              stdlib HTTP 服务 + 浏览器控制台

eval/                   评测
├── gold.json           30 条人工标注查询
├── run_eval.mjs        Recall / MRR / 延迟
├── verify.mjs          结构校验 + 把 .ink 抽出来实跑页面逻辑
├── cross_check.py      JS 与 Python 排序一致性
└── smoke.mjs           冒烟测试

data/archive.json       28 条档案（6 条真实脱敏 + 22 条虚构）
archive/                v1 规则引擎（已被 BM25 检索引擎取代，留作迭代记录）
docs/                   参赛材料与报名表填写卡
research/               已核实的技能资料与论文清单
```

## 跑起来

```bash
# 重建知识库（改了 data/archive.json 或 kb/lexicon.json 之后必须跑）
python kb/build_kb.py

# 全量校验：冒烟 + 页面实跑 + 评测 + 前后端一致性
node eval/smoke.mjs
node eval/verify.mjs
node eval/run_eval.mjs
python eval/cross_check.py

# 启后端控制台，浏览器打开 http://127.0.0.1:8787/
python server/api.py
```

## 导入 AIUI Studio

**走本地导入**（仓库是私有的，GitHub 导入平台读不到）：

1. `https://aiui.rokid.com/` → 新建智能体 → 选「本地导入」
2. 目录选 `C:\Users\Lenovo\Desktop\jigua-archive\aiui`（这一层能看到 `app.json`）
3. 或直接上传 `dist/jigua-archive-aiui.zip`

详细步骤、真机打包、现场常见坑见 `docs/AIUI本地导入与真机验证.md`。

导入后说两句验：

- `去深圳找个会前端开发的朋友` → 应出「简宁 · 深圳 · 前端开发（在读）」90 分
- `查小静` → 应出「林A · 至交 · 长沙」四行卡

## 合规设计（刻意的，不是功能缺失）

原始需求里有人脸识别、微表情判情绪、通缉犯比对。三项全部砍掉，理由写在 `docs/` 的参赛材料里：

- 一对多人脸比对落入《人脸识别技术应用安全管理办法》第 19 条的「辨识特定个人」，需单独同意；
- 人脸信息按第 8 条必须存于设备内不得联网外传，云端方案直接违规；
- 微表情判情绪缺乏科学依据（Barrett 等 2019 综述与 2025 元分析均否定），且欧盟 AI 法案已禁职场情绪识别。

替代方案是「说出名字 → 调你自己的档案」，能力边界清晰，且**库外的人查不到**——这是设计约束，不是 bug。
