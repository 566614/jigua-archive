# 记挂·档案眼 —— 可参考论文与权威资料

本文件整理与「记挂·档案眼」（基于个人档案/人脉关系做本地检索与提醒的产品）相关的学术与法规资料，供设计决策引用。

**核实方法**：2026-12-02 通过 WebSearch 检索候选，再用 WebFetch 实际访问 arXiv abs 页面、DOI 解析页、PMC 全文页与官方法规页确认标题、作者、发表处与正文存在。凡标注【已核实链接】者均为本次实际访问确认；未确认者一律不收录。

**共收录 9 条**：5 篇 arXiv 论文（均逐一访问 abs 页确认）、2 篇情绪科学综述/元分析、1 篇本地优先软件经典论文、1 部中国官方法规。

---

## 一、人脉 / 关系网络检索

### 1. Ranking Users in Social Networks with Motif-based PageRank
- **作者**：Huan Zhao, Xiaogang Xu, Yangqiu Song, Dik Lun Lee, Zhao Chen, Han Gao（含腾讯研究者）
- **年份 / 发表处**：2019，IEEE TKDE（arXiv 备注：Accepted in TKDE 2019）
- **链接**：https://arxiv.org/abs/1912.11817 【已核实链接】
- **要点**：用 motif（三角等小子图）刻画社交网络中的高阶关系，把传统 PageRank 从一阶边扩展到高阶结构，用户排序显著优于基线。可支撑本项目「从档案里找相关联系人」时，按共同经历/共同联系人等高阶关系而非单纯档案相似度排序。

### 2. User recommendation in reciprocal and bipartite social networks -- a case study of online dating
- **作者**：Kang Zhao, Xi Wang, Mo Yu, Bo Gao
- **年份 / 发表处**：2013 首次提交，2014 修订；IEEE Intelligent Systems
- **链接**：https://arxiv.org/abs/1311.2526 【已核实链接】
- **要点**：针对互惠网络（双方都要同意才能建立连接）提出同时建模用户"挑选他人的偏好"与"被他人挑选的吸引力"的协同过滤模型。可支撑人脉推荐需考虑双向意愿，避免把单方面"想联系"的人当作有效候选。

---

## 二、端侧 / 隐私检索

### 3. As We May Search: Local-First Information Retrieval
- **作者**：Saber Zerhoudi, Adam Roegiest, Jelena Mitrovic, Michael Granitzer
- **年份 / 发表处**：2026，ACM SIGIR ICTIR 2026（7 月 25 日，墨尔本）
- **链接**：https://arxiv.org/abs/2606.29652 【已核实链接】
- **要点**：提出 local-first IR：索引、模型、推理全在用户设备，远端服务可选；实验显示 10 万文档内密集检索保持 91% 以上 nDCG@10，HNSW 近似索引扩展到 100 万仅损失约 2%，7B 本地模型答案质量距云端基线约 4 分。直接支撑「档案眼」本地检索架构的可行性、三维设计框架（隐私与控制 / 能力 / 可及性）以及规模上限参考。

### 4. Local-First Software: You Own Your Data, in spite of the Cloud
- **作者**：Martin Kleppmann, Adam Wiggins, Peter van Hardenberg, Mark McGranaghan
- **年份 / 发表处**：2019，ACM SIGPLAN Onward! 2019，pp.154-178，DOI: 10.1145/3359591.3359737
- **链接**：https://martin.kleppmann.com/papers/local-first.pdf 【已核实链接】（官方 PDF 全文可读）
- **要点**：提出本地优先软件七项原则（网络可选、默认安全与隐私、用户最终拥有与控制数据等），并论证 CRDT 是实现基础。可作为本项目「档案不上云、用户掌控自己的数据」原则的权威出处，尤其适合个人档案这类长期私人数据。

---

## 三、邀约 / 沟通话术生成

### 5. Polite Dialogue Generation Without Parallel Data
- **作者**：Tong Niu, Mohit Bansal
- **年份 / 发表处**：2018，TACL（Transactions of the ACL）
- **链接**：https://arxiv.org/abs/1805.03162 【已核实链接】
- **要点**：提出三种弱监督方法（Fusion、LFT、Polite-RL），在没有平行语料的条件下生成可控礼貌度的对话回复；LFT 与强化学习方法能在不牺牲上下文相关性的前提下提升礼貌度。可支撑「生成邀约话术」时按场景调节礼貌级别且无需大量人工平行标注。

### 6. Polite or Direct? Conversation Design of a Smart Display for Older Adults Based on Politeness Theory
- **作者**：Yaxin Hu, Yuxiao Qu, Adam Maus, Bilge Mutlu
- **年份 / 发表处**：2022，ACM CHI 2022
- **链接**：https://arxiv.org/abs/2203.15767 【已核实链接】
- **要点**：把语音交互划分为 request、suggest、instruct、comment、welcome、farewell、repair 七类言语行为，按"面子需求"为每类匹配礼貌策略，并用线上研究（n=64）与实地研究（n=15）验证；还归纳出四类用户 persona。邀约属于 request/suggest 类，可据此设计礼貌策略与个性化话术风格。

---

## 四、情绪识别的科学争议（反面资料，用于合规论证）

### 7. Emotional Expressions Reconsidered: Challenges to Inferring Emotion From Human Facial Movements
- **作者**：Lisa Feldman Barrett, Ralph Adolphs, Stacy Marsella, Aleix M. Martinez, Seth D. Pollak
- **年份 / 发表处**：2019，Psychological Science in the Public Interest, 20(1), 1-68，DOI: 10.1177/1529100619832930
- **链接**：https://doi.org/10.1177/1529100619832930 【已核实链接】；开放全文 https://par.nsf.gov/servlets/purl/10296047
- **要点**：系统检验"从面部动作推断情绪"这一常识假设，结论是六种基本情绪的表达随文化、情境、个体差异很大，同一面部构型（如皱眉）常传达非情绪信息，不足以可靠推断内在状态。支撑本项目的合规立场：不根据表情自动判定用户或联系人的情绪，避免"读心"式推断与误判。

### 8. Interactions between faces and visual context in emotion perception: A meta-analysis
- **作者**：Ben A. Steward, Paige Mewton, Romina Palermo, Amy Dawel
- **年份 / 发表处**：2025（在线发表 2025-04-03），DOI: 10.3758/s13423-025-02678-6，PMCID: PMC12426097
- **链接**：https://pmc.ncbi.nlm.nih.gov/articles/PMC12426097/ 【已核实链接】
- **要点**：汇总 37 篇文章、1020 个效应量、3198 名被试，发现面部与身体姿态/场景背景对情绪标签判断都有大效应；在控制情绪一致性与信号清晰度后，面部并不比背景更具影响力。进一步佐证单一表情信号不可靠，若系统使用情绪线索应结合上下文，而非仅凭面部。

---

## 五、人脸识别合规（法规参考，非论文）

### 9. 人脸识别技术应用安全管理办法
- **发布机关 / 年份**：国家互联网信息办公室、中华人民共和国公安部令第 19 号；2025-03-13 公布，2025-06-01 施行
- **链接**：https://www.cac.gov.cn/2025-03/21/c_1744174262156096.htm 【已核实链接】（中国网信网官方全文）
- **要点**：第 4 条要求特定目的与充分必要、采取对个人权益影响最小的方式；第 6 条要求单独同意且可便捷撤回；第 8 条原则上要求人脸信息存储于设备内、不得联网外传；第 10 条禁止将人脸识别作为唯一验证方式。可作为本项目「默认不采集人脸/生物特征、本地存储、提供替代方式、最小必要」设计的法规依据。

---

## 待进一步检索（未找到可靠可核实来源，故不收录）

- 专门针对"个人人脉档案"的 people search / relationship-aware ranking 的工业界论文：本次检索到的 PAIR（LinkedIn Premium 人脉推荐）仅见于第三方站点 alphaxiv.org，未能在 arXiv 官方页核实，故不收录。
- 端侧多模态个人档案检索（如 omni-macos）仅见第三方博客转述，未在 arXiv 官方页核实，故不收录。
