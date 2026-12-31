# 開發筆記 Dev Notes（Chrome 擴充功能）

> 原本放在 [alicenoted/claude](https://github.com/alicenoted/claude) 的 `chrome-extension/`，2026-12 搬到這個獨立 repo（保留 git 歷史）。資料存在另一個 repo，例如 [`alicenoted/dev-journal`](https://github.com/alicenoted/dev-journal)。

用 Claude 做 webapp 時的兩個小幫手：

1. **頁面標註**：在網頁上框選／圈選／點選元素，寫下「這裡要怎麼改」，一鍵複製成給 Claude 的修改清單；還能把整頁連同 note 存成**可互動的快照**，之後打開、隱藏不需要的 note、在 note 底下回覆討論。
2. **開發心得**：隨時記下感想、踩坑解法、Claude 使用技巧、未來想法（自動帶入日期時間），之後整理成分享文章或履歷素材。

所有資料會自動同步到你的 GitHub repo（例如 [`alicenoted/dev-journal`](https://github.com/alicenoted/dev-journal)），沒網路時先存在瀏覽器、之後自動補傳。

---

## 安裝（載入未封裝項目）

1. 下載這個 repo：`git clone https://github.com/alicenoted/dev-journal-extension.git`（之後更新用 `git pull`）。
2. Chrome 網址列輸入 `chrome://extensions`，打開右上角 **開發人員模式**。
3. 按 **載入未封裝項目**，選剛剛下載的 `dev-journal-extension/` 資料夾（裡面有 `manifest.json` 的那層）。
4. 建議把擴充功能**釘選**到工具列（拼圖圖示 → 📌）。

> 之後程式更新：在資料夾裡 `git pull` 後回到 `chrome://extensions`，在「開發筆記」卡片按 ↻ 重新載入。

## 第一次設定：連上 GitHub

1. 點擴充功能圖示 → 右上角的設定圖示（或管理頁 →「設定」）。
2. 建立 **fine-grained token**（設定頁有一步步說明）：
   - GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token
   - Repository access：**Only select repositories** → 只勾 `dev-journal`
   - Permissions → Repository permissions → **Contents：Read and write**
3. 在設定頁填入：帳號 `alicenoted`、Repo `dev-journal`、分支 `main`、貼上 token → **測試連線** → **儲存**。
4. （選用）**網址對應專案**（也可以不來設定頁：快速記心得時把「專案」改掉，勾「以後…都算」就會自動記住）：例如 `photo-ai-demo.vercel.app` → `照片AI`、`alicenoted.github.io/tarot-app-advance` → `塔羅`，讓同一個專案在不同網址都歸到同一個名字。
5. （選用）**顯示方式**：點圖示要打開「小視窗」或「側邊欄」。側邊欄固定在頁面右側，切換分頁會自動更新，可以邊看網頁邊記，也會列出這一頁的標註，直接勾選完成；需要允許「存取所有網站」權限。也可以在小視窗右上角按側邊欄圖示臨時改用側邊欄。
6. （選用）**快照的外部資源** → 允許。這樣快照時連其他網域的 CSS、圖片也會存進去，離線打開比較不會跑版。
7. （選用）**Google Drive**：想在心得裡放圖片、影片才需要。照設定頁「怎麼建立用戶端 ID？」做一次，貼上用戶端 ID → **連接 Google Drive**。

> ⚠️ 建議把 `dev-journal` 設成 **Private**：快照會包含網頁畫面與內容。

---

## 使用方式

### 1. 頁面標註

在你的 webapp 頁面按 **`Alt+Shift+A`**（或圖示 →「標註」、或右鍵 →「標註這個頁面」），下方會出現工具列：

| 工具 | 快捷鍵 | 說明 |
|---|---|---|
| 操作頁面 | `V` | 暫停標註，可以正常點擊、捲動網頁 |
| 框選 | `R` | 拖曳畫方框（點一下會放一個小圈） |
| 圈選 | `O` | 拖曳畫橢圓 |
| 選元素 | `E` | 滑鼠移到按鈕／區塊上會高亮，點一下就選定 |
| 眼睛圖示 | `H` | 暫時隱藏所有標記 |
| | `Esc` | 回到操作模式；再按一次關閉工具 |

- 選好範圍後寫 note：**第一行會當標題**，可選分類（版面／文案／Bug…）和優先度（高／中／低），`Ctrl/⌘+Enter` 儲存。
- 點標記上的**編號**可以編輯、標記完成、刪除，或加一段回覆／想法。
- **複製清單**：產生 Markdown，直接貼給 Claude（Claude Code）就能照著改。清單包含每項的元素文字、CSS selector、位置，方便 Claude 在原始碼裡找到對應元件。
- 標註會跟著網頁捲動（包含內部捲動區塊），換頁再回來也還在。

### 2. 快照（整頁 + 所有 note）

工具列按 **快照**（或圖示 →「快照」）。會存兩種：

- **網頁**：頁面結構＋樣式＋圖片，文字可選取（canvas、iframe、地圖等少數內容可能跑掉）
- **截圖**：整頁長截圖，完全等於當下畫面

快照完成後：

- **擴充功能檢視頁**（工具列「⋯ → 開啟快照檢視頁」或管理頁）：左邊是快照、右邊是 note 清單。可以**勾掉不需要的 note 避免擋住畫面**、點 note 跳到位置、標記完成、**回覆留言**；改動會自動同步到 GitHub。
- **獨立 HTML 檔**：檢視頁按「下載 HTML 檔」，或直接用 repo 裡的 `snapshot.html`。雙擊就能用瀏覽器打開，功能一樣；回覆先存在那台電腦，按「同步 GitHub」（貼一次 token）寫回 repo。

> 同一頁的 note 會累積在「這次檢查」裡；改完一輪可以按「⋯ → 結束這次檢查」，下次在這頁標註就會開新的一輪。

### 3. 開發心得

- **快速記**：`Alt+Shift+J`（或點圖示），打字後 **`⌘+Enter` 儲存**（Windows 是 `Ctrl+Enter`；Enter 是換行）。日期時間、目前網頁、專案會自動帶入；小視窗關掉也不會遺失正在寫的內容。
- **圖片、影片**：在快速記裡 `⌘+V`（Windows 是 `Ctrl+V`）貼上，或把檔案拖進來（拖曳或選檔案請用側邊欄；小視窗一點到外面就會關掉）。原檔存到你的 Google Drive「開發筆記／專案名稱」，心得只記連結；還沒連接或沒網路時先存在瀏覽器，之後自動補傳。管理頁按「編輯」時，也可以貼上、拖曳或按「＋ 圖片、影片」加入。管理頁點圖片可以放大，點影片會直接開 Drive。
- **右鍵**：在任何網頁選取文字（例如 Claude 給的好解法）→ 右鍵 →「把選取的文字記到開發心得」，會打開側邊欄並加到正在寫的內容後面。
- **一則心得掛多個專案**：共同的心得可以選好幾個專案。點「＋加專案」從選單挑，或打新名字按 Enter；按 × 或 Backspace 移除。每個專案都找得到這則，總數只算一則。圖片、影片放在第一個專案的 Drive 資料夾。
- **管理頁 → 開發心得**：一列一則，點內文展開看完整內容、圖片、標籤和相關心得。按「編輯」（或雙擊內文）直接改，`Ctrl/⌘+Enter` 儲存、`Esc` 取消；點星星設為履歷亮點；編輯時打開「更多欄位」可以改時間、網址，以及選填的「履歷素材」（遇到的問題／怎麼做／結果／學到的事）。
  - 上方的專案分頁點了就只看那個專案，點列表裡的專案名稱也可以。
  - 點欄位標題「專案」「類型」排序：再點一下反過來，第三下恢復時間順序。
  - 拖曳欄位標題（或選到標題後按 ← →）換欄位順序，會記在這個瀏覽器。視窗太窄時改成上下排，沒有欄位標題。
- **連接相關心得**：滑到心得上時左邊會出現圓點，拖曳到另一則（或點一下再點那則）就會連起來；展開心得可以看到「相關」，按 × 取消。點一下連線可以選取，按 Delete 或旁邊的「刪除」拿掉。列表右上方的「顯示連線」關掉時不畫出連線，圓點也只在滑過去時出現，但一樣可以拉線。同步時會寫進 markdown 的 `related` 欄位和「相關心得」段落。
- **匯出**（管理頁右上角的「匯出」，針對目前篩選結果）：
  - 複製給 Claude：整理成**履歷**（中英文、STAR 格式、不編造數字）
  - 複製給 Claude：寫成**分享文章**
  - 下載 Markdown

更好的方式：直接用 Claude Code 打開 `dev-journal` repo，請它讀所有心得幫你整理（repo 裡的 `CLAUDE.md` 有寫好的說明）。

---

## repo 裡的資料長這樣

```
dev-journal/
├── journal/2026/12/2026-12-13-1532-標題.md      ← 每則心得一個檔（前面有 date/project/type/tags/star；掛多個專案時多一個 projects）
└── reviews/<專案>/2026-12-13-1532-<頁面>/
    ├── notes.md                    ← 修改清單與留言（給人和 Claude 讀）
    ├── review.json                 ← 完整資料（同步用）
    ├── screenshot.jpg              ← 整頁長截圖
    ├── screenshot-annotated.jpg    ← 標上編號框的截圖（Claude Code 可以直接看圖）
    └── snapshot.html               ← 可互動的獨立快照檔
```

## 已知限制

- Chrome 內建頁面（`chrome://`、擴充功能商店）無法標註。
- 頁面主體若是「內部捲動區塊」（整個 body 不捲動），長截圖只會截到目前畫面。
- 「網頁」快照不會保留 JavaScript 互動；canvas 會轉成圖片，iframe 以灰色方塊代替。
- 標記用 CSS selector 定位；如果頁面結構大改，舊標記可能會對不準（快照裡的位置不受影響）。
- 圖片、影片在 Drive 上預設只有你看得到，要分享得自己到 Drive 開啟共用；備份檔不包含還沒上傳完的原檔。
- 資料存在這台電腦的瀏覽器＋GitHub；換電腦時，心得與 note 都在 GitHub，但擴充功能本機的清單要用「設定 → 備份」匯出／匯入。

## 檔案結構

| 檔案 | 用途 |
|---|---|
| `manifest.json` | 擴充功能設定（權限、快捷鍵） |
| `background.js` | 快捷鍵、右鍵選單、截圖、同步排程 |
| `content/annotator.js` | 網頁上的標註工具列 |
| `content/snapshot.js` | 快照：網頁結構與整頁長截圖 |
| `viewer/` | 快照檢視器（擴充功能內與獨立 HTML 檔共用） |
| `popup/` | 點圖示的小視窗（快速記心得）；側邊欄也用同一份（`popup.html?view=side`） |
| `dashboard/` | 管理頁（心得、頁面檢查、設定） |
| `lib/theme.css`、`lib/icons.svg` | 共用配色與圖示（改主色時，`viewer/viewer.css` 和 `content/annotator.js` 開頭的變數也要一起改） |
| `lib/shared.js` | 資料存取、Markdown 格式、合併邏輯 |
| `lib/github.js` | GitHub API（多檔一次 commit） |
| `lib/media.js` | 心得附件：本機暫存原檔、產生縮圖 |
| `lib/attach.js` | 輸入框的附件區（貼上、拖曳、縮圖），快速記與管理頁共用 |
| `lib/projects.js` | 專案選擇器（可選多個），快速記與管理頁共用 |
| `lib/drive.js` | Google Drive：登入、分段上傳、搬移、刪除 |
| `test/` | 測試：`node --test test/*.test.js` |
| `lib/sync.js` | 背景同步（失敗自動重試） |
| `lib/standalone.js` | 產生獨立快照檔 |
