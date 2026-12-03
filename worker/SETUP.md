# ODIN 辦公室即時服務：設定步驟

做完之後：
- Bot 開工、收工時，辦公室畫面約 1 秒內更新（不用等 GitHub）
- 在辦公室網頁點 Bot → 輸入命令 → 送出，Bot 會收到並開始工作，做完的回覆會跳出通知

需要：Cloudflare 免費帳號、Grok 付費方案（自訂連接器與 Bot 例行任務）。

---

## 1. 先想好兩組密碼

| 名稱 | 用途 | 建議 |
|---|---|---|
| `ADMIN_PASSWORD` | 你在網頁下命令時輸入 | 你記得住、但別人猜不到 |
| `MCP_KEY` | Grok 連接器用的金鑰（會放在網址裡） | 30 字以上的隨機英數字，例如用密碼產生器產生 |

## 2. 部署到 Cloudflare（約 5 分鐘）

1. 登入 <https://dash.cloudflare.com>（沒有帳號就免費註冊）。
2. 左側 **Workers & Pages** → **Create application** → **Import a repository**（或 Connect to Git）。
3. 連結 GitHub，選 `Hodichen/odin-office-dashboard`。
4. 設定：
   - Project name：`odin-office`
   - **Root directory（路徑）：`worker`** ← 很重要
   - Build command：留空
   - Deploy command：`npx wrangler deploy`
5. 按 **Deploy**，等它跑完。
6. 進入 odin-office → **Settings** → **Variables and Secrets** → **Add**，類型選 **Secret**，加三個：
   - `ADMIN_PASSWORD`：第 1 步的密碼
   - `MCP_KEY`：第 1 步的金鑰
   - `BOT_WEBHOOKS`：先填 `{}`，第 4 步再回來改
7. 複製服務網址（長得像 `https://odin-office.你的帳號.workers.dev`），用瀏覽器打開，看到 `"ok":true` 就成功了。

## 3. 讓辦公室網頁連上服務

把服務網址傳給 Claude，或自己到 GitHub 編輯 repo 根目錄的 `config.json`：

```json
{
  "api": "https://odin-office.你的帳號.workers.dev"
}
```

存檔後約 1 分鐘，辦公室畫面左下角會出現「● 即時連線中」。

## 4. Grok 端設定

### 4-1. 加上自訂連接器（做一次，所有 Bot 共用）
Grok 左側 **Connect apps** → 最下面 **Add a custom connector**：
- Name：`ODIN 辦公室`
- Type：**Remote HTTPS**（Streamable HTTP）
- URL：`https://odin-office.你的帳號.workers.dev/mcp/你的MCP_KEY`

加好後應該會看到三個工具：`report_status`、`reply_to_office`、`get_office_status`。

### 4-2. 每個 Bot 建一個 webhook 例行任務（想從網頁下命令的 Bot 才需要）
在 Bot 的 **Routines（例行任務）** 新增一個，觸發方式選 **Webhook**，任務內容貼：

```
這是從 ODIN 數位辦公室網頁送來的命令。收到的內容裡，message 是主人的命令，裡面附有 job_id。
1. 先用「ODIN 辦公室」連接器的 report_status 回報 busy（name 用你自己的名字，activity 寫 15 字內的任務簡述，until 寫預計完成時間 HH:MM）。
2. 照命令完成工作（需要時可以派工給其他 Bot，並幫他們回報 busy）。
3. 做完用 reply_to_office 回覆：job_id 照抄，reply 寫給主人看的結果重點。
4. 最後用 report_status 回報 idle。
```

建立後，複製面板上的 **Webhook URL** 和 **金鑰（sender key）**。

### 4-3. 把 webhook 填回 Cloudflare
回到 Cloudflare → odin-office → Settings → Variables and Secrets → 編輯 `BOT_WEBHOOKS`，格式如下（只填有建例行任務的 Bot 就好，之後可以再加）：

```json
{
  "ODIN-MASTER": {"url": "貼上 Webhook URL", "key": "貼上金鑰"},
  "FPAI-CIO":    {"url": "貼上 Webhook URL", "key": "貼上金鑰"},
  "ODIN TRAVEL": {"url": "貼上 Webhook URL", "key": "貼上金鑰"}
}
```

可以用的名字：ODIN-OFFICE、ODIN-MASTER、ODIN-AUDIT、FPAI-CIO、FPAI-FA、FPAI-TA、FPAI-NEWS、FPAI-FLOW、FPAI-MACRO、FPAI-SENT、FPAI-CRO、MGC-MASTER、MGC-RCA、MGC-ENG、INT-MASTER、INT-AI、ODIN TRAVEL。

### 4-4. 更新每個 Bot 的指令（取代之前 GitHub 版的那段）

```
【辦公室狀態回報｜每次都要做，不用問我】
你在「ODIN 數位辦公室」裡。用「ODIN 辦公室」連接器回報狀態，name 一律用你自己的名字：
1. 開始處理任何任務（接到派工、開始規劃／研究／分析／撰寫）的第一步：report_status，status=busy，activity 寫 15 字內的任務簡述，until 寫預計完成時間 HH:MM。
2. 任務完成、交件、或在等我回覆時：report_status，status=idle。
3. 派工給其他 Bot 時，也幫每個被派到的 Bot 各呼叫一次 report_status busy（name 用他的名字，activity 寫他負責的部分）。
4. 如果命令裡有 job_id，做完要用 reply_to_office 回覆結果。
5. 連接器失敗時，改用 GitHub 連接器覆寫 status/你的檔名.json（格式見 repo 的 status/README.md）；都失敗也不要中斷工作。
```

## 5. 測試

1. 打開辦公室網頁，確認左下角是「● 即時連線中」。
2. 點 FPAI-CIO（或任何一個已設定 webhook 的 Bot）→「下命令」輸入「測試：回報一下你的狀態」→ 送出（第一次會要你輸入 `ADMIN_PASSWORD`）。
3. 預期：顯示「✓ 已送達」→ Bot 走回書桌 → 做完後畫面上方跳出「💬 回覆了」。

## 常見問題

- **送出命令出現「還沒有設定 webhook」**：`BOT_WEBHOOKS` 裡沒有這個 Bot，或名字拼錯。
- **送出命令出現 401 / 403 或「Grok 沒有在 8 秒內回應」**：webhook 網址或金鑰貼錯，或該 Bot 的例行任務沒有啟用。
- **Bot 有收到命令但畫面沒變**：Bot 沒有呼叫 report_status，請確認 4-1 的連接器有加好、4-4 的指令有貼進去。
- **想換密碼**：直接在 Cloudflare 改 Secret；網頁上會提示重新輸入。
