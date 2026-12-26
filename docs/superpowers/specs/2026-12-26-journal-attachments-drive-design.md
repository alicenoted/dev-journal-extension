# 快速記心得：貼上／拖曳圖片與影片，存到 Google Drive

狀態：待確認。畫面以畫布 sample「快速記心得貼圖 sample」為準。

## 為什麼

記心得時把畫面跟文字留在一起，之後寫文章、整理履歷有圖可用。檔案放使用者自己的 Drive，GitHub 的心得只記連結，repo 保持輕巧。

## 做到什麼

- 快速記心得可以 Ctrl/⌘+V 貼圖，也可以拖曳一個或多個圖片、影片檔。拖曳時整個面板顯示「放開就加入這則心得」。
- 輸入框下方顯示縮圖，✕ 可移除；只有附件、沒打字也能儲存（標題用「（圖片）」或「（影片）」）。
- 小視窗關掉或切到側邊欄，草稿與附件都還在。貼文字的行為不變；不是圖片或影片的檔案會提示不能加入。
- 管理頁卡片顯示縮圖、上傳進度、等待上傳或失敗原因；點圖放大、點影片播放，並可「在 Drive 開啟」。
- 設定頁可以連接、中斷 Google Drive，看到目前帳號與待上傳數量。
- 心得的 Markdown 最後加「附件（Google Drive）」連結清單，匯出與「複製給 Claude」也會有。
- 刪除心得時，附件移到 Drive 垃圾桶。

## 不做

- 在管理頁編輯心得時增減附件（既有附件會保留）。
- 壓縮影片、縮小圖片：一律存原檔。
- 選擇使用者現有的 Drive 資料夾、自動開啟共用。
- 頁面標註與快照：維持存 GitHub。

## 不能發生

- 更新後，使用者現有的心得、設定或 GitHub token 不見。
- 還沒上傳成功就刪掉本機原檔。
- Drive 沒連上或失敗時，擋住心得儲存或 GitHub 同步。

## 考慮過的做法

### 檔案放哪裡（使用者決定：全部放 Drive）

| 做法 | 取捨 |
|---|---|
| 全部放 GitHub | 免登入、GitHub 上直接看得到圖；repo 會變大，影片有大小限制 |
| 圖片 GitHub、影片 Drive | GitHub 上看得到圖；檔案分散兩處 |
| **全部放 Drive** | 集中、repo 輕巧；GitHub 上只剩連結，要先登入 Google |

### 怎麼登入 Google（實作者決定）

| 做法 | 取捨 |
|---|---|
| `chrome.identity.getAuthToken` | Chrome 代管 token；但 client ID 要寫進 manifest 並綁定擴充功能 ID。要讓多台電腦共用，得在 manifest 加 `key`，擴充功能 ID 會改變，**現有本機資料會看不到** |
| **`launchWebAuthFlow` + 設定頁填 client ID** | 不改擴充功能 ID，資料安全，也和現在填 GitHub token 的習慣一致；每台電腦要多登記一個重新導向網址，token 約一小時就要在背景更新 |

採用後者。因此設定頁比 sample 多一個「用戶端 ID」欄位、一個可複製的「重新導向網址」，以及折疊的設定步驟。

## 設計

### 登入

- manifest 加 `identity` 權限與 `https://www.googleapis.com/*`。
- 範圍只要 `drive.file`（只能存取這個 App 自己建立的檔案）。
- access token 只存 `chrome.storage.session`，不匯出。過期時先用 `prompt=none` 靜默更新；失敗就顯示「需要重新連接」，檔案繼續留在本機排隊，不會自動跳出登入視窗。
- 靜默更新要在真的 Chrome 上驗證；若行不通，退路是過期後請使用者按一下重新連接。

### 資料

- 心得多一個 `attachments: [id]`，只存 id，避免編輯舊畫面時蓋掉上傳結果。
- `chrome.storage.local` 的 `attachments`：`{ [id]: { name, mime, size, kind, thumb, status, progress, error, driveId, link } }`。會隨備份匯出，匯入時以 id 合併。
- 原檔 Blob 與續傳網址放 IndexedDB。上傳成功後刪除原檔，留下小縮圖。備份不含還沒上傳的原檔，匯出時會提示。
- 沒有被任何心得或草稿用到的附件，背景定期清除。

### 上傳

- service worker 依序上傳，使用可續傳上傳，每塊 8 MB。每塊完成後記下進度，被 Chrome 中斷或斷線後，由既有的定時同步接著傳。
- 續傳網址失效就從頭傳；空間不足、權限失效等錯誤顯示在卡片上，可重試。
- 位置：`我的雲端硬碟／開發筆記／<專案>／<日期時間>-<序號>.<副檔名>`。資料夾 id 快取；資料夾被刪掉就重建。心得之後改專案，不搬動已上傳的檔案。
- 上傳完成後把心得標成待同步，GitHub 的 Markdown 就會補上連結。上傳中的附件在 Markdown 先寫「（上傳中）」。
- 刪除：排進待刪清單，Drive 連上時移到垃圾桶。還沒上傳的直接刪本機檔。

### 看圖與播放

- 還沒上傳的讀本機原檔；已上傳的用 token 從 Drive 抓回來顯示。
- 影片要整支抓完才能播，超過 200 MB 就改成直接「在 Drive 開啟」。

## 檔案

- 新增 `lib/media.js`（本機檔案、縮圖、清理）、`lib/drive.js`（登入、資料夾、上傳、下載、丟垃圾桶）。
- 修改 `manifest.json`、`background.js`、`lib/shared.js`、`lib/sync.js`、`popup/`、`dashboard/`、`README.md`。

## 驗證

- 單元測試：Markdown 附件清單、檔名、上傳續傳與重試、匯入合併。
- 用真的 Chromium 載入擴充功能，搭配模擬的 Drive：貼圖、拖曳、草稿保留、儲存、上傳、中斷續傳、刪除、舊資料升級後仍在。
- 使用者在自己的 Chrome 驗證：Google 登入、靜默更新、實際上傳與播放。

## 使用者要做的一次性設定

1. 在 Google Cloud 建一個專案，啟用 Google Drive API。
2. 設定 OAuth 同意畫面，發布狀態改成「正式版」（停在「測試」的話，授權 7 天就會過期）。
3. 建立「網頁應用程式」類型的用戶端 ID，把設定頁顯示的重新導向網址貼進去。
4. 把用戶端 ID 貼回設定頁，按「連接 Google Drive」。
