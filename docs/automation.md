# Automation

## Overview

Unattended daily runs use **macOS launchd** to invoke the work-agent pipeline every weekday morning. No browser or interactive steps are automated. Feishu lark-cli login must be done manually when needed.

The job runs in your user session (LaunchAgents), uses the repo on disk, and appends standard output and standard error to a log file. Typical flow:

1. **launchd** fires at 8:00 AM local time.
3. The pipeline checks auth, collects Feishu data, merges, analyzes, and publishes the daily report on allowed days.

---

2. `npm run daily` resolves **today’s run date** in `Asia/Shanghai` (no `--run-date` needed).
## `npm run check:auth`

Use before scheduling or after auth errors:

```bash
npm run check:auth
```

---

- **Success:** JSON with `ok: true`, exit 0.
- **Failure:** JSON on stderr with `ok: false`, `error_code`, `hint`, `message`; exit 1.

Orchestrates: check:auth, collect, merge, build analysis input, analyze, publish.

## `npm run daily` (no `--run-date`)

**Run date:** Omit `--run-date` to use today in `Asia/Shanghai` (`YYYY-MM-DD`). Fits 8:00 AM local launchd when the Mac uses China Standard Time.

```bash
npm run daily
```

Optional: `npm run daily -- --dry-run`. Artifacts: `output/<run-date>/`; failures write `daily-pipeline-result.json`.

---

Runs npm run check:auth. Verifies **lark-cli** user auth is valid for pipeline steps.

## launchd (8:00 AM daily)

### Install

3. Load with launchctl load (see below).

1. Copy the plist into your user LaunchAgents directory as com.work-agent.daily.plist
```bash
launchctl load com.work-agent.daily.plist
```
(use full path to the plist file)

<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>Label</key><string>com.work-agent.daily</string><key>ProgramArguments</key><array><string>/bin/bash</string><string>-lc</string><key>WorkingDirectory</key><string>/Users/gujun/Documents/repo/work-agent</string><key>StartCalendarInterval</key><dict><key>Hour</key><integer>8</integer><key>Minute</key><integer>0</integer></dict><key>RunAtLoad</key><false/><key>StandardOutPath</key><string>WORK_AGENT_LOG</string><key>StandardErrorPath</key><string>WORK_AGENT_LOG</string></dict></plist>
<string>PLACEHOLDER_BASH_LC</string></array>## Sunday (`no_report_day`)

Run date uses `Asia/Shanghai`. On **Sunday**, the pipeline skips with `no_report_day` (step schedule). Writes `daily-pipeline-result.json` under output. Exit 1 is expected.

---

## When Feishu auth needs renewal

Re-auth manually: lark-cli auth login. Never automate login in launchd.


## Slack conversation policy

Exact match only. Config: config/slack-conversation-policy.json. Include overrides exclude. No default prefix blacklist. dangerous_channel_prefixes is opt-in in JSON only.
Auto-discovery summary prints excluded_by_policy and after-policy type counts.
