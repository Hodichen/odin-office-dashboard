// ODIN 數位辦公室：即時狀態 + 從網頁下命令給 Grok Bot
//
// 路由
//   GET  /api/state            目前所有 Bot 的狀態（公開，辦公室網頁用）
//   GET  /api/ws               WebSocket，狀態一變就推播
//   POST /api/command          網頁下命令（需要 ADMIN_PASSWORD）→ 轉送到該 Bot 的 Grok webhook
//   POST /api/reply            Bot 回覆（需要 MCP_KEY）
//   POST /api/status           腳本回報狀態（需要 MCP_KEY）
//   POST /mcp 或 /mcp/<MCP_KEY>  Grok 自訂連接器（MCP，Streamable HTTP）
//
// 需要設定的 Secrets
//   ADMIN_PASSWORD  網頁下命令用的密碼
//   MCP_KEY         Bot（連接器）回報用的金鑰
//   BOT_WEBHOOKS    JSON：{"FPAI-CIO": {"url": "https://...", "key": "..."}, ...}
import { DurableObject } from 'cloudflare:workers';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-Api-Key,Mcp-Session-Id,Mcp-Protocol-Version',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id'
};
const json = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj), {status, headers: {'Content-Type': 'application/json; charset=utf-8', ...CORS, ...extra}});
const slug = n => String(n || '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '');
const tpe = d => new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 19) + '+08:00';
function bearer(req) {
  const h = req.headers.get('Authorization') || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : (req.headers.get('X-Api-Key') || '').trim();
}
function same(a, b) {   // 固定時間比較
  if (!a || !b || a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0;
}
function normStatus(v) {
  const t = String(v || '').toLowerCase();
  if (/busy|work|工作|忙|處理|進行|執行/.test(t)) return 'busy';
  if (/off|離線|下線/.test(t)) return 'offline';
  if (/idle|閒|完成|done|free|待命/.test(t)) return 'idle';
  return null;
}
function untilToIso(v, now = new Date()) {
  if (!v) return '';
  const s = String(v).trim();
  const m = s.match(/^(\d{1,2}):(\d{2})$/);
  if (m) {   // 台北時間 HH:MM；如果已經過了就當作明天
    const t = new Date(now.getTime() + 8 * 3600e3);
    t.setUTCHours(+m[1], +m[2], 0, 0);
    let d = new Date(t.getTime() - 8 * 3600e3);
    if (d < now - 5 * 60e3) d = new Date(d.getTime() + 86400e3);
    return tpe(d);
  }
  const mm = s.match(/^(\d+)\s*(分鐘|分|min|m)$/i);
  if (mm) return tpe(new Date(now.getTime() + +mm[1] * 60e3));
  return isNaN(Date.parse(s)) ? '' : s;
}

/* ============================== Durable Object：辦公室狀態 ============================== */
export class Office extends DurableObject {
  async load() {
    if (!this.state) this.state = (await this.ctx.storage.get('state')) || {bots: {}, log: []};
    return this.state;
  }
  async save() { await this.ctx.storage.put('state', this.state); }
  broadcast(msg) {
    const s = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) { try { ws.send(s); } catch (e) {} }
  }
  snapshot() { return {type: 'state', bots: this.state.bots, log: this.state.log.slice(-20), at: tpe(new Date())}; }

  async setStatus({name, status, activity, until}) {
    await this.load();
    const k = slug(name); if (!k) throw new Error('name 必填');
    const st = normStatus(status); if (!st) throw new Error('status 只能是 busy、idle、offline');
    const b = this.state.bots[k] || {name};
    b.name = name; b.status = st; b.activity = st === 'busy' ? String(activity || '工作中').slice(0, 60) : '';
    b.until = st === 'busy' ? untilToIso(until) : ''; b.at = tpe(new Date());
    this.state.bots[k] = b;
    await this.save(); this.broadcast(this.snapshot());
    return b;
  }
  async addCommand(cmd) {
    await this.load();
    this.state.log.push(cmd); this.state.log = this.state.log.slice(-100);
    const k = slug(cmd.bot), b = this.state.bots[k] || {name: cmd.bot};
    b.lastCommand = {job_id: cmd.job_id, message: cmd.message, at: cmd.at, ok: cmd.ok};
    if (cmd.ok) { b.status = 'busy'; b.activity = ('收到命令：' + cmd.message).slice(0, 40); b.until = tpe(new Date(Date.now() + 30 * 60e3)); b.at = cmd.at; }
    this.state.bots[k] = b;
    await this.save(); this.broadcast(this.snapshot());
  }
  async addReply({job_id, reply, error, name}) {
    await this.load();
    const cmd = this.state.log.find(c => c.job_id === job_id);
    const k = slug(name || (cmd && cmd.bot)); if (!k) throw new Error('找不到這個 job_id');
    const b = this.state.bots[k] || {name: name || cmd.bot};
    b.lastReply = {job_id, text: String(reply || error || '').slice(0, 4000), error: !!error, at: tpe(new Date())};
    if (cmd) cmd.replied = true;
    this.state.bots[k] = b;
    await this.save(); this.broadcast(this.snapshot());
    return b;
  }
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/ws') {
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      await this.load(); pair[1].send(JSON.stringify(this.snapshot()));
      return new Response(null, {status: 101, webSocket: pair[0]});
    }
    await this.load();
    return json(this.snapshot());
  }
  webSocketMessage(ws, msg) { if (msg === 'ping') ws.send('pong'); }
  webSocketClose(ws) { try { ws.close(); } catch (e) {} }
}

/* ============================== MCP（Grok 自訂連接器）============================== */
const TOOLS = [
  {name: 'report_status', description: '回報你在 ODIN 數位辦公室的狀態。開始任何任務時呼叫 status=busy；完成、交件或在等使用者回覆時呼叫 status=idle。派工給其他 Bot 時，也幫被派到的 Bot 各呼叫一次 busy。',
   inputSchema: {type: 'object', properties: {
     name: {type: 'string', description: 'Bot 名稱，例如 FPAI-FA、ODIN TRAVEL'},
     status: {type: 'string', enum: ['busy', 'idle', 'offline']},
     activity: {type: 'string', description: '15 字內的任務簡述（busy 時顯示在頭上）'},
     until: {type: 'string', description: '預計完成時間，台北時間 HH:MM，或「30分鐘」'}},
     required: ['name', 'status']}},
  {name: 'reply_to_office', description: '回覆從辦公室網頁送來的命令（命令內容裡會有 job_id）。把結果摘要回傳給使用者。',
   inputSchema: {type: 'object', properties: {
     job_id: {type: 'string'}, name: {type: 'string', description: '你的 Bot 名稱'},
     reply: {type: 'string', description: '要給使用者看的回覆（可以是重點摘要）'}},
     required: ['job_id', 'reply']}},
  {name: 'get_office_status', description: '查看辦公室裡每位 Bot 目前在忙什麼（派工前可以先看誰有空）。', inputSchema: {type: 'object', properties: {}}}
];
async function mcp(req, env, office) {
  if (req.method === 'GET') return new Response('Method Not Allowed', {status: 405, headers: CORS});
  let body; try { body = await req.json(); } catch (e) { return json({jsonrpc: '2.0', id: null, error: {code: -32700, message: 'Parse error'}}, 400); }
  const handle = async m => {
    if (m.id === undefined || m.id === null) return null;   // 通知不用回應
    const ok = result => ({jsonrpc: '2.0', id: m.id, result});
    const err = (code, message) => ({jsonrpc: '2.0', id: m.id, error: {code, message}});
    switch (m.method) {
      case 'initialize':
        return ok({protocolVersion: (m.params && m.params.protocolVersion) || '2025-06-18', capabilities: {tools: {listChanged: false}},
          serverInfo: {name: 'odin-office', version: '1.0.0'},
          instructions: '這是 ODIN 數位辦公室。開始任務時用 report_status 回報 busy，完成時回報 idle；收到辦公室網頁的命令（有 job_id）時，做完用 reply_to_office 回覆。'});
      case 'ping': return ok({});
      case 'tools/list': return ok({tools: TOOLS});
      case 'tools/call': {
        const {name, arguments: a = {}} = m.params || {};
        try {
          let text;
          if (name === 'report_status') { const b = await office.setStatus(a); text = `已回報：${b.name} → ${b.status}${b.activity ? '（' + b.activity + '）' : ''}`; }
          else if (name === 'reply_to_office') { const b = await office.addReply(a); text = `已回覆給辦公室（${b.name}）`; }
          else if (name === 'get_office_status') {
            const s = await office.load(), now = Date.now();
            const lines = Object.values(s.bots).map(b => { const exp = b.until && Date.parse(b.until) < now; const st = b.status === 'busy' && !exp ? '工作中：' + b.activity : b.status === 'offline' ? '離線' : '閒置'; return `${b.name}｜${st}`; });
            text = lines.length ? lines.join('\n') : '目前沒有任何回報紀錄';
          } else return err(-32602, '沒有這個工具：' + name);
          return ok({content: [{type: 'text', text}]});
        } catch (e) { return ok({content: [{type: 'text', text: '失敗：' + e.message}], isError: true}); }
      }
      default: return err(-32601, 'Method not found: ' + m.method);
    }
  };
  const out = Array.isArray(body) ? (await Promise.all(body.map(handle))).filter(Boolean) : await handle(body);
  if (!out || (Array.isArray(out) && !out.length)) return new Response(null, {status: 202, headers: CORS});
  return json(out, 200, {'Mcp-Session-Id': req.headers.get('Mcp-Session-Id') || crypto.randomUUID()});
}

/* ============================== 主程式 ============================== */
export default {
  async fetch(req, env) {
    const url = new URL(req.url), p = url.pathname.replace(/\/+$/, '') || '/';
    if (req.method === 'OPTIONS') return new Response(null, {status: 204, headers: CORS});
    const office = env.OFFICE.get(env.OFFICE.idFromName('odin'));

    if (p === '/' ) return json({ok: true, service: 'ODIN 數位辦公室', endpoints: ['/api/state', '/api/ws', '/api/command', '/mcp']});
    if (p === '/api/state') return office.fetch(new Request('https://do/state'));
    if (p === '/api/ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return json({error: '需要 WebSocket'}, 426);
      return office.fetch(new Request('https://do/ws', {headers: req.headers}));
    }

    // Bot / 腳本用的金鑰
    const mcpKey = env.MCP_KEY || '';
    const isBot = k => mcpKey && same(k, mcpKey);

    if (p === '/mcp' || p.startsWith('/mcp/')) {
      const k = p.startsWith('/mcp/') ? decodeURIComponent(p.slice(5)) : bearer(req);
      if (!isBot(k)) return json({error: '金鑰錯誤'}, 401);
      return mcp(req, env, office);
    }
    if (p === '/api/status' && req.method === 'POST') {
      if (!isBot(bearer(req))) return json({error: '金鑰錯誤'}, 401);
      try { return json({ok: true, bot: await office.setStatus(await req.json())}); } catch (e) { return json({error: e.message}, 400); }
    }
    if (p === '/api/reply' && req.method === 'POST') {
      if (!isBot(bearer(req))) return json({error: '金鑰錯誤'}, 401);
      try { await office.addReply(await req.json()); return json({ok: true}); } catch (e) { return json({error: e.message}, 400); }
    }

    // 網頁下命令
    if (p === '/api/command' && req.method === 'POST') {
      if (!env.ADMIN_PASSWORD || !same(bearer(req), env.ADMIN_PASSWORD)) return json({error: '密碼錯誤'}, 401);
      let body; try { body = await req.json(); } catch (e) { return json({error: '格式錯誤'}, 400); }
      const bot = String(body.bot || ''), message = String(body.message || '').trim();
      if (!bot || !message) return json({error: 'bot 和 message 必填'}, 400);
      if (message.length > 4000) return json({error: '命令太長（4000 字以內）'}, 400);
      let hooks = {}; try { hooks = JSON.parse(env.BOT_WEBHOOKS || '{}'); } catch (e) { return json({error: 'BOT_WEBHOOKS 不是正確的 JSON'}, 500); }
      const hook = hooks[bot] || hooks[slug(bot)] || Object.entries(hooks).find(([k]) => slug(k) === slug(bot))?.[1];
      if (!hook || !hook.url) return json({error: `${bot} 還沒有設定 webhook（請在 BOT_WEBHOOKS 加上它）`}, 404);
      const job_id = crypto.randomUUID(), at = tpe(new Date());
      const payload = {job_id, thread_id: body.thread_id || null, caller: 'ODIN 數位辦公室（主人從網頁下的命令）',
        message: `${message}\n\n（這是主人從 ODIN 數位辦公室網頁下的命令，job_id：${job_id}。開始時請用 report_status 回報 busy；完成後請用 reply_to_office 回覆結果，最後回報 idle。）`,
        reply_url: `${url.origin}/api/reply`};
      let ok = false, http = 0, detail = '';
      try {
        const r = await fetch(hook.url, {method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(8000),
          headers: {'Content-Type': 'application/json', Authorization: `Bearer ${hook.key || ''}`, 'X-Automation-Key': hook.key || ''},
          body: JSON.stringify(payload)});
        http = r.status; ok = r.ok; if (!ok) detail = (await r.text()).slice(0, 300);
      } catch (e) { detail = e.name === 'TimeoutError' ? 'Grok 沒有在 8 秒內回應' : e.message; }
      await office.addCommand({job_id, bot, message, at, ok, http});
      return json({ok, job_id, http, detail}, ok ? 200 : 502);
    }
    return json({error: 'Not found'}, 404);
  }
};
