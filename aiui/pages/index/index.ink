<script type="application/json" def>
{
  "navigationBarTitleText": "档案眼 · ARCHIVE",
  "description": "记挂档案眼：说需求出人选、说名字出档案，四行绿字只有佩戴者看得见。",
  "schema": {
    "data": {
      "type": "object",
      "properties": {
        "text": {
          "type": "string",
          "minLength": 1,
          "description": "用户说的一句完整指令。找人示例：去深圳找个会前端开发的朋友。认人示例：查小静。展开示例：帮我给小静写句话。"
        }
      },
      "required": ["text"]
    }
  }
}
</script>

<script setup>
import { search, recall, classify } from '../../lib/retrieval.js';
import { profileLines, findLines, missLines, archiveCode, openerShort, invitationFull, cut } from '../../lib/compose.js';
import { enhanceOpener } from '../../lib/enhance.js';

const ENHANCE_WORDS = ['展开', '写句话', '帮我说', '怎么说', '写一句', '生成话术'];
const STANDBY_HINT = '说需求找人 · 说名字调档';

function pad2(n) { return n < 10 ? '0' + n : String(n); }
function nowTime() { const d = new Date(); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }

function containsAny(text, words) {
  for (let i = 0; i < words.length; i += 1) {
    if (text.indexOf(words[i]) >= 0) return true;
  }
  return false;
}

function standby() {
  return {
    phase: 'standby',
    code: 'RF-000 / 2026',
    lines: ['ARCHIVE // STANDBY', STANDBY_HINT, '', ''],
    footer: '● 待机中',
    time: nowTime()
  };
}

function stateOf(phase, code, lines, footer) {
  return { phase: phase, code: code, lines: lines, footer: footer, time: nowTime() };
}

export default {
  data: {
    state: standby(),
    lastTap: 0
  },

  onLoad(query) {
    const input = query || {};
    this._results = [];
    this._index = 0;
    this._person = null;
    this._fallbackLines = null;
    this.handle(String(input.text || ''));
  },

  /* 一次查询的完整流程：意图分类 → 检索 → 组装四行 */
  handle(text) {
    const raw = String(text || '').trim();

    if (!raw) {
      this._results = [];
      this.setData({ state: standby() });
      return;
    }

    // 「展开」类指令走大模型增强，失败就回退到模板话术
    if (containsAny(raw, ENHANCE_WORDS) && this._person) {
      this.runEnhance(this._person);
      return;
    }

    const kind = classify(raw);

    if (kind === 'find') {
      this.runFind(raw);
      return;
    }

    const found = recall(raw);
    if (found.found) {
      this._person = found.person;
      this._results = [];
      this._fallbackLines = profileLines(found.person);
      this.setData({
        state: stateOf('result', archiveCode(found.person), this._fallbackLines, '● ACCESS GRANTED')
      });
      return;
    }

    // 认不出人就当找人在处理，别让用户卡在「没找到」这一步
    const maybeFind = search(raw, { topN: 5 });
    const hasSignal = maybeFind.extracted.city || maybeFind.extracted.concepts.length;
    if (hasSignal && maybeFind.matches.length) {
      this.runFind(raw);
      return;
    }

    this._person = null;
    this._results = [];
    this.setData({
      state: stateOf('miss', 'RF-000 / 2026', missLines('', ''), '● 未命中')
    });
  },

  runFind(raw) {
    const result = search(raw, { topN: 5 });
    const matches = result.matches || [];
    this._results = matches;
    this._index = 0;
    this._person = null;

    if (!matches.length || !result.confident) {
      const nearest = matches.length ? (matches[0].name + ' ' + matches[0].score + '分') : '';
      this._results = [];
      this.setData({
        state: stateOf('miss', 'RF-000 / 2026', missLines(result.notice, nearest), '● 未命中')
      });
      return;
    }

    const top = matches[0];
    const lines = findLines(top, matches.slice(1));
    if (result.notice) {
      lines[1] = '02 ' + cut(result.notice, 20);
    }
    this._fallbackLines = lines;
    this.setData({
      state: stateOf('result', 'RF-' + String(top.id).replace(/[^0-9]/g, '') + ' / 2026', lines, '● ACCESS GRANTED')
    });
  },

  /* 大模型增强：先显示生成中，6 秒内回不来就静默用模板 */
  runEnhance(person) {
    const self = this;
    const pendingLines = this._fallbackLines ? this._fallbackLines.slice(0) : profileLines(person);
    pendingLines[3] = '04 生成中…';
    this.setData({
      state: stateOf('enhancing', archiveCode(person), pendingLines, '● 正在生成')
    });

    enhanceOpener(person).then(function (text) {
      if (self.data.state.phase !== 'enhancing') return; // 页面已经切走，丢弃结果
      const lines = (self._fallbackLines || profileLines(person)).slice(0);
      if (text) {
        lines[3] = '04 ' + cut(text, 20);
        lines[2] = '03 ' + cut(invitationFull(person), 20);
        self.setData({
          state: stateOf('result', archiveCode(person), lines, '● AI 已扩写')
        });
      } else {
        lines[3] = '04 ' + cut(invitationFull(person), 20);
        self.setData({
          state: stateOf('result', archiveCode(person), lines, '● 离线话术')
        });
      }
    }).catch(function () {
      if (self.data.state.phase !== 'enhancing') return;
      const lines = (self._fallbackLines || profileLines(person)).slice(0);
      self.setData({
        state: stateOf('result', archiveCode(person), lines, '● 离线话术')
      });
    });
  },

  /* 真机手势门控：单击延迟 500ms 确认，避免与滑动补发的按键冲突 */
  onTap() {
    const now = Date.now();
    if (now - this.data.lastTap < 500) return;
    this.data.lastTap = now;

    const self = this;
    const list = this._results || [];

    if (list.length > 1 && this.data.state.phase === 'result') {
      const next = (this._index + 1) % list.length;
      this._index = next;
      const item = list[next];
      const lines = findLines(item, list.slice(next + 1).concat(list.slice(0, next)));
      this._fallbackLines = lines;
      this.setData({
        state: stateOf('result', 'RF-' + String(item.id).replace(/[^0-9]/g, '') + ' / 2026', lines, '● 第 ' + (next + 1) + '/' + list.length + ' 位')
      });
      return;
    }

    setTimeout(function () {
      self._results = [];
      self._person = null;
      self._fallbackLines = null;
      self.setData({ state: standby() });
    }, 500);
  }
};
</script>

<page>
  <view class="screen">
    <view class="top">
      <text class="mark">档案眼 / ARCHIVE</text>
      <text class="code">{{state.code}}</text>
    </view>
    <view class="scanline" ink:if="{{state.phase !== 'standby'}}"></view>
    <view class="lines">
      <text class="line l1">{{state.lines[0]}}</text>
      <text class="line l2">{{state.lines[1]}}</text>
      <text class="line l3">{{state.lines[2]}}</text>
      <text class="line l4">{{state.lines[3]}}</text>
    </view>
    <view class="footer" bindtap="onTap">
      <text class="dot">{{state.footer}}</text>
      <text class="time">{{state.time}}</text>
    </view>
  </view>
</page>

<style>
.screen {
  width: 100%;
  height: 100%;
  background: #000000;
  color: #7CFFB2;
  font-family: monospace;
  display: flex;
  flex-direction: column;
  padding: 20rpx 24rpx;
  box-sizing: border-box;
}
.top {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
}
.mark {
  font-size: 19rpx;
  letter-spacing: 2rpx;
  opacity: 0.7;
}
.code {
  font-size: 17rpx;
  opacity: 0.55;
}
.scanline {
  height: 1rpx;
  margin: 14rpx 0 10rpx 0;
  background: linear-gradient(90deg, rgba(124,255,178,0) 0%, #7CFFB2 50%, rgba(124,255,178,0) 100%);
  opacity: 0.45;
}
.lines {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
}
.line {
  display: block;
  font-size: 25rpx;
  line-height: 54rpx;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.l1 { opacity: 1; }
.l2 { opacity: 0.88; }
.l3 { opacity: 0.92; }
.l4 { opacity: 1; color: #A8FFD0; }
.footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 17rpx;
  opacity: 0.72;
  padding-top: 8rpx;
}
.time { opacity: 0.8; }
</style>
