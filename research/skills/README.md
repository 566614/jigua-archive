# 「记挂·档案眼」AIUI 可复用技能清单

> 产出：资料搜索 Agent（skill-researcher）｜核实日期：2026-12-02
>
> **核实口径**：本文件所有链接均为本次实际 `WebFetch` 访问并读到正文（`✅ 已核实`）；仅在搜索结果中出现、未逐页打开的条目标注为 `🔍 仅搜索命中`。未确认的技术结论不写入正文。
>
> **来源标签**：`[官方]` Rokid/yodaos-project 官方仓库与文档｜`[社区]` 开发者真机实录与社区范本｜`[社区/范式]` 第三方开发的开发范式仓库
>
> **"用在本项目哪里"的说明**：本项目为眼镜端语音档案/备忘类智能体（记挂·档案眼），下述落地建议基于项目名与常见档案交互推断，供 team-lead 按实际 PRD 校正。

---

## 0. 最优先：可直接安装的官方 AIUI Skill

这是本次搜索最核心的可复用资产——Rokid 官方把 AIUI 开发知识做成了可安装的 coding-agent Skill。

| 项目 | 内容 |
| --- | --- |
| 链接 | https://github.com/yodaos-project/AIUI/blob/main/skills/aiui-dev/SKILL.md ✅ 已核实 |
| 安装 | `npx skills add https://github.com/yodaos-project/AIUI/tree/main/skills/aiui-dev` |
| 配套 | `aiui-debug`（日志/源码/设备证据诊断）、`aiui-optimize`（包体积审计）：https://github.com/yodaos-project/AIUI/tree/main/skills/aiui-dev ✅ 已核实 |
| 官方仓库 | https://github.com/yodaos-project/AIUI ✅ 已核实（注意：`jsar-project/AIUI` 会 301 到此仓库，旧链接在社区文章中仍常见） |
| 脚手架 | `npm create @yodaos-pkg/aiui-agent@latest my-agent`，生成 `pages/index/index.ink` 首页 ✅ 已核实 |

**SKILL.md 关键规则（原文要点）**：

- 不要因为某个 API / 组件 / CSS 属性 / 生命周期在 Web 或微信小程序里存在，就想当然认为 AIUI 也支持。按需加载 `references/`，不要一次全读。
- `references/` 含：`framework.md`（项目结构 / app.json / Page / Widget / Agent Worker / SFC / 打包）、`events.md`（生命周期 / 按键 / 焦点 / 语音唤醒 / 头部手势）、`components.md`、`wxss.md`、`animation.md`、`design/monochrome-green.md`、`design/full-color.md`、`apis/index.md` + 各域 API、`checklist.md`（交付检查清单）。
- `assets/` 提供脚手架：`minimal-page.ink`、`minimal-widget.ink`、`minimal-agent-worker.js`。
- **核心编写规则**：用 `export default { ... }` 注册 App / Page / Widget / Component / Agent Worker，**不要**用 `App()` / `Page()` / `Widget()` 这类注册函数；一个路由要么多文件 Page、要么单文件 `.ink` Page，**不要两者混用**。

**用在本项目**：作为 `fe-dev` / `be-dev` 编码前的第一份必读规范，直接安装 `aiui-dev` + `aiui-debug`，并把 `checklist.md` 作为提审前自检项。可显著降低"照搬 Web/小程序写法"导致的真机白屏与审核驳回。

---

## 1. ASR 语音识别：连续识别、静音收尾与权限

**来源 A（社区，真机上架作品）**：《言值》AI 表达教练 https://juejin.cn/post/7704197912935481378 ✅ 已核实

**结论**：`SpeechRecognition` 默认非连续模式，一段话结束即触发 `onend`，长语音会被截断（作者首次真机测试只识别到 12 字）。解法是 `continuous = true` + 页面自己维护"已确认文本 + 临时文本"+ 收尾条件交给页面。

```js
// pages/live/index.ink（节选）
onFinal: (segment) => {
  if (segment) {
    this.committedText = (this.committedText || '') + segment;
    this.lastActivityAt = Date.now();
  }
  this.partialText = '';
  this.answerText = this.committedText || '';
},
onPartial: (segment) => {
  this.partialText = segment || '';
  const full = (this.committedText || '') + this.partialText;
  this.answerText = full;
},
// 页面自己决定何时收尾
tick() {
  const chars = (this.answerText || '').trim().length;
  const idle = Date.now() - (this.lastActivityAt || this.answerStartAt);
  if (chars >= 8 && idle >= 5000) { this.finishAnswer('silence'); return; }
  if (chars < 8 && elapsed >= 15000) { this.finishAnswer('silence'); return; }
}
```

真机证据：CloudASR 连续返回两段（12 字 + 14 字），页面累计 26 字，中途换气不中断；静音 5 秒或单击均可收尾。

**来源 B（社区）**：《会拍你的番茄钟》 https://openrokid.csdn.net/6acf8742536f457592afe3d3.html ✅ 已核实

- ASR 打开 `interimResults` 做**实时字幕**，用户说话时文字即上屏，确认"它在听"。
- **打断机制**：用户说「退出 / 退下 / 别说了」直接中止当前语音轮次——终止识别、停动效、收面板，避免干等超时。
- 空闲 15 秒无语音输入，面板与聆听动效自动淡出。

**权限**：ASR 需要麦克风权限。社区范本中 `agent.json` / `app.json` 的权限写法有两种，见技能点 7。

**用在本项目**：档案口述录入是核心链路，必须 `continuous=true` + `committedText/partialText` 累积；沿用"静音 5s / 单击 / 绝对超时（建议 90s）"三路收尾；加一条"实时字幕"让用户看见识别结果；加"算了/取消"打断口令。

---

## 2. TTS 语音播报：speechSynthesis 用法

**来源 A（社区）**：《儿童语音科普助手》 https://openrokid.csdn.net/6a9576f83bda720d4b385b48.html ✅ 已核实

```js
const u = new SpeechSynthesisUtterance(text);
u.voice = this.voice;      // 角色音色 ID，如 'female-tianmei'
u.lang = 'zh-CN';
speechSynthesis.cancel();  // 关键：先取消上一条未播完的
speechSynthesis.speak(u, 'immediate');
```

真机坑："第二次语音播报没声"——上一次 utterance 未结束；解法是 `speak` 前先 `cancel()`，单例引用播放。

**来源 B（社区）**：《拍照识花》 https://juejin.cn/post/7704490991026241599 ✅ 已核实

```js
speechSynthesis.speak(new SpeechSynthesisUtterance(result.tts_content), 'immediate')
// 离页打断
_stopSpeech() { speechSynthesis.cancel(); }
```
`tts_content` 限制 30 字以内，适配眼镜朗读；念完即存档。

**来源 C（社区）**：《番茄钟》 https://openrokid.csdn.net/6acf8742536f457592afe3d3.html ✅ 已核实

TTS 没有结束回调，按「中文字数 × 260ms」估算播放时长，夹在 900–6200ms，用这个时长控制"说话中"动效和面板收起时机。

**用在本项目**：档案回读、条目确认都走 `speechSynthesis`；封装统一 `speak(text)`（内部先 `cancel()` + 单例 utterance），离页/打断时 `cancel()`；单句 ≤30 字；用字数×260ms 估算播报时长来驱动"播报中"状态，避免界面与语音不同步。

---

## 3. 手势门控：五条规则与真机审核驳回经验

**来源 A（社区，三轮审核驳回换来的经验）**：《救在身边》开发实录 https://juejin.cn/post/7707109094009372722 ✅ 已核实
（同内容另见 CSDN：https://openrokid.csdn.net/6afc21b040858c2d881c31c1.html ✅ 已核实）

**真机事件映射（RG-glasses2）**：

| 物理动作 | 实际事件序列 |
| --- | --- |
| 轻点 | `GlobalHook`，约 470ms 后系统补发 `Enter` |
| 双击 | `GlobalHook` ×2（约 240ms 间隔），再补发 `Backspace` |
| 前滑 | `GlobalHook` → 约 100ms → `ArrowRight` + `ArrowDown` |
| 后滑 | `GlobalHook` → 约 200ms → `ArrowLeft` + `ArrowLeft` + `ArrowUp` |

**一次滑动既包含"点击"又包含方向键**，不做门控就会同时触发"移动选择"和"确认"，页面连续跳步——这是该项目被审核连续驳回三次的根因。

**`utils/gesture.js` 五条规则（原文）**：

```js
// 1) 单击延迟 500ms 确认，用于区分单击/双击
// 2) 单击后 1000ms 内宿主补发的 Enter 忽略
// 3) 双击后 900ms 内宿主补发的 Backspace 忽略
// 4) 同一滑动的第二个方向键 180ms 内去重
// 5) 方向键到达即取消待执行的单击；滑动后 900ms 内只吞"补发的 Enter"
```

```js
onSwipe(dir) {
  if (this.tapGate) this.tapGate.cancel();  // 方向键一到，取消待确认的单击
  ...
}
```

**三轮驳回与修复**：
1. 滑动一次跳两步 → 新增 `gesture.js`，单击延迟 + 重复 Enter 吞掉 + 方向键去重。
2. "依旧重合" → 下载审核 AIX 包解包核对 + `adb logcat` 抓 `[key]` 事件；发现滑动开头先发 `GlobalHook`，300ms 定时器已提前触发确认 → 延迟改 **500ms**，且 `onSwipe` 第一行取消待执行单击。
3. 引导页底部图标选不中 → 把"滑动"从执行改为选择：滑动=移动高亮焦点，轻点/确认键=执行当前高亮项。

**方法论**：不要猜事件，去 `adb logcat` 抓事件；先用 AIX 包定位"改了没打进包"；把真机事件序列固化成 `test_gestures.cjs` 自动化测试；每次修复留截图/日志/包哈希。

**来源 B（社区，交叉验证）**：《言值》 https://juejin.cn/post/7704197912935481378 ✅ 已核实

`createTapGate` 实现（延迟 300ms 判定单击，1000ms 内补发 Enter 忽略，900ms 内补发 Backspace 吞掉）；滑动方向键成对去重（180ms 内只取第一个）。其真机为 Android 12，单击补发 Enter 为 550–600ms；与《救在身边》Android 14 的 470ms 不同——**时序参数必须以目标机型实测为准**。

**用在本项目**：直接抄 `utils/gesture.js` 五条规则作为基础设施；命令栏/档案列表采用"滑动移动焦点、轻点执行"语义；把真机事件序列写成回归测试；提审前按三轮驳回清单逐项自查。

---

## 4. 超时降级矩阵

**来源 A（社区）**：《言值》 https://juejin.cn/post/7704197912935481378 ✅ 已核实

| 场景 | 上限 | 超时行为 |
| --- | --- | --- |
| 模型可用性探测 | 3.5 秒 | 按不可用处理，切本地模式 |
| 单次 LLM 调用 | 45 秒 | 报错，由业务层回退 |
| 评分/生成 | 15 秒 | 回退本地规则评分 |
| 追问生成 | 6 秒 | 放弃追问，继续下一题 |
| 出题/内容升级 | 3 秒 | 保留内置题库题目 |

实现要点：设备能力统一收进 `utils/ai.js` 适配层做「可用性探测 → 调用 → 超时 → 降级」，页面只看到 `llmJSON()` / `speak()` / `createRecognizer()`；用 `Promise.race` 给 `LanguageModel.availability()` 加 3.5 秒上限，避免页面卡在"准备中"。

**"先渲染、后 AI"只适用于出题**：评分不会先亮本地分再换成 AI 分。

**来源 B（社区）**：《救在身边》 https://juejin.cn/post/7707109094009372722 ✅ 已核实

- 分诊 3 问、每题 10 秒倒计时，超时按**最保守选项**作答；整体 30 秒出结论。
- LLM/ASR 不可用或超时**静默回退规则引擎**，全程离线可用。
- 反馈语气护栏：0 分时不显示"未检测到有效回答"，改为"刚才没听清，没关系，再来一次就好"。

**来源 C（社区）**：《拍照识花》 https://juejin.cn/post/7704490991026241599 ✅ 已核实

拍照超时 10 秒、识别超时 15 秒；`setTimeout` + `session.destroy()` 终止 pending 的 `prompt()`。

**用在本项目**：建立统一降级矩阵——探测 3.5s / 档案检索调用 15s / 追问 6s / 内容升级 3s；LLM 超时回退到本地关键词索引 + 最近条目；ASR 超时回退到按键选择；所有失败态都必须有可见文案且流程可继续。

---

## 5. QuickJS 异步陷阱：未捕获 Promise 异常的表现与规避

**来源（社区，模拟器+真机踩坑）**：《拍照识花》 https://juejin.cn/post/7704490991026241599 ✅ 已核实

**核心结论**：AIUI 运行时是 QuickJS，不是浏览器。QuickJS 下**未捕获的 Promise 异常常表现为"页面没反应"**（而不是控制台报错）——页面用 `data.phase` 状态机渲染时，一旦停在 `shooting`，界面永远是"处理中"，连返回键都没反应。

具体坑与规避：

- **Promise 不 settle**：`takePhoto()` 参数为空时 Promise 不会 settle → 参数必须写全 `{ quality: 'high', mode: 'default', enableSystemPreview: true }`。
- **没有 `AbortController`**：`prompt()` 不接受 `signal` → 用 `setTimeout` + `session.destroy()` 终止。
- **所有 `await` 包 `try/catch`**，并用 `timedOut` 局部变量区分"超时"与"真实异常"。
- **两层定时器兜底**：拍照前 10 秒、跳转前 15 秒，超时 `setData({ phase: 'error' })`。
- `LanguageModel` 必须 `import { LanguageModel } from 'language-model'`；当成全局对象会得到 `not a function`。`session` 只有 `prompt()` / `destroy()`，没有 `session.read()`。
- 不支持 CSS 伪元素（`::before` / `::after`），用真实 `<view>` 子元素拼。

**来源 B（社区）**：《言值》 https://juejin.cn/post/7704197912935481378 ✅ 已核实

用 `Promise.race` 给能力探测加 3.5 秒上限；`LanguageModel.availability()` 偶发 IPC 慢，不加超时页面会卡在"准备中"。

**来源 C（社区）**：《救在身边》 https://juejin.cn/post/7707109094009372722 ✅ 已核实

"QuickJS 对个别语法/文件编码敏感"：页面全部 UTF-8（无 BOM）、避免动态 import、错误兜底静默。

**来源 D（社区）**：《番茄钟》 https://openrokid.csdn.net/6acf8742536f457592afe3d3.html ✅ 已核实

- **不支持嵌套 `ink:for`** → 20 格进度条改用扁平布尔字段 `p0..p19`。
- `ink:for` 部分场景渲染不可靠 → 8 行设置面板改显式字段 `vp0..vp7`。
- CSS 动画时序不可控 → 改用 `setInterval` 逐帧写 `opacity`/`height` 字符串。

**补充参考（🔍 仅搜索命中，未逐页核实）**：GitCode 博客《QuickJS 项目中未处理的 Promise 拒绝问题解析》https://blog.gitcode.com/74ba606ff03ba7c741cc9d632b810700.html 提到 QuickJS 提供 `JS_SetHostPromiseRejectionTracker` 与 CLI `--unhandled-rejection`；通用 JS 兜底可挂 `unhandledrejection` 监听。此机制在 AIUI 运行时是否可用**待核实**，不要直接依赖。

**用在本项目**：所有设备能力调用统一封装并强制 `try/catch` + 超时定时器；每个异步边界（识别/检索/播报/存储）都有显式 `phase` 与 `error` 可见态；禁用 CSS 伪元素与嵌套 `ink:for`；所有 `.ink` 文件 UTF-8 无 BOM。

---

## 6. 页面结构：Ink 页面、Widget 与状态机设计

**来源 A [官方]**：AIUI 版本概览 http://js.rokid.com/blog/002-aiui-beta-overview ✅ 已核实（跳转至 https://js.rokid.com/）

- OAF（Open Agent Format）工程：`AGENTS.md`（身份/指令/边界）、`app.json`（路由/窗口/启动页）、`app.js`（`onLaunch/onShow/onHide`）、`pages/`（每页 `index.js` / `index.wxml` / `index.wxss` / `page.json`）。页面生命周期 `onLoad → onShow → onReady → onHide → onUnload`。
- 组件：`View`、`ScrollView`、`Text`、`Image`、`ErrorState`、`Button`、`LottieView`；复杂组件 `Calendar`、`Canvas`、`Chart`。
- API 分组：AI（`LanguageModel.availability/create/prompt`）、设备（`Accelerometer`、`Gyroscope`、`AbsoluteOrientationSensor`）、网络（`fetch`/SSE/WebSocket，走蓝牙代理到手机）、存储（`localStorage` / `wx.setStorage`）、多媒体（`Sound` / `AudioPlayer` / `wx.createCameraContext`）。
- 跨平台：同一工程可跑 YodaOS Sprite / iOS / Android / Web；IDE 集成 AI 唤起、提审、发布。

**来源 B [官方 Skill]**：https://github.com/yodaos-project/AIUI/blob/main/skills/aiui-dev/SKILL.md ✅ 已核实 — 单文件 `.ink` SFC 四段式，见第 0 节。

**来源 C（社区）**：《救在身边》 https://juejin.cn/post/7707109094009372722 ✅ 已核实 — Ink 单文件三段式 + 五类节点状态机：

```html
<script def>
{ "navigationBarTitleText": "分诊", "disableScroll": true }
</script>
<script setup>
import wx from 'wx';
import { speak } from '../../utils/ai.js';
import { createTapGate, isConfirm, isBack, consume, swipeDirection,
         recentlyDoubleTapped, recentlySwiped, isDuplicateEnter } from '../../utils/gesture.js';
// data / onLoad / onKeyUp / 业务方法
</script>
<page><view class="jj-screen">…</view></page>
<style>…</style>
```

页面流转：`home → triage → guide(step/confirm/timer/cpr/end) → report`，旁路 `train/archive/family` + 桌面 Widget `guard(2×1)`。页面自包含、启动快；共享逻辑全部下沉到 `utils/`。

**来源 D（社区）**：《松一口气》 https://openrokid.csdn.net/6aeae94f40858c2d88187943.html ✅ 已核实 — MODES 表驱动状态机：

```js
export const MODES = [
  { id: 'relax', name: '放松呼吸', phases: [
    { id: 'inhale', name: '吸气', durationMs: 4000 },
    { id: 'hold', name: '停留', durationMs: 2000 },
    { id: 'exhale', name: '呼气', durationMs: 6000 } ] },
  { id: 'relief', name: '解压呼吸', phases: [/* 4-7-8 */] },
  { id: 'meditate', name: '冥想呼吸', phases: [/* 4-4-4-4 */] }
];
```

`confirmMode(modeId, auto)` 统一入口；四状态 `ready / running / paused / done` 控制按钮；**deadline 结转**而非逐帧累减：新段 deadline = 上一段原定 deadline + 新段时长，`while` 循环补过多个边界，播报只念最后一条。首屏 5 秒倒计时，无操作按高亮项自动开始；参数非法一律静默回退默认值。

**用在本项目**：采用 `AGENTS.md + app.json + pages/*.ink + utils/*` 结构；档案列表用 MODES 式数据表驱动；计时/轮次用 deadline 结转；两屏共用一个页面时用同一 `setData` 切换两个 class，避免叠屏。

---

## 7. 隐私配置：不申请摄像头权限

**来源（社区，正面范本）**：《救在身边》 https://juejin.cn/post/7707109094009372722 ✅ 已核实

> 权限只申请了 `RECORD_AUDIO`。不申请摄像头，是因为这个场景里"看"没有用——用户要看的是伤者，不是屏幕。

`agent.json` 声明权限（名称/图标/权限/版本）；`app.json` 全局窗口配置。另配 `utils/guard.js` 对 30 个高风险词做发布前扫描；所有记录/演练/家庭卡**只存本机，不上传录音原文**。

**来源（社区，反面对照）**：《儿童语音科普助手》 https://openrokid.csdn.net/6a9576f83bda720d4b385b48.html ✅ 已核实

该作品需要拍照识物，缺相机权限时报"相机不可用"，解法是补 `camera/microphone/network` 声明。**本项目不需要识物，不应照抄此权限声明。**

**来源（社区，反面对照）**：《拍照识花》 https://juejin.cn/post/7704490991026241599 ✅ 已核实（`app.json` 中 `"permissions": ["CAMERA"]`）、《番茄钟》 https://openrokid.csdn.net/6acf8742536f457592afe3d3.html ✅ 已核实（`permissions: ["GEOLOCATION","CAMERA","RECORD_AUDIO","INTERNET"]`）。

**用在本项目**：`agent.json` / `app.json` **只声明麦克风权限**；不写 `CAMERA`、不写 `GEOLOCATION`；不调用 `wx.createCameraContext()`；档案文本与录音原文只存本地 Storage，并在 `AGENTS.md` 写明隐私边界。

---

## 8. 可直接借鉴的社区开发范式与源码仓库

**[社区/范式]** https://github.com/wangqioo/Rokid-AIUI ✅ 已核实

核心思想："契约驱动 AIUI 开发"——预定义 UI 契约 + 设备能力 API + AI 生成结构化数据 + 眼镜 HUD 设计规则 + 本地调试与 `.aix` 打包。仓库含 8 篇文档（`01-aiui-core-model.md` … `08-contest-app-patterns.md`）、4 个模板（`ai-coach` / `camera-lab` / `sensor-lab` / `static-scene`）、工具脚本。设计原则：short / glanceable / stable / high contrast / 黑底绿线 HUD / 一次一个主结果 / 无大段文字。工作流：定义场景 → 定义 UI 契约 → 定义设备能力 → 最小 HUD → 状态逻辑放 `lib/` → `node --test` → `aiui-open` → `aiui-aix pack` → 真机。

**[社区，含完整源码]** 《言值》 https://gitee.com/zou-haodong1/yanzhi-aiui-agent ✅ 链接在原文中给出（本 Agent 未逐页打开仓库内容，标注 `🔍 源码内容待核实`）。19 个源码文件 / 4486 行 / 5 页 + 1 Widget，含 `utils/ai.js`、`gesture.js`、`scoring.js`、`store.js`，是最接近"档案+评分+状态机"的可参考工程。

**[社区]** 《松一口气》 https://openrokid.csdn.net/6aeae94f40858c2d88187943.html ✅ 已核实、`《会拍你的番茄钟》` https://openrokid.csdn.net/6acf8742536f457592afe3d3.html ✅ 已核实、`《拍照识花》` https://juejin.cn/post/7704490991026241599 ✅ 已核实、`《儿童语音科普助手》` https://openrokid.csdn.net/6a9576f83bda720d4b385b48.html ✅ 已核实。

**[官方]** 入门与导入流程：https://blog.csdn.net/hashtant/article/details/164342175 ✅ 已核实（AIUI Studio `https://aiui.rokid.com/`，支持对话创建 / 本地导入 / GitHub 导入；官方 Sample：https://github.com/jsar-project/AIUI/tree/main/samples，会重定向到 yodaos-project/AIUI）。官方中文快速开始：https://js.rokid.com/AIUI/guide/quickstart?version=0.16.1&lang=zh-CN 🔍 仅搜索命中，未逐页核实。

**用在本项目**：优先安装官方 `aiui-dev` Skill 约束编码；参考 `wangqioo/Rokid-AIUI` 的契约驱动工作流与黑底绿线 HUD 规范；参考《言值》的 `utils/` 分层组织档案能力层。

---

## 9. 风险与待核实事项

1. **机型时序差异**：《救在身边》RG-glasses2（Android 14）单击补发 Enter 约 470ms，《言值》Rokid Glasses（Android 12）约 550–600ms。手势延迟参数（500ms）需在目标机型重新抓 `adb logcat` 校准，不可直接照搬。
2. **仓库迁移**：`jsar-project/AIUI` 已重定向至 `yodaos-project/AIUI`；社区文章中的旧 URL 可能失效，以新仓库为准。
3. **验证环境差异**：《拍照识花》作者明确"真机调试尚未系统开展"，其结论主要来自 AIUI Studio 模拟器；涉及取景/光照/语音播报的结论需真机复测。
4. **未逐页核实**：第 5 节 GitCode 博客的 `JS_SetHostPromiseRejectionTracker`、第 8 节 Gitee 源码仓库、官方 quickstart 中文页，均仅搜索命中，使用前须自行打开确认。
5. **本文件不含任何参赛策略内容**，仅整理技术资料。

---

## 技能点覆盖自检

| # | 技能点 | 主要链接 | 核实状态 |
| --- | --- | --- | --- |
| 0 | 官方可复用 AIUI Skill | yodaos-project/AIUI `skills/aiui-dev` | ✅ 已核实 |
| 1 | ASR 连续识别/静音收尾/权限 | 言值掘金 + 番茄钟 CSDN | ✅ 已核实 |
| 2 | TTS speechSynthesis | 儿童助手 CSDN + 拍照识花掘金 + 番茄钟 | ✅ 已核实 |
| 3 | 手势门控五条规则 + 审核驳回 | 救在身边掘金/CSDN + 言值 | ✅ 已核实 |
| 4 | 超时降级矩阵 | 言值 + 救在身边 + 拍照识花 | ✅ 已核实 |
| 5 | QuickJS 异步陷阱 | 拍照识花 + 言值 + 救在身边 + 番茄钟 | ✅ 已核实（补充条目 🔍） |
| 6 | 页面结构/Ink/Widget/状态机 | 官方概览 + 官方 Skill + 救在身边 + 松一口气 | ✅ 已核实 |
| 7 | 隐私配置/不申请摄像头 | 救在身边（正）+ 儿童助手/拍照识花/番茄钟（反） | ✅ 已核实 |
| 8 | 社区范式与源码仓库 | wangqioo/Rokid-AIUI + 官方仓库 | ✅ 已核实（部分 🔍） |
