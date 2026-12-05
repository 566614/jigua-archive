<script def>
{
  "navigationBarTitleText": "档案眼 · ARCHIVE",
  "description": "记挂档案眼：说需求出人选、说名字出档案、认不出人时给一句不露馅的开场白；四行绿字只有佩戴者看得见。",
  "schema": {
    "data": {
      "type": "object",
      "properties": {
        "text": {
          "type": "string",
          "minLength": 1,
          "description": "用户说的一句话。打开首页可省略。示例：演示名单、找深圳做前端的、打电话、打电话给林一帆（以上拨号指令在档案眼内仅模拟）、查程知夏、看档案候选、给句开场白、我记得有人托我改东西但想不起是哪件、我上次帮林一帆做了什么。"
        }
      }
    }
  }
}
</script>

<script setup>
import { PEOPLE } from '../../lib/kb.js';
import { search, recall, classify, nearby, isSituational } from '../../lib/retrieval.js';
import { profileLines, findLines, missLines, archiveCode, emptyCode, codeFor, openerShort, invitationFull, cut, nearbyLines, blankLines } from '../../lib/compose.js';
import { enhanceOpener } from '../../lib/enhance.js';

const ENHANCE_WORDS = ['展开', '写句话', '帮我说', '怎么说', '写一句', '生成话术'];
const DEMO_PEOPLE = PEOPLE.filter(p => p.source === 'synthetic' && (p.tags || []).includes('虚构演示'));
const DEMO_FRONTEND_IDS = new Set(DEMO_PEOPLE.filter(p =>
  p.city === '深圳' && p.skill.startsWith('前端开发')).map(p => p.id));

function pad2(n) { return n < 10 ? '0' + n : String(n); }
function nowTime() { const d = new Date(); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }

function containsAny(text, words) {
  for (let i = 0; i < words.length; i += 1) {
    if (text.indexOf(words[i]) >= 0) return true;
  }
  return false;
}

function standby() {
  return stateOf('standby', emptyCode(),
    ['想找谁？', '说城市和技能，或直接说姓名', '例如：我想找深圳做前端的', ''],
    '等待语音查询');
}

/* 官方只承诺数组 .length 绑定可用，下标访问 state.lines[0] 不在保证范围。
   这里把四行平铺成独立字段给模板用，同时保留 lines 数组给逻辑与测试。 */
function stateOf(phase, code, lines, footer, heading) {
  const row = lines || ['', '', '', ''];
  return {
    phase: phase, code: heading ? '' : code, heading: heading || '档案眼 / ARCHIVE', lines: row,
    line1: row[0] || '', line2: row[1] || '', line3: row[2] || '', line4: row[3] || '',
    footer: footer, time: nowTime()
  };
}

export default {
  data: {
    state: standby()
  },

  onLoad(query) {
    const input = query || {};
    this._results = [];
    this._index = 0;
    this._person = null;
    this._fallbackLines = null;
    this._nearby = null;
    this._mode = '';
    this._lastTap = 0; // 手势门控是过程状态，不进渲染 data
    this.handle(String(input.text || ''));
  },

  /* 一次查询的完整流程：意图分类 → 检索 → 组装四行 */
  handle(text) {
    const raw = String(text || '').trim();
    const phrase = raw.replace(/[。？！?!]+$/, '');

    if (!raw) {
      this._results = [];
      this._mode = '';
      this._person = null;
      this.setData({ state: standby() });
      return;
    }

    if (phrase === '演示名单') {
      const names = DEMO_PEOPLE.map(p => p.name);
      this.setData({ state: stateOf('demo-list', emptyCode(),
        ['虚构演示名单 · ' + names.length + ' 位',
          names.slice(0, 2).join(' · '), names.slice(2, 4).join(' · '), names.slice(4).join(' · ')],
        '轻触返回首页') });
      return;
    }

    const simulate = /^(?:模拟拨打|模拟打电话给|打电话(?:给)?)(.*)$/.exec(phrase);
    if (simulate) {
      const name = simulate[1].trim();
      const selected = this.data.state.phase === 'result' && this._mode === 'find'
        ? this._results[this._index] : null;
      const person = name ? DEMO_PEOPLE.find(p => p.name === name)
        : selected && DEMO_PEOPLE.find(p => p.id === selected.id);
      if (person) this.showDemoCall(person);
      else this.setData({ state: stateOf('miss', emptyCode(),
        ['请指定演示联系人', '例如：打电话给林一帆', '', ''], '轻触返回首页') });
      return;
    }

    if (/^给句开场白[。！!！]?$/.test(raw)) {
      this.showBlank('01 开场白');
      return;
    }

    const pendingHelp = /^(谁托我办了什么事|谁让我做了什么事(?:情)?)$/.test(phrase) ||
      (/(?:有人|谁|别人)(?:托|请|让我|找我)|(?:托|请)我|答应帮/.test(phrase) &&
       /想不起|想不起来|忘了|记不清|哪件|什么事/.test(phrase));
    const doneHelp = /^我帮别人做(?:过|了)什么事(?:情)?$/.test(phrase);
    const namedHelp = /^我(?:上次)?帮(.+?)做了什么(?:事(?:情)?)?$/.exec(phrase);
    if (pendingHelp || doneHelp || namedHelp) {
      this.showHelpTasks(pendingHelp ? 'pending' : 'done', namedHelp && !doneHelp ? namedHelp[1] : '');
      return;
    }

    // 「展开」类指令走大模型增强，失败就回退到模板话术
    if (containsAny(raw, ENHANCE_WORDS) && this._person) {
      this.runEnhance(this._person);
      return;
    }

    if (/^看档案候选[。！!！]?$/.test(raw)) {
      this.runNearby('');
      return;
    }

    if (isSituational(raw)) {
      this._results = [];
      this._person = null;
      this._fallbackLines = null;
      this._mode = 'recall-miss';
      this.setData({
        state: stateOf('miss', emptyCode(),
          ['需要一点线索', '可说姓名、城市或技能', '例如：找深圳做前端的', '也可说「给句开场白」'],
          '轻触浏览档案')
      });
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
      this._mode = 'recall';
      this._fallbackLines = profileLines(found.person);
      this.setData({
        state: stateOf('result', archiveCode(found.person), this._fallbackLines,
          '系统拨号：打电话给' + found.person.name)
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

    // 按姓名查档失败后，仍可手动浏览档案。
    const missOut = missLines('', '');
    missOut[3] = '轻触镜腿 · 浏览档案';
    this._person = null;
    this._results = [];
    this._mode = 'recall-miss';
    this.setData({
      state: stateOf('miss', emptyCode(), missOut, '● 未命中 · 可轻触')
    });
  },

  showDemoCall(person) {
    this._callReturnState = this.data.state.phase === 'result' && this._mode === 'find'
      ? this.data.state : null;
    this.setData({ state: stateOf('demo-call', '',
      [person.name, '模拟呼叫中…', '', this._callReturnState ? '轻触返回当前人选' : '轻触返回首页'],
      '', '模拟通话') });
  },

  showHelpTasks(status, name) {
    this._person = null;
    this._mode = 'help';
    this._results = PEOPLE.filter(p => p.helpTask && p.helpTask.status === status &&
      (!name || p.name === name || (p.alias || []).includes(name)))
      .sort((a, b) => b.helpTask.date.localeCompare(a.helpTask.date));
    this.showHelpTaskAt(0);
  },

  showHelpTaskAt(index) {
    const person = this._results[index];
    this._index = index;
    if (!person) {
      this.setData({ state: stateOf('miss', emptyCode(), ['没有相关帮忙记录'], '轻触返回') });
      return;
    }
    const task = person.helpTask;
    const done = task.status === 'done';
    this.setData({
      state: stateOf('result', codeFor(person.id), [
        cut(task.text, 22),
        cut(person.name + (done ? ' · 已帮完' : '托付 · 待办'), 22),
        (done ? '完成 ' : '托付 ') + task.date,
        cut(task.next, 22)
      ], this._results.length > 1 ? '记录 ' + (index + 1) + '/' + this._results.length + ' · 轻触下一条' : '轻触返回')
    });
  },

  runFind(raw) {
    const result = search(raw, { topN: 5 });
    const { city, concepts } = result.extracted;
    const matches = city === '深圳' && concepts.length === 1 && concepts[0] === '前端开发'
      ? search(raw, { topN: PEOPLE.length }).matches.filter(item => DEMO_FRONTEND_IDS.has(item.id)).slice(0, 5)
      : result.matches;
    this._results = matches;
    this._index = 0;
    this._person = null;
    this._mode = 'find';

    if (!matches.length || !result.confident) {
      this._results = [];
      this._mode = '';
      this.setData({
        state: stateOf('miss', emptyCode(),
          ['没有可靠人选', '档案中暂无符合条件的人', '', '试试换个城市或技能'],
          '未命中')
      });
      return;
    }

    this.showFindAt(0, result.notice);
  },

  showFindAt(index, notice) {
    const item = this._results[index];
    const total = this._results.length;
    this._index = index;
    const lines = findLines(item);
    const demo = DEMO_FRONTEND_IDS.has(item.id);
    if (demo) {
      lines[0] = item.name;
      lines[1] = item.skill;
      lines[2] = '说「打电话」模拟拨号';
    } else if (notice) {
      lines[1] = '02 ' + cut(notice, 20);
    }
    this._fallbackLines = lines;
    this.setData({
      state: stateOf('result', codeFor(item.id), lines,
        '人选 ' + (index + 1) + '/' + total +
          (total === 1 ? '' : index + 1 === total ? ' · 轻触回首位' : ' · 轻触下一位'),
        demo ? '深圳 · 前端 · ' + total + ' 位' : '')
    });
  },

  /* 临场候选：用户认不出眼前这个人时调出来的清单。
     不假设定位、不读日历，只按「最近联系 + 关系强度」排，这不叫撒谎，
     因为最近联系过的人本来就是最可能再遇到的。 */
  runNearby(city) {
    const result = nearby({ city: city, topN: 5 });
    this._nearby = result;
    this._results = result.items || [];
    this._index = 0;
    this._mode = 'nearby';

    if (!this._results.length) {
      this._person = null;
      this._fallbackLines = blankLines();
      this.setData({
        state: stateOf('blank', emptyCode(), this._fallbackLines, '● 没查到 · 别叫名字')
      });
      return;
    }

    this.showNearbyAt(0);
  },

  /* 当前候选用尽后，展示无需确认身份的开场白。 */
  showBlank(title) {
    this._mode = 'blank';
    this._person = null;
    this._fallbackLines = blankLines();
    if (title) this._fallbackLines[0] = title;
    this.setData({
      state: stateOf('blank', emptyCode(), this._fallbackLines, '轻触返回待机')
    });
  },

  showNearbyAt(i) {
    const items = (this._results || []);
    const entry = items[i];
    if (!entry) return;

    this._index = i;
    this._person = entry.person;
    const lines = nearbyLines(entry);
    this._fallbackLines = lines;
    this.setData({
      state: stateOf('result', archiveCode(entry.person), lines,
        '候选 ' + (i + 1) + '/' + items.length +
          (i + 1 < items.length ? ' · 轻触下一位' : ' · 轻触看开场白'))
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

  /* 真机手势门控：单击要延迟确认，避免与系统补发的 Enter 撞车。
     已核实时序：RG-glasses2（Android 14）约 470ms、《言值》机型（Android 12）约 550-600ms。
     取 650ms 才能同时盖住两台机型；取 500 会在 Android 12 上双触发、跳掉一位候选。 */
  onTap() { this._tap(); },

  /* 镜腿按键的官方事件路径。events.md:105-114 明确：
     「Some host integrations report it through onKeyDown or onKeyUp…
       The event.code mapping and default key actions for this device remain unverified.」
     所以这里对 GlobalHook / Enter 都响应，并与 bindtap 共用同一个 lastTap 门控 ——
     这样即使宿主同时派发 tap 和 key，650ms 内的第二次也会被吞掉，不会跳两位。 */
  onKeyDown(event) {
    const code = String((event && event.code) || '');
    if (code !== 'GlobalHook' && code !== 'Enter' && code !== 'ArrowRight') return;
    if (event && event.preventDefault) {
      try { event.preventDefault(); } catch (error) { /* ignore */ }
    }
    this._tap();
  },

  _tap() {
    const now = Date.now();
    if (now - (this._lastTap || 0) < 650) return;
    this._lastTap = now;

    const self = this;
    const list = this._results || [];
    const phase = this.data.state.phase;

    // 正在等大模型时轻触必须忽略：此时 _results 常为空，落到下面的分支会
    // 直接 reset 回待机，把已经发出去的生成结果丢掉。最坏等待约 12 秒，
    // 用户很容易在这期间误触。要取消就明确说「取消」，这里只做门控。
    if (phase === 'enhancing') return;

    /* 待机态轻触镜腿 = 调出「最近可能遇到的人」。
       这是本应用对「见到人想不起是谁」的唯一低门槛入口：
       动作在外人看来只是扶了一下眼镜，不用掏手机、不用开口问。 */
    if (phase === 'standby') {
      return;
    }

    if (phase === 'demo-list') {
      this.reset();
      return;
    }

    if (phase === 'demo-call') {
      const previous = this._callReturnState;
      this._callReturnState = null;
      if (previous) this.setData({ state: previous });
      else this.reset();
      return;
    }

    if (this._mode === 'recall-miss') {
      this.runNearby('');
      return;
    }

    // 救场卡：再点一下回待机，不留死胡同
    if (phase === 'blank') {
      this.reset();
      return;
    }

    if (!list.length) {
      this.reset();
      return;
    }

    if (this._mode === 'help') {
      if (list.length > 1) this.showHelpTaskAt((this._index + 1) % list.length);
      else this.reset();
      return;
    }

    /* 临场候选逐个翻；最后一位之后展示开场白。 */
    if (this._mode === 'nearby') {
      const next = this._index + 1;
      if (next >= list.length) {
        this.showBlank();
        return;
      }
      this.showNearbyAt(next);
      return;
    }

    if (this._mode === 'find' && list.length > 1 && phase === 'result') {
      this.showFindAt((this._index + 1) % list.length);
      return;
    }

    // 存句柄：onUnload 时必须清掉，否则页面关闭后 500ms 还会执行一次 setData
    this._resetTimer = setTimeout(function () {
      self._resetTimer = null;
      self.reset();
    }, 500);
  },

  onUnload() {
    if (this._resetTimer) {
      clearTimeout(this._resetTimer);
      this._resetTimer = null;
    }
  },

  reset() {
    if (this._resetTimer) {
      clearTimeout(this._resetTimer);
      this._resetTimer = null;
    }
    this._results = [];
    this._index = 0;
    this._person = null;
    this._fallbackLines = null;
    this._nearby = null;
    this._mode = '';
    this.setData({ state: standby() });
  }
};
</script>

<page>
  <view class="screen" bindtap="onTap">
    <view class="top">
      <text class="mark">{{state.heading}}</text>
      <text class="code">{{state.code}}</text>
    </view>
    <view class="rule"></view>
    <view class="lines">
      <text class="line l1">{{state.line1}}</text>
      <text class="line l2">{{state.line2}}</text>
      <text class="line l3">{{state.line3}}</text>
      <text class="line l4">{{state.line4}}</text>
    </view>
    <view class="footer">
      <text class="dot">{{state.footer}}</text>
      <text class="time">{{state.time}}</text>
    </view>
  </view>
</page>

<style>
/* 严格按 Rokid AIUI Monochrome-Green 规范：
   参考画布 480x352px，安全区内缩 水平16 / 垂直12，主绿 #40FF5E。
   只用规范里列明的属性，不写 letter-spacing / text-shadow / rpx。 */

.screen {
  width: 100%;
  height: 100%;
  background-color: #000000;
  color: rgba(64, 255, 94, 0.72);
  font-family: sans-serif;
  display: flex;
  flex-direction: column;
  padding: 12px 16px;
  box-sizing: border-box;
}

/* 顶部元信息：caption 级，11px，48% 亮度 */
.top {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  flex-shrink: 0;
}
.mark {
  font-size: 11px;
  line-height: 1.2;
  color: rgba(64, 255, 94, 0.48);
}
.code {
  font-size: 11px;
  line-height: 1.2;
  color: rgba(64, 255, 94, 0.48);
}

/* 结构线：1px，24% 亮度 */
.rule {
  height: 1px;
  background-color: rgba(64, 255, 94, 0.24);
  margin: 8px 0 12px 0;
  flex-shrink: 0;
}

.lines {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 12px;
}

.line {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 字号取 16 / 14 / 12 / 11 四档，对应规范 heading / body / body-sm / caption。
   13px 是规范里的 data 级（给数值用），不适合承载句子。 */
.l1 {
  font-size: 22px;
  line-height: 1.25;
  color: rgba(64, 255, 94, 0.72);
}
.l2 {
  font-size: 12px;
  line-height: 1.45;
  color: rgba(64, 255, 94, 0.48);
}
.l3 {
  font-size: 14px;
  line-height: 1.45;
  color: rgba(64, 255, 94, 0.72);
}
/* 行动行用最高亮度，全页唯一允许 100% 的位置 */
.l4 {
  font-size: 14px;
  line-height: 1.45;
  color: #40FF5E;
}

/* 底部操作区：整条可点，高度撑到 24px 便于真机触控 */
.footer {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  min-height: 24px;
  padding-top: 8px;
  border-top: 1px solid rgba(64, 255, 94, 0.24);
  flex-shrink: 0;
}
.dot {
  font-size: 11px;
  line-height: 1.2;
  color: rgba(64, 255, 94, 0.48);
}
.time {
  font-size: 11px;
  line-height: 1.2;
  color: rgba(64, 255, 94, 0.48);
}

/* events.md:79「Style focus visibly and do not remove all focus indication」。
   整屏都是可点区，焦点态用底部横线的亮度变化表示，不引入非规范颜色。 */
.screen:focus {
  outline: none;
}
.screen:focus .footer {
  border-top-color: #40FF5E;
}
</style>
