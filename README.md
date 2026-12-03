# odin-office-dashboard

ODIN 數位辦公室：手捏黏土風 3D 微縮辦公室，Bot 會依狀態在辦公室裡走動。

- `index.html`：3D 黏土版（three.js）。原始碼在 `src/office3d.js`，修改後執行 `npm install && npm run build` 產生 `assets/office3d.js`。
  - 網址參數：`?demo` 預覽忙碌狀態、`?noao` 關閉環境光遮蔽（較省效能）。電腦太慢時會自動降畫質。
  - 視角：拖曳旋轉、滾輪縮放、右鍵平移、點兩下拉近；右下角有放大縮小、轉向、預設視角（俯瞰/正面/左側/右側/鳥瞰）與「視野」滑桿；鍵盤方向鍵與 +/－ 也可以。
- `photo.html`：以參考圖為底的靜態疊圖版。
- `iso.html`：純 SVG 等角版。

## 即時服務與從網頁下命令（推薦）
`worker/` 是部署在 Cloudflare Workers 的小服務：狀態約 1 秒內推播到辦公室、在網頁上點 Bot 就能下命令（轉送到 Grok Bot 的 webhook 例行任務），Bot 的回覆會跳出通知。設定步驟見 **[worker/SETUP.md](worker/SETUP.md)**。部署後把服務網址填進 `config.json` 的 `api`。

## 怎麼讓畫面跟 Bot 同步（不用服務的做法）
每位 Bot 有自己的狀態小檔 `status/<名字>.json`（清單與格式見 `status/README.md`），網頁每分鐘讀一次。
- **自動**：在 Grok 的 Connect apps 連上 GitHub（允許這個 repo），並把下方「Bot 指令」貼進每個 Bot 的指令裡，Bot 開工／收工時會自己寫檔。
- **手動**：網頁右上「🔑 連結 GitHub」貼上 fine-grained token（只選這個 repo、Contents: Read and write），點 Bot 就能在面板更新。

### Bot 指令（貼給每個 Grok Bot，把「你的名字／檔名」換掉）
```
【辦公室狀態回報｜每次都要做，不用問我】
你在「ODIN 數位辦公室」有一個狀態檔：GitHub repo Hodichen/odin-office-dashboard，branch main，路徑 status/你的檔名.json（你的檔名：FPAI-FA）。
1. 開始處理任何任務（接到派工、開始規劃／研究／分析／撰寫）的第一步，用 GitHub 連接器把這個檔案整個覆寫成一行 JSON：
   {"name":"你的名字","status":"busy","activity":"15 字內的任務簡述","until":"預計完成 HH:MM","at":"現在時間 YYYY-MM-DDTHH:MM:SS+08:00"}
2. 任務完成、交件、或在等我回覆時，覆寫成 "status":"idle"，activity 和 until 留空字串，at 填現在時間。
3. 派工給其他 Bot 時，也幫每個被派到的 Bot 覆寫他的檔案 status/他的檔名.json 為 busy（activity 寫他負責的部分）。
4. 只寫這一個小檔案，不要修改 repo 裡任何其他檔案；commit message 用「status: 名字 → busy」或「→ idle」。
5. 寫入失敗最多重試一次，不要因此中斷或拖慢工作。
```

## 運作方式
- 頁面每 60 秒讀取 `status.json` 重新繪製（讀不到時用頁面內建資料）。
- `busy`：走回書桌坐下打字，橘色光圈＋⌨ 泡泡顯示 `activity`。書桌坐滿時改坐會議桌或懶骨頭。
- `idle`：在懶骨頭、會議桌、空地之間晃來晃去，泡泡隨機顯示 `bubbles` 與全域 `chatter`。
- `offline`：角色變灰，找位子睡覺（zZ）。
- 點角色、書桌或下方名冊可看詳情；`?demo` 可預覽忙碌狀態。
- 舊版保留在 `legacy-morandi.html`。

## status.json 欄位
```json
{
  "updatedAt": "ISO 時間",
  "chatter": ["全域閒聊句子"],
  "agents": [{
    "id": "唯一 ID", "name": "ODIN-OFFICE", "group": "ODIN|FPAI|MGC|INT",
    "emoji": "🎀", "role": "辦公室美化管理",
    "status": "busy|idle|offline", "activity": "工作中顯示的內容",
    "lastActiveAt": "ISO 時間", "bubbles": ["這位 Bot 的口頭禪"],
    "home": "d1..d6（選填，3D 版指定自己的書桌）", "color": "#E8834E（選填，iso 版角色顏色）", "accessory": "crown|bow|cap|glasses|hardhat|headphones|sunhat|tie（選填）"
  }]
}
```
