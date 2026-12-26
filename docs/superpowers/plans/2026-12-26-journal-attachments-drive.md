# 心得附件與 Google Drive Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 快速記心得可以貼上／拖曳圖片與影片，檔案存到使用者的 Google Drive，心得只記連結。

**Architecture:** 原檔先進 IndexedDB，狀態存 `att:<id>`；service worker 依序續傳到 Drive，完成後把心得標成待同步，由既有的 GitHub 同步寫入連結。

**Tech Stack:** Manifest V3、原生 JS（無打包）、Drive REST v3、`node --test`、Playwright。

**Spec:** `docs/superpowers/specs/2026-12-26-journal-attachments-drive-design.md`

## Global Constraints

- 不加相依套件、不加 manifest `key`；最低 Chrome 116。
- 權限只加 `identity` 與 `https://www.googleapis.com/*`；OAuth 範圍只用 `drive.file`。
- token 只進 `chrome.storage.session`。上傳成功前不得刪原檔。
- 介面文字用繁體中文（台灣用語）。

## Review Focus

- 從 Word／Excel 複製文字時剪貼簿也帶圖片：要貼文字。（Task 2）
- 上傳到一半刪除心得：不能把紀錄寫回來，Drive 上的檔案要丟垃圾桶。（Task 1）
- 上傳到一半被中斷：從伺服器回報的位置接著傳。（Task 1）
- Drive 授權過期：檔案保持等待，不能變成失敗。（Task 1）
- 舊心得沒有 `attachments`：Markdown 與畫面不變。（Task 1）

### Task 1: 資料與 Drive 上傳

**Files:** Create `lib/media.js`, `lib/drive.js`, `test/drive.test.js`；Modify `lib/shared.js`, `lib/sync.js`, `background.js`, `manifest.json`

**Interfaces — Produces:**
- `DN.entryToMarkdown(entry, atts = {})`、`DN.journalToClaudePrompt(list, goal, atts = {})`
- `DN.store.getAttachments(refs) → { [id]: att }`、`patchAttachment(id, patch) → att | null`（不存在就不建立）、`touchEntry(id)`
- `DNMedia.add(file) → { id, kind }`、`kindOf(file) → 'image' | 'video' | ''`、`getFile(id)`、`patchFile(id, patch)`、`deleteFile(id)`、`discard(id)`、`cleanup()`
- `DNDrive.connect(clientId) → email`、`disconnect()`、`redirectUrl()`、`download(driveId) → Blob`、`runUploads() → boolean`（有變動，需要再同步 GitHub）

- [x] 寫 Markdown、續傳、刪除中、授權過期、搬資料夾的測試，確認失敗
- [x] 實作後 `node --test test/` 全過，commit

### Task 2: 快速記心得

**Files:** Modify `popup/popup.{html,js,css}`

- [x] 貼上、拖曳、縮圖、移除、草稿、只有附件也能存
- [x] 真的 Chromium 載入擴充功能，確認以上行為，commit

### Task 3: 管理頁與設定

**Files:** Modify `dashboard/dashboard.{html,js,css}`, `README.md`

- [x] 卡片縮圖與進度、放大、影片開 Drive、重試；設定頁連接；備份匯出匯入
- [x] 模擬 Drive 走完整流程，commit
