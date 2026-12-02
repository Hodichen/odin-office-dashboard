# odin-office-dashboard

ODIN 數位辦公室：手捏黏土風 3D 微縮辦公室，Bot 會依狀態在辦公室裡走動。

- `index.html`：3D 黏土版（three.js）。原始碼在 `src/office3d.js`，修改後執行 `npm install && npm run build` 產生 `assets/office3d.js`。
  - 網址參數：`?demo` 預覽忙碌狀態、`?noao` 關閉環境光遮蔽（較省效能）。電腦太慢時會自動降畫質。
  - 視角：拖曳旋轉、滾輪縮放、右鍵平移、點兩下拉近；右下角有放大縮小、轉向、預設視角（俯瞰/正面/左側/右側/鳥瞰）與「視野」滑桿；鍵盤方向鍵與 +/－ 也可以。
- `photo.html`：以參考圖為底的靜態疊圖版。
- `iso.html`：純 SVG 等角版。

## 怎麼讓畫面跟 Bot 同步
Grok 的程式執行環境不能連外網，所以 Bot 無法自己更新 `status.json`。目前做法：
1. 到 GitHub → Settings → Developer settings → Fine-grained tokens 建一個 token，只選這個 repo，權限 Contents: Read and write。
2. 在辦公室網頁按右上「🔑 連結 GitHub」貼上（只存在這台電腦的瀏覽器）。
3. 派工時點那位 Bot → 面板「更新狀態」→ 選工作中、填內容、選預計多久 → 儲存並同步。時間到沒更新會自動回到閒置。
（能連外網的程式也可以用 `scripts/report_status.py` 回報。）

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
