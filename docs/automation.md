# Automation

## Overview

Unattended daily runs use **macOS launchd** to invoke the work-agent pipeline every weekday morning. The job runs in your user session (LaunchAgents), uses the repo on disk, and appends standard output and standard error to a log file. No browser or interactive steps are automated. **Feishu / lark-cli login** must be done manually (never in launchd).

Typical flow:

1. **launchd** at 8:00 AM local.
2. `npm run daily` without `--run-date` (today in `Asia/Shanghai`).
3. Auth check, collect, merge, analyze, publish.

---

## `npm run check:auth`

Verifies **lark-cli** user auth before the pipeline.

- **Success:** JSON with `ok: true`, exit 0.
- **Failure:** JSON on stderr with `ok: false`, `error_code`, `hint`, `message`; exit 1.

```bash
npm run check:auth
```

---

## `npm run daily` (no `--run-date`)

Orchestrates check:auth through publish via run-daily-pipeline.mjs.

Omit `--run-date` to use **today** in `Asia/Shanghai` (`YYYY-MM-DD`).

```bash
npm run daily
```

Artifacts: `output/<run-date>/`; failures: `daily-pipeline-result.json`.

---

## launchd (8:00 AM daily)

### Install

1. Copy the plist to your user LaunchAgents folder (com.work-agent.daily.plist).
2. Set WorkingDirectory to your work-agent clone (example below).
3. Run: launchctl load (full path to that plist).

### Plist

```xml
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.work-agent.daily</string>
  <key>WorkingDirectory</key>
  <string>/Users/gujun/Documents/repo/work-agent</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>-lc</string>
    <string>cd /Users/gujun/Documents/repo/work-agent && npm run daily >> ~/Library/Logs/work-agent-daily.log 2>&1</string>
  </array>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>8</integer>
    <key>Minute</key>
    <integer>0</integer>
  </dict>
  <key>RunAtLoad</key>
  <false/>
  <key>StandardOutPath</key>
  <string>/Users/gujun/Library/Logs/work-agent-daily.log</string>
  <key>StandardErrorPath</key>
  <string>/Users/gujun/Library/Logs/work-agent-daily.log</string>
</dict>
</plist>
```

> **Note:** Replace WorkingDirectory and log paths if your clone or home directory differs.

---

## Sunday (`no_report_day`)

With `Asia/Shanghai`, **Sunday** run dates skip the pipeline (`no_report_day`).
Writes `output/<run-date>/daily-pipeline-result.json` with `step`: `schedule`, `error_code`: `no_report_day`. Exit 1 is expected.

---

## When Feishu tokens are invalid

npm run check:auth fails. npm run daily stops at auth.
daily-pipeline-result.json: step auth, error_code feishu_auth_expired, hint lark-cli auth login.

Run lark-cli auth login manually. Never automate login in launchd.

```bash
lark-cli auth login
npm run check:auth
npm run daily
```
