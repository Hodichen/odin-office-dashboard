# odin-office-dashboard

ODIN 數位辦公室：黏土微縮辦公室，一眼看出每位 Bot 的狀態。

- `index.html`：以 `assets/office.jpg`（黏土辦公室圖）為底，疊上可互動的中文泡泡、狀態光圈與名牌。圖上 12 位角色各對應一位 Bot，另外 5 位用同風格黏土角色補上（位置設定在 `SPOTS`）。
- `iso.html`：純 SVG 等角動態版（角色會依狀態移動座位）。

線上：https://hodichen.github.io/odin-office-dashboard/

## 運作方式
- 頁面每 60 秒讀取 `status.json` 重新繪製（讀不到時用頁面內建資料）。
- `busy`：橘色光圈＋⌨ 泡泡顯示 `activity`。（iso 版：坐回自己座位、螢幕發光）
- `idle`：聊天泡泡隨機顯示 `bubbles` 與全域 `chatter`。
- `offline`：角色變灰、zZ。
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
    "spot": "cap|pink|yellow|green|orange|blue|mPurple|mOrange|bagY|bagB|bagG|bagP|x1..x5（選填，指定圖上位置）", "color": "#E8834E（選填，iso 版角色顏色）", "accessory": "crown|bow|cap|glasses|hardhat|headphones|sunhat|tie（選填）"
  }]
}
```
