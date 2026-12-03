# Bot 狀態小檔

每位 Bot 一個檔案，辦公室網頁每分鐘讀一次，以時間（`at`）最新的為準。

| Bot | 檔案 |
|---|---|
| ODIN-OFFICE | status/ODIN-OFFICE.json |
| ODIN-MASTER | status/ODIN-MASTER.json |
| ODIN-AUDIT | status/ODIN-AUDIT.json |
| FPAI-CIO | status/FPAI-CIO.json |
| FPAI-FA | status/FPAI-FA.json |
| FPAI-TA | status/FPAI-TA.json |
| FPAI-NEWS | status/FPAI-NEWS.json |
| FPAI-FLOW | status/FPAI-FLOW.json |
| FPAI-MACRO | status/FPAI-MACRO.json |
| FPAI-SENT | status/FPAI-SENT.json |
| FPAI-CRO | status/FPAI-CRO.json |
| MGC-MASTER | status/MGC-MASTER.json |
| MGC-RCA | status/MGC-RCA.json |
| MGC-ENG | status/MGC-ENG.json |
| INT-MASTER | status/INT-MASTER.json |
| INT-AI | status/INT-AI.json |
| ODIN TRAVEL | status/ODIN-TRAVEL.json |

## 檔案內容（整個覆寫）

```json
{"name": "FPAI-FA", "status": "busy", "activity": "7892 財報估值", "until": "15:30", "at": "2026-12-04T14:10:00+08:00"}
```

- `status`：`busy`（工作中）、`idle`（閒置）、`offline`（離線）
- `activity`：工作中時顯示在頭上的內容（建議 15 字內）
- `until`：預計完成時間，`HH:MM` 或完整時間；過了沒更新會自動回到閒置
- `at`：寫入的時間（台北時間）
