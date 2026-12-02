<script type="application/json" def>
{
  "navigationBarTitleText": "档案眼 · ARCHIVE",
  "description": "记挂档案眼 Rokid 眼镜端：说名字出档案，说需求出人选，绿字私密显示。",
  "schema": {
    "data": {
      "type": "object",
      "properties": {
        "text": {
          "type": "string",
          "minLength": 1,
          "description": "用户说出的一句完整指令：查某人的档案，或找某类人。"
        }
      },
      "required": ["text"]
    }
  }
}
</script>

<script setup>
/* 档案眼 · 本地规则引擎（QuickJS 兼容，无网络、无摄像头） */
const CITY_WORDS = ["深圳", "北京", "上海", "广州", "成都", "武汉", "杭州", "长沙", "南京", "苏州"];
const SKILL_WORDS = [
  "前端", "后端", "设计", "运营", "金融", "内容", "教育", "产品", "开发", "数据",
  "独立开发", "全栈", "算法", "市场", "销售", "法务", "医疗", "摄影", "剪辑", "写作"
];
const FIND_WORDS = ["找", "找个", "找找", "谁", "有没有", "推荐", "介绍", "帮我找"];
const RECALL_WORDS = ["查", "查一下", "调档", "是谁", "看看", "资料"];

// 演示档案库（与 data/archive.json 同源，挑典型条目内嵌保证离线可用）
const ARCHIVE = [
  { id: "p011", name: "简宁", alias: ["阿宁"], circle: "核心", city: "深圳", skill: "前端开发",
    tags: ["前端", "React", "深圳"], company: "某科技公司", howMet: "大学同学",
    cares: "开源项目和维护者社区", lastContact: "2026-10-12", freqDays: 21, warmth: 78 },
  { id: "p016", name: "谷雨", alias: ["小雨"], circle: "熟人", city: "深圳", skill: "前端开发",
    tags: ["前端", "TypeScript", "深圳"], company: "某互联网公司", howMet: "行业活动认识",
    cares: "前端工程化和性能优化", lastContact: "2026-11-02", freqDays: 30, warmth: 65 },
  { id: "p003", name: "林A", alias: ["小静"], circle: "至交", city: "武汉", skill: "内容运营",
    tags: ["运营", "内容", "武汉"], company: "某高校", howMet: "高中同学",
    cares: "小细节的情感价值", lastContact: "2026-11-14", freqDays: 30, warmth: 92 },
  { id: "p007", name: "林C", alias: [], circle: "熟人", city: "北京", skill: "金融投资",
    tags: ["金融", "北京", "资源"], company: "某机构", howMet: "实习认识",
    cares: "行业报告和理性判断", lastContact: "2026-09-20", freqDays: 45, warmth: 58 },
  { id: "p021", name: "沈知远", alias: ["老沈"], circle: "核心", city: "成都", skill: "产品设计",
    tags: ["设计", "产品", "成都"], company: "某工作室", howMet: "项目合作",
    cares: "设计系统和用户体验", lastContact: "2026-11-05", freqDays: 21, warmth: 82 }
];

function pad2(n) { return n < 10 ? "0" + n : String(n); }
function nowTime() { const d = new Date(); return pad2(d.getHours()) + ":" + pad2(d.getMinutes()); }

function containsAny(text, words) {
  for (let i = 0; i < words.length; i += 1) {
    if (text.indexOf(words[i]) >= 0) return true;
  }
  return false;
}

function cleanInput(text) {
  return String(text || "")
    .replace(/^(档案眼[，,、\s]*)?/, "")
    .replace(/^(查一下|查|调档|帮我查[，,、\s]*)/, "")
    .trim();
}

function isFindIntent(text) { return containsAny(text, FIND_WORDS); }

function parseCity(text) {
  for (let i = 0; i < CITY_WORDS.length; i += 1) {
    if (text.indexOf(CITY_WORDS[i]) >= 0) return CITY_WORDS[i];
  }
  return "";
}

function parseSkill(text) {
  let hit = "";
  for (let i = 0; i < SKILL_WORDS.length; i += 1) {
    if (text.indexOf(SKILL_WORDS[i]) >= 0) {
      if (SKILL_WORDS[i].length > hit.length) hit = SKILL_WORDS[i];
    }
  }
  return hit;
}

function findPeople(query) {
  const city = parseCity(query);
  const skill = parseSkill(query);
  const scored = [];
  for (let i = 0; i < ARCHIVE.length; i += 1) {
    const p = ARCHIVE[i];
    let score = 0;
    const reasons = [];
    if (city && p.city === city) { score += 50; reasons.push(city); }
    if (skill && (p.skill.indexOf(skill) >= 0 || p.tags.join("").indexOf(skill) >= 0)) {
      score += 40; reasons.push(skill);
    }
    if (!city && !skill) { score = p.warmth / 4; reasons.push("关系温度"); }
    else if (score > 0) { score += p.warmth / 10; reasons.push("关系温度"); }
    if (score > 0) {
      scored.push({ person: p, score: Math.round(score), reasons: reasons });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return {
    city: city, skill: skill,
    matches: scored.slice(0, 3),
    notice: scored.length === 0 ? "换个城市或技能试试" : ""
  };
}

function relationClause(howMet) {
  const raw = String(howMet || "").trim();
  if (!raw) return "";
  if (raw.indexOf("同学") >= 0) return "老同学，";
  if (raw.indexOf("同事") >= 0) return "前同事，";
  if (raw.indexOf("活动") >= 0 || raw.indexOf("认识") >= 0) return "上次活动认识的";
  if (raw.indexOf("合作") >= 0 || raw.indexOf("项目") >= 0) return "之前合作过的";
  if (raw.indexOf("实习") >= 0) return "实习时认识的";
  return raw.slice(0, 8) + "的";
}

function carePhrase(cares) {
  const raw = String(cares || "").trim();
  if (raw.length <= 18) return raw;
  return raw.slice(0, 18) + "…";
}

function isNarrative(cares) {
  const raw = String(cares || "");
  return raw.indexOf("说") >= 0 || raw.indexOf("聊") >= 0 || raw.indexOf("提到") >= 0;
}

function invitation(person) {
  const p = person || {};
  const clause = relationClause(p.howMet || "");
  const care = carePhrase(p.cares || "");
  const narrative = isNarrative(p.cares || "");
  let text = "";
  if (care && clause) {
    text = narrative
      ? clause + "之前聊到" + care + "，最近有件事想找你参谋，方便吗？"
      : clause + "一直记得你挺看重" + care + "，最近有件事想找你参谋，方便吗？";
  } else if (care) {
    text = "一直记得你挺看重" + care + "，最近有件事想听听你想法，方便吗？";
  } else if (clause) {
    text = clause + "好久没联系，最近有件事想找你帮忙，方便吗？";
  } else {
    text = "好久没联系，最近有件事想找你聊聊，方便吗？";
  }
  return text;
}

function recallPerson(name) {
  const key = cleanInput(name);
  if (!key) return null;
  for (let i = 0; i < ARCHIVE.length; i += 1) {
    const p = ARCHIVE[i];
    if (p.name === key) return p;
    for (let j = 0; j < p.alias.length; j += 1) {
      if (p.alias[j] === key) return p;
    }
  }
  for (let i = 0; i < ARCHIVE.length; i += 1) {
    if (ARCHIVE[i].name.indexOf(key) >= 0 || key.indexOf(ARCHIVE[i].name) >= 0) return ARCHIVE[i];
  }
  return null;
}

function shortOpener(person) {
  const p = person || {};
  const care = carePhrase(p.cares || "");
  if (care) return "记得你看重" + care.slice(0, 10) + "，最近忙啥？";
  return "好久没联系，最近忙啥？";
}

function profileLines(p) {
  if (!p) return ["NO RECORD // 未建立档案", "换个名字或说需求再试", "", ""];
  return [
    "01 " + p.name + " · " + p.circle + " · " + p.city,
    "02 " + p.howMet + " · 上次 " + p.lastContact,
    "03 在意：" + carePhrase(p.cares || ""),
    "04 开口：" + shortOpener(p)
  ];
}

function buildState(text) {
  const raw = String(text || "").trim();
  if (!raw) {
    return { phase: "standby", code: "RF-000 / 2026", lines: ["ARCHIVE // STANDBY", "说名字出档案 · 说需求出人选"], footer: "● 待机中", time: nowTime() };
  }
  if (isFindIntent(raw)) {
    const res = findPeople(raw);
    if (!res.matches.length) {
      return { phase: "miss", code: "RF-000 / 2026", lines: ["NO RECORD", res.notice, "", ""], footer: "● 未命中", time: nowTime() };
    }
    const first = res.matches[0];
    const inv = invitation(first.person);
    return {
      phase: "result", code: "RF-" + first.person.id.replace("p", "") + " / 2026",
      lines: [
        "01 " + first.person.name + " · " + first.person.city + " · " + first.person.skill,
        "02 匹配：" + first.reasons.join(" / ") + " · " + first.score + "分",
        "03 开口：" + shortOpener(first.person),
        "04 另选：" + res.matches.slice(1).map(function (m) { return m.person.name; }).join(" / ")
      ],
      footer: "● ACCESS GRANTED", time: nowTime()
    };
  }
  const p = recallPerson(raw);
  const lines = profileLines(p);
  return {
    phase: p ? "result" : "miss",
    code: p ? "RF-" + p.id.replace("p", "") + " / 2026" : "RF-000 / 2026",
    lines: lines,
    footer: p ? "● ACCESS GRANTED" : "● 未命中",
    time: nowTime()
  };
}

export default {
  data: {
    state: buildState(""),
    lastTap: 0
  },

  onLoad(query) {
    const input = query || {};
    this.setData({ state: buildState(input.text) });
  },

  onTap() {
    // 真机手势门控：单击延迟约 500ms 确认，避免与滑动误触发冲突
    const now = Date.now();
    if (now - this.data.lastTap < 500) return;
    this.data.lastTap = now;
    const self = this;
    setTimeout(function () {
      self.setData({ state: buildState("") });
    }, 500);
  }
};
</script>

<page>
  <view class="screen">
    <view class="archive-mark">档案眼 / ARCHIVE</view>
    <view class="code-line">{{state.code}}</view>
    <view class="scanline"></view>
    <view class="lines">
      <text class="line">{{state.lines[0]}}</text>
      <text class="line">{{state.lines[1]}}</text>
      <text class="line">{{state.lines[2]}}</text>
      <text class="line">{{state.lines[3]}}</text>
    </view>
    <view class="footer">
      <text>{{state.footer}}</text>
      <text>{{state.time}}</text>
    </view>
  </view>
</page>

<style>
.screen {
  width: 100%; height: 100%;
  background: #000;
  color: #7CFFB2;
  font-family: monospace;
  display: flex; flex-direction: column;
  padding: 24rpx; box-sizing: border-box;
}
.archive-mark { font-size: 20rpx; opacity: 0.75; letter-spacing: 2rpx; }
.code-line { font-size: 18rpx; opacity: 0.6; margin-top: 8rpx; }
.scanline {
  height: 2rpx; margin: 18rpx 0;
  background: linear-gradient(90deg, transparent, #7CFFB2, transparent);
  opacity: 0.5;
}
.lines { flex: 1; display: flex; flex-direction: column; justify-content: flex-start; }
.line { font-size: 26rpx; line-height: 56rpx; display: block; }
.footer {
  display: flex; justify-content: space-between;
  font-size: 18rpx; opacity: 0.7; margin-top: 12rpx;
}
</style>
