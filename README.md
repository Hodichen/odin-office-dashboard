# odin-office-dashboard

ODIN 數位辦公室：45° 等角黏土風微縮辦公室，一眼看出每位 Bot 的狀態。

線上：https://hodichen.github.io/odin-office-dashboard/

## 運作方式
- 頁面每 60 秒讀取 `status.json` 重新繪製（讀不到時用頁面內建資料）。
- `busy`：坐在自己座位、螢幕發光、頭上泡泡顯示 `activity`。
- `idle`：越久沒活動的越先去交誼區（懶骨頭／會議桌／飲水機），剛下工的留在座位；泡泡隨機顯示 `bubbles` 與全域 `chatter`。
- `offline`：在座位上睡覺（灰色、閉眼、zZ）。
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
    "color": "#E8834E（選填，角色顏色）", "accessory": "crown|bow|cap|glasses|hardhat|headphones|sunhat|tie（選填）"
  }]
}
```
