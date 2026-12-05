"""
api.py — 档案眼后端服务（Python 标准库，零第三方依赖）。

定位：不是眼镜的运行时依赖（眼镜端全离线），而是配套的档案服务与演示台：
  * 给现场路演一个能用浏览器打开的检索控制台，网络/眼镜出问题时的 Plan B
  * 给评测脚本一个可对照的实现，保证 JS 端与 Python 端排序一致
  * 后续接真实档案同步时，这里就是数据入口

启动：python server/api.py           默认 http://127.0.0.1:8787
      python server/api.py 9000      换端口

接口：
  GET  /                浏览器控制台
  GET  /health          存活与版本
  GET  /stats           知识库统计
  POST /api/search      {"query": "...", "topN": 5}
  POST /api/recall      {"query": "小静"}
  POST /api/nearby      {"city": "深圳", "topN": 5}   临场候选：最近可能遇到、但一下叫不出名字的人
"""

from __future__ import annotations

import json
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))

import search_engine as engine  # noqa: E402

DEFAULT_PORT = 8787


CONSOLE_HTML = """<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>档案眼 · 检索控制台</title>
<style>
  :root { color-scheme: dark; }
  body { margin:0; background:#000; color:#7CFFB2; font-family:ui-monospace,Menlo,Consolas,monospace; }
  .wrap { max-width:760px; margin:0 auto; padding:24px 18px 60px; }
  .bar { display:flex; justify-content:space-between; font-size:12px; opacity:.65; letter-spacing:1px; }
  .hr { height:1px; margin:14px 0 18px; background:linear-gradient(90deg,transparent,#7CFFB2,transparent); opacity:.5; }
  form { display:flex; gap:8px; }
  input { flex:1; background:#06120b; border:1px solid #1d5c3a; color:#7CFFB2; padding:10px 12px; font:inherit; font-size:14px; border-radius:4px; outline:none; }
  input:focus { border-color:#7CFFB2; }
  button { background:#0d2a1a; border:1px solid #1d5c3a; color:#7CFFB2; padding:10px 16px; font:inherit; font-size:14px; cursor:pointer; border-radius:4px; }
  button:hover { background:#12402a; }
  .chips { margin:14px 0 22px; display:flex; flex-wrap:wrap; gap:8px; }
  .chip { font-size:12px; border:1px solid #1d5c3a; padding:5px 9px; border-radius:99px; cursor:pointer; opacity:.85; }
  .chip:hover { border-color:#7CFFB2; opacity:1; }
  .card { border-left:2px solid #1d5c3a; padding:10px 14px; margin-bottom:10px; }
  .card.top { border-left-color:#7CFFB2; background:#04120a; }
  .n { font-size:15px; }
  .s { float:right; font-size:13px; opacity:.85; }
  .m { font-size:12px; opacity:.7; margin-top:5px; line-height:1.7; }
  .notice { font-size:12px; color:#FFD479; margin:10px 0 16px; line-height:1.7; }
  .lead { font-size:13px; opacity:.7; line-height:1.9; margin:0 0 18px; }
  .lead b { color:#A8FFD0; font-weight:normal; }
  .meta { font-size:11px; opacity:.45; margin-top:26px; line-height:1.8; }
  code { color:#A8FFD0; }
</style>
</head>
<body>
<div class="wrap">
  <div class="bar"><span>档案眼 / ARCHIVE CONSOLE</span><span id="ver">RF-000 / 2026</span></div>
  <div class="hr"></div>
  <p class="lead">说一句话，从 34 份档案里按<b>城市 / 能力 / 关系温度</b>排出人选，并给一句能直接发出去的开口话术。跑的是眼镜端同一套检索引擎，这里只是浏览器镜像。</p>
  <form id="f">
    <input id="q" placeholder="去深圳找个会前端开发的朋友" autocomplete="off" autofocus>
    <button>检索</button>
  </form>
  <div class="chips" id="chips"></div>
  <div id="out"></div>
  <div class="meta" id="meta"></div>
</div>
<script>
const DEMOS = [
  '去深圳找个会前端开发的朋友',
  '北京有没有做内容的',
  '成都有没有搞设计的',
  '谁懂芯片',
  '帮我找个会开飞机的',
  '查小静',
  '老陈',
  '这人是谁',
  '想不起来了'
];
const chips = document.getElementById('chips');
DEMOS.forEach(function (t) {
  const el = document.createElement('span');
  el.className = 'chip';
  el.textContent = t;
  el.onclick = function () { document.getElementById('q').value = t; run(); };
  chips.appendChild(el);
});

function esc(s) { return String(s == null ? '' : s).replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c])); }

/* 控制台路由用。权威判断在 server/search_engine.py 的 is_situational()，
   与端侧 retrieval.js 的 isSituational() 同一套词表 —— 这里只为决定调哪个接口。 */
const SIT_WORDS = ['这人','这位','这个人','那位','对面','旁边','刚才那','我认识吗','这人是谁'];
const BLANK_WORDS2 = ['不记得','想不起来','脸熟','眼熟','好像见过','忘了叫啥','叫不上名字','记不清','认不出','记不住'];
function isSit(t) {
  if (BLANK_WORDS2.some(w => t.indexOf(w) >= 0)) return true;
  if (!SIT_WORDS.some(w => t.indexOf(w) >= 0)) return false;
  return !/上海|北京|广州|成都|杭州|武汉|深圳|长沙|前端|运营|设计|写作|芯片/.test(t);
}

async function run() {
  const q = document.getElementById('q').value.trim();
  if (!q) return;
  const out = document.getElementById('out');
  out.innerHTML = '<div class="notice">检索中…</div>';
  const t0 = performance.now();
  const mode = /^(查|看看|调档)/.test(q) ? 'recall' : (isSit(q) ? 'nearby' : 'search');
  const res = await fetch('/api/' + mode, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: q, topN: 5 })
  });
  const data = await res.json();
  const ms = (performance.now() - t0).toFixed(1);

  if (mode === 'nearby') {
    if (!data.items || !data.items.length) {
      out.innerHTML = '<div class="notice">没有候选</div>';
      return;
    }
    out.innerHTML = '<div class="notice">' + esc(ms) + ' ms · 按「最近联系 × 能偶遇 × 认不出」排序 · 共 ' +
      data.pool + ' 人可排</div>' + data.items.map(function (it, i) {
        return '<div class="card' + (i === 0 ? ' top' : '') + '">' +
          '<div class="n">' + esc(it.person.name) + '<span class="s">' + it.score + ' 分</span></div>' +
          '<div class="m">' + esc(it.person.relationship) + '<br>' +
          (it.days >= 0 ? '上次联系 ' + it.days + ' 天前' : '联系时间未记录') + '<br>' +
          '<b>别叫名字，问：</b>' + esc(it.safety) + '</div></div>';
      }).join('');
    return;
  }

  if (mode === 'recall') {
    if (!data.found) {
      out.innerHTML = '<div class="notice">未找到「' + esc(data.query) + '」的档案</div>';
      return;
    }
    const p = data.person;
    out.innerHTML = '<div class="card top">' +
      '<div class="n">' + esc(p.name) + '<span class="s">' + esc(p.matchScore) + '</span></div>' +
      '<div class="m">' + esc(p.identity) + '<br>' + esc(p.relationship) + '<br>在意：' + esc(p.cares) + '<br>开口：' + esc(p.opening) + '</div></div>';
    return;
  }

  let html = '';
  if (data.notice) html += '<div class="notice">' + esc(data.notice) + '</div>';
  data.matches.forEach(function (m, i) {
    html += '<div class="card' + (i === 0 && data.confident ? ' top' : '') + '">' +
      '<div class="n">' + esc(m.name) + ' · ' + esc(m.city || '城市未记录') + ' · ' + esc(m.skill) +
      '<span class="s">' + m.score + ' 分</span></div>' +
      '<div class="m">' + m.reasons.map(esc).join(' ／ ') +
      '<br>权重：BM25 ' + m.detail.bm25 + ' · 城市 ' + m.detail.city + ' · 能力 ' + m.detail.concept +
      ' · 温度 ' + m.detail.warmth + ' · 圈层 ' + m.detail.circle + '</div></div>';
  });
  if (!data.matches.length) html += '<div class="notice">没有匹配的档案</div>';
  out.innerHTML = html + '<div class="meta">后端耗时 ' + ms + ' ms（含 HTTP 往返）</div>';
}

document.getElementById('f').onsubmit = function (e) { e.preventDefault(); run(); };

fetch('/stats').then(r => r.json()).then(function (s) {
  document.getElementById('ver').textContent = 'RF-' + s.people + ' / ' + s.chunks + ' chunks';
  document.getElementById('meta').innerHTML =
    '知识库 v' + s.version + ' · ' + s.people + ' 人 / ' + s.chunks + ' 分片 · 词典条目 ' + s.entries +
    ' · 平均分片长度 ' + s.avgChunkLen + ' 字<br>接口：<code>POST /api/search</code> · <code>POST /api/recall</code> · <code>POST /api/nearby</code> · <code>GET /stats</code>';
});
</script>
</body>
</html>
"""


class Handler(BaseHTTPRequestHandler):
    server_version = "JiguaArchive/1.0"

    def _send(self, status: int, body: bytes, ctype: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, payload, status: int = 200) -> None:
        self._send(status, json.dumps(payload, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8")

    def log_message(self, fmt, *args):  # 静默，避免污染演示输出
        pass

    def do_OPTIONS(self) -> None:
        self._send(204, b"", "text/plain")

    def do_GET(self) -> None:
        path = urlparse(self.path).path
        if path in ("/", "/index.html"):
            self._send(200, CONSOLE_HTML.encode("utf-8"), "text/html; charset=utf-8")
        elif path == "/health":
            self._json({"ok": True, "service": "jigua-archive", "version": engine.STATS["version"]})
        elif path == "/stats":
            self._json(engine.STATS)
        else:
            self._json({"error": "not found", "path": path}, 404)

    def do_POST(self) -> None:
        path = urlparse(self.path).path
        try:
            length = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(length) if length else b"{}"
            payload = json.loads(raw.decode("utf-8") or "{}")
        except (ValueError, UnicodeDecodeError) as exc:
            self._json({"error": "bad request body: %s" % exc}, 400)
            return

        query = str(payload.get("query") or "")
        top_n = int(payload.get("topN") or 5)

        if path == "/api/search":
            self._json(engine.search(query, top_n=top_n))
        elif path == "/api/recall":
            self._json(engine.recall(query))
        elif path == "/api/nearby":
            self._json(engine.nearby(city=str(payload.get("city") or ""), top_n=top_n))
        else:
            self._json({"error": "not found", "path": path}, 404)


def main() -> int:
    # 云平台通过 PORT 注入端口、并要求绑 0.0.0.0；本地没这个变量时只绑回环地址更安全
    host = os.environ.get("HOST") or ("0.0.0.0" if os.environ.get("PORT") else "127.0.0.1")
    port = DEFAULT_PORT
    if os.environ.get("PORT"):
        try:
            port = int(os.environ["PORT"])
        except ValueError:
            pass
    elif len(sys.argv) > 1:
        try:
            port = int(sys.argv[1])
        except ValueError:
            print("端口必须是数字，使用默认 %d" % DEFAULT_PORT)

    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except AttributeError:
        pass

    engine_stats = engine.STATS
    print("档案眼后端已启动")
    print("  监听    http://%s:%d/" % (host, port))
    print("  控制台  http://%s:%d/" % (host, port))
    print("  知识库  %d 人 / %d 分片 / 词典 %d 条" % (
        engine_stats["people"], engine_stats["chunks"], engine_stats["entries"]))

    httpd = ThreadingHTTPServer((host, port), Handler)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
