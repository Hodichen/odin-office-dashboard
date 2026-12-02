#!/usr/bin/env python3
"""讓 Bot 回報自己的狀態到 status.json（辦公室畫面約 1 分鐘內跟著更新）。

用法：
  export GITHUB_TOKEN=github_pat_xxx   # 需要這個 repo 的 Contents: Read and write 權限
  python3 report_status.py --name ODIN-MASTER --status busy --activity "跟主人對話"
  python3 report_status.py --name FPAI-FA --status busy --activity "7892 財報估值" --until 15:30
  python3 report_status.py --name ODIN-MASTER --status idle
  python3 report_status.py --name ODIN-MASTER --ping          # 只更新活動時間（5 分鐘內會顯示成工作中）

只用 Python 內建模組，不需要安裝任何套件。
"""
import argparse, base64, json, os, sys, time, urllib.error, urllib.request
from datetime import datetime, timedelta, timezone

REPO = os.environ.get("ODIN_REPO", "Hodichen/odin-office-dashboard")
PATH = "status.json"
API = f"https://api.github.com/repos/{REPO}/contents/{PATH}"
TPE = timezone(timedelta(hours=8))


def call(method, url, token, body=None):
    req = urllib.request.Request(url, method=method, data=json.dumps(body).encode() if body else None, headers={
        "Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "odin-status-reporter", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read().decode())


def main():
    ap = argparse.ArgumentParser(description="更新 ODIN 辦公室的 Bot 狀態")
    ap.add_argument("--name", help="Bot 名稱，例如 ODIN-MASTER")
    ap.add_argument("--id", help="或用 Bot 的 id")
    ap.add_argument("--status", choices=["busy", "idle", "offline"])
    ap.add_argument("--activity", help="工作中時顯示的內容")
    ap.add_argument("--until", help="預計完成時間 HH:MM（台北時間），過了沒更新會自動變回閒置")
    ap.add_argument("--ping", action="store_true", help="只更新 lastActiveAt")
    ap.add_argument("--branch", default=os.environ.get("ODIN_BRANCH", "main"))
    a = ap.parse_args()
    token = os.environ.get("GITHUB_TOKEN")
    if not token:
        sys.exit("請先設定環境變數 GITHUB_TOKEN")
    if not (a.name or a.id):
        sys.exit("請用 --name 或 --id 指定 Bot")
    if not (a.status or a.ping or a.activity is not None):
        sys.exit("請至少給 --status、--activity 或 --ping 其中一個")

    for attempt in range(5):
        cur = call("GET", f"{API}?ref={a.branch}", token)
        data = json.loads(base64.b64decode(cur["content"]).decode("utf-8"))
        now = datetime.now(TPE).isoformat(timespec="seconds")
        bot = next((x for x in data.get("agents", []) if (a.id and x.get("id") == a.id) or (a.name and x.get("name") == a.name)), None)
        if not bot:
            sys.exit(f"status.json 裡找不到 {a.name or a.id}")
        if a.status:
            bot["status"] = a.status
            if a.status != "busy" and a.activity is None:
                bot["activity"] = ""
        if a.activity is not None:
            bot["activity"] = a.activity
        if a.until:
            hh, mm = map(int, a.until.split(":"))
            bot["busyUntil"] = datetime.now(TPE).replace(hour=hh, minute=mm, second=0, microsecond=0).isoformat(timespec="seconds")
        elif a.status and a.status != "busy":
            bot.pop("busyUntil", None)
        bot["lastActiveAt"] = now
        data["updatedAt"] = now
        ag = data.get("agents", [])
        data["summary"] = {"total": len(ag), "busy": sum(x.get("status") == "busy" for x in ag),
                           "idle": sum(x.get("status") == "idle" for x in ag), "offline": sum(x.get("status") == "offline" for x in ag)}
        body = {"message": f"status: {bot['name']} → {bot.get('status')} {bot.get('activity', '')}".strip(),
                "content": base64.b64encode((json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode()).decode(),
                "sha": cur["sha"], "branch": a.branch}
        try:
            call("PUT", API, token, body)
            print(f"已更新：{bot['name']} = {bot.get('status')} {bot.get('activity', '')}")
            return
        except urllib.error.HTTPError as e:
            if e.code in (409, 422) and attempt < 4:   # 別人同時在寫，重讀再試
                time.sleep(1.5 * (attempt + 1)); continue
            sys.exit(f"更新失敗：HTTP {e.code} {e.read().decode()[:300]}")


if __name__ == "__main__":
    main()
