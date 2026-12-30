# AI排牙 API v2 串接說明

文件版本：2026-12-30（憑證改成一家客戶一組，放在可以替換的設定，見〈連線與認證〉；從舊 TSegNet Server 改接，另有「舊 TSegNet 改接說明」）。之前：2026-12-28（排牙後很深的重疊也會推開，那一顎的牙可以多移到 3 mm，見〈推開重疊 `push_overlaps`〉；`plan.json` 多一個欄位 `move_limit_mm`）；2026-12-24（失敗訊息的錯誤碼加中文說明，**正式站也有了**，見〈錯誤〉；API v1 停用，這份文件不用再配 v1 文件看：標記檔格式見〈分牙標記檔 `.trimp`〉，問題代碼見〈問題回報 `issues`〉）；2026-12-23（可以選分牙的方法 `seg: tsegnet`、`toothroot`，見〈分牙和牙根的方法〉）；2026-12-22（**請保管 `job_id`**，回報問題時要靠它，見〈保管 `job_id`〉；每筆單會另存一份，只用來查問題）；2026-12-16（牙軸改從牙冠算，**只做分牙就有**，虛擬牙根也沿這個牙軸長，見〈牙軸 teeth/axes.json〉）。v2 在 AI 分派器的正式站和測試站都有。每次 API 更新的內容，見同一處的「更新內容」。

v2 把 AI排牙拆成三個步驟，可以任意組合：

| 步驟 | 代號 | 做什麼 | 需要 | 產出 |
|---|---|---|---|---|
| `segment` | a | 分牙：口掃的每個面標上牙位，並從每顆牙冠算出牙軸 | 上下顎口掃（或只有一顎） | 分牙標記 labels（每個面 1 byte）、牙軸 |
| `generate` | b | 每顆牙冠下長出整顆牙（含牙根，虛擬牙根沿牙軸） | 口掃＋labels | 每顆整顆牙、牙軸 |
| `align` | c | AI 排牙：每顆牙一個 4×4 矩陣，排牙前後的 ABO | 口掃＋labels（整顆牙可以不給），或分開的牙冠 | `plan.json` |

- 一筆 job 用 `steps` 說要做哪幾步（一律照 a → b → c 的順序跑），用 `inputs` 給手上已有的檔案。共 7 種組合：a、ab、abc、ac、b、bc、c。
- 手上已經是一顆一顆分開的牙冠時，可以直接送牙冠排牙（c），不用合成口掃、也不用做標記：見〈只送分開的牙冠（`crowns`）〉。
- 只有一顎的口掃也可以，三個步驟都能做：見〈只有一顎的口掃〉。
- 分牙後手調了幾顆牙的 labels，重新生成時可以只重做那幾顆、其他牙沿用上一筆：見〈只重做手調過的牙（`regenerate`）〉。
- 每筆 job 的結果都是一個**結果包**（zip），格式和輸入包相同：可以直接當下一筆 job 的輸入，不用轉換。
- 透過 AI 分派器呼叫：檔案一律用網址交換；分派器挑一台有空的主機（嘉義、台中）做，一台出錯會自動換另一台重做一次。
- **在 eztest 上試**：「AI分牙・排牙」分頁，放口掃後直接按「執行」就是 v2 的三個步驟（同一筆 job）；「做到」選要停在哪一步，主機選「自動（分派器）」（就是這份文件的網址）。分開的牙冠：口掃那一區右上角選「牙冠 zip」。只有一顎：只放那一顎的口掃（或只有一顎的牙冠 zip）。排牙的「進階」可以選固定的牙、勾「指定座標系」填 `occlusal_up`、`occlusal_forward`；結果的「座標系」那一行有「填入指定座標系」，把服務這次用的方向填回來。畫面直接畫出結果包裡的分牙、牙齒和排牙前後，結果包、`plan.json`、`axes.json` 都可以下載，和你們程式拿到的對照；分牙、整顆牙、排牙後也可以直接下載成 STL（eztest 從結果包轉的，和送出的口掃同一個座標系，zip 裡的 README.txt 說明每個資料夾）。

## 連線與認證

| 站 | 網址 | 什麼時候用 |
|---|---|---|
| 測試站 | `https://test-ai.inteware.com.tw` | 試接，和試還沒開到正式站的功能 |
| 正式站 | `https://ai.inteware.com.tw` | 已經是 v2，正式串接用這個 |

每個請求都要帶下面三個 header：

| Header | 值 |
|---|---|
| `CF-Access-Client-Id` | 分派器 Service Token 的 Client ID（正式站和測試站各一組，另外提供） |
| `CF-Access-Client-Secret` | 分派器 Service Token 的 Client Secret（另外提供；放哪裡見下面） |
| `User-Agent` | 自訂字串，例如 `ortho-team-test/1.0`（程式語言預設的 UA 會被 Cloudflare 擋，回 403 error code: 1010） |

- **憑證一家客戶一組**，由我們提供。放在可以替換的設定裡（矯正軟體裝在客戶電腦上時，就放那台電腦的設定），不要寫死在程式、不要進 git、不要寫進 log，也不要放進瀏覽器程式。請客戶保管好；外流時告訴我們，只換那一組，其他客戶不受影響。
- 沒帶憑證和帶錯憑證都回同一個 403 頁面。驗證連線用 `GET /v2/status`，拿到 200 才算通。
- 上傳、下載檔案用的網址（`put_url`、`get_url`、`result_url`）是 S3 的簽名網址，**不用**帶上面的 header。這些網址本身就是憑證：不要寫進 log 或分享。

## 流程

1. **上傳口掃**：每個檔案先 `POST /v2/uploads`，body `{"filename": "upper.stl.gz"}`，拿到 `put_url` 和 `get_url`。用 HTTP `PUT` 把檔案原樣送到 `put_url`（15 分鐘內）。`get_url` 留著建 job 用（1 小時內有效）。**檔名決定格式**：`.stl`、`.ply`、`.obj`、`.tri`，可再加 `.gz`。分開的牙冠打包成一個 `.zip` 上傳，見〈只送分開的牙冠（`crowns`）〉。
2. **建 job**：`POST /v2/jobs`，立刻回 202，回應的 `id` 就是 job id，**請和病例存在一起**（見〈保管 `job_id`〉）。
   - `job_id` 可以不給（由分派器產生）。job id 是每把 Service Token 自己的：別的 token 建的 job 查不到、取消不了，`job:<id>` 也只找自己的 job。測試站各團隊共用同一把 token，所以在測試站要用不會和別人重複的值（例如加上自己的前綴和亂數）。
   - 同一個 `job_id` 再送一次同樣的內容，拿到的是同一筆 job（網路斷了可以放心重送）；內容不同，就取消舊的、換成新的。

   ```json
   {"service": "toothssm",
    "job_id": "case-0001-a",
    "inputs": {"upper.scan": "<upper 的 get_url>", "lower.scan": "<lower 的 get_url>"},
    "params": {"steps": ["segment"]}}
   ```
3. **等結果**：`GET /v2/jobs/{id}?wait=20`，狀態有變化或 20 秒到了就回。`status` 依序是 `queued` → `running` → `succeeded` 或 `failed`。
4. **拿結果**：`succeeded` 時回應裡有：
   - `summary`：標記、矩陣、牙軸、問題回報（見〈狀態〉）。只要這些的話，不用下載結果包。
   - `result_url`：結果包（zip），簽 1 小時；過期就再 `GET` 一次 job，拿新簽的網址。另有 `result_bytes`、`result_sha256`。
5. **接著做**：下一筆 job 的 `inputs` 寫 `{"bundle": "job:<上一筆的 id>"}`，例如分牙完再排牙。只能引用同一個 Service Token 建的、已經 `succeeded` 的 v2 job，結果保存 24 小時。也可以把結果包（或改過的標記）上傳，用網址給。
6. **刪除**：`DELETE /v2/jobs/{id}`：還在跑的會取消；做完的，結果包就不能再下載。口掃是病人資料，用完就刪；沒刪的話，24 小時後也不能再下載，要留的結果請自己存。
   - 每筆單的輸入、參數與結果，我們會另存一份在自己的 AWS（東京），刪單以後也還在，只用來查你們回報的問題。回報時要給 `job_id`，所以刪單以後也請留著它（見〈保管 `job_id`〉）。

## 保管 `job_id`

**請把每筆 job 的 `job_id` 和病例存在一起，建議至少保留半年。** 之後回報問題時，我們靠它找到當時那一筆的口掃、參數和結果，重做一次來查原因。沒有 `job_id`，只能靠時間去猜是哪一筆，常常查不出原因。

- **存哪一個**：建 job 時回應裡的 `id`。你們自己給 `job_id` 時就是同一個，但不能用的字元會換成 `_`、超過 64 字會截掉，所以以回應的 `id` 為準。
- **每一筆都要存，失敗的也要**：同一個病例通常有好幾筆（例如分牙、生成、排牙、手調後重做的），請一起記下是哪一步、什麼時候送的。
- **每一筆新的 job 用新的 `job_id`**：同一個只用在網路斷掉、重送同樣內容的時候。重複使用的話，一個 `job_id` 會對到好幾筆，不知道是哪一筆。
- `job_id` 請不要含病人姓名。
- **回報問題時請給**：`job_id`、正式站還是測試站、送出的時間、哪一顆牙、看到什麼問題（有截圖更好）。

為什麼隔很久還查得到：從 2026-12-22 10:52 起，每筆單的輸入、參數與結果，我們會另存一份在自己的 AWS（東京），刪單以後、24 小時以後都還在，只用來查你們回報的問題。那之前的單沒有保存。要刪掉保存的那一份，也請把 `job_id` 告訴我們。

## 七種組合

| `steps` | 代號 | 最少要給的 `inputs` | 結果包裡新做的 | 嘉義的計算時間（中位數） |
|---|---|---|---|---|
| `["segment"]` | a | `upper.scan`、`lower.scan`（或只給一顎） | labels | 約 18 秒 |
| `["segment", "generate"]` | ab | 口掃 | labels、整顆牙、牙軸 | 約 35 秒 |
| `["segment", "generate", "align"]` | abc | 口掃 | labels、整顆牙、牙軸、plan | 約 37 秒 |
| `["segment", "align"]` | ac | 口掃 | labels、plan | 約 21 秒 |
| `["generate"]` | b | 口掃＋labels（或 `bundle`） | 整顆牙、牙軸 | 約 17 秒 |
| `["generate", "align"]` | bc | 口掃＋labels（或 `bundle`） | 整顆牙、牙軸、plan | 約 20 秒 |
| `["align"]` | c | 口掃＋labels（或 `bundle`）；整顆牙可加 | plan | 約 4 秒 |
| `["align"]` | c | `crowns`（分開的牙冠，一個 zip） | 合成的口掃、labels、plan | 約 7 秒 |

- 時間是嘉義（RTX 5090）2026-12-23 一次一筆、4 個全口案例的結果，用預設的方法（`seg: ssm`、`root: virtual`），不含上傳下載；a、ab、ac、b、bc、c 由各步的中位數相加。分牙改用 `tsegnet` 或 `toothroot`，有做分牙的組合再少約 15 秒。經分派器的時間見〈時間〉。
- 「口掃」是兩顎的，或只有一顎的（見〈只有一顎的口掃〉）。兩顎都給時，分牙把上下顎當一對處理，排牙模型也是雙顎。
- **c 不需要整顆牙**：排牙模型讀的是分牙標記從口掃切出的牙冠。有給整顆牙時，整顆牙跟著矩陣移動，ABO 才算得出 RA（牙根角度）。

## 輸入（`inputs`）

| 名稱 | 內容 | 格式 |
|---|---|---|
| `upper.scan`、`lower.scan` | 上、下顎口掃，原始解析度 | `.stl` `.ply` `.obj` `.tri`（可加 `.gz`） |
| `upper.labels`、`lower.labels` | 分牙標記 | TRIMP v1：每個面 1 byte（0 牙齦、FDI 牙位、254 未分），面的順序和同一顎的口掃相同（見〈分牙標記檔 `.trimp`〉） |
| `bundle` | 結果包，或 `job:<id>` | zip：v2 的結果包；v1 的精簡包（`contents=slim`）也收 |
| `crowns` | 分開的牙冠，每顆牙一個檔（只能排牙，見下節） | zip：檔名是 FDI 牙位，`.stl` `.ply` `.obj` `.tri`（可加 `.gz`） |

- 單一檔案的輸入會**取代**結果包裡同一顎的同一種資料，從它算出來的東西也一起丟掉。例如 `bundle` 加上改過的 `upper.labels`、`steps` 是 `["generate", "align"]`：上顎用新的標記重新生成，兩顎重新排牙。
- 用不到的輸入會被拒絕（`input_not_used`）：例如 `steps` 有 `segment` 又給了 `upper.labels`。要用自己的標記，就把 `segment` 從 `steps` 拿掉。

## 只送分開的牙冠（`crowns`）

手上已經是一顆一顆分開的牙冠（例如矯正軟體裡的牙）時，直接送牙冠排牙，不用合成口掃、也不用做標記。

- 一個 zip，每顆牙一個網格檔，**檔名是 FDI 牙位**：`11.stl`、`upper/11.stl`、`tooth_11.ply` 都可以，放在 zip 的哪一層都行。
  - 格式 `.stl` `.ply` `.obj` `.tri`，可再加 `.gz`。
  - 有 `upper/`、`lower/` 資料夾時，要和牙位一致。
  - 不是網格的檔案會略過，列在 `manifest.json` 的 `inputs.crowns.ignored`。
- 一顎或兩顎都可以。單位 mm；兩顎都送時，兩顎在咬合位置、同一個座標系（就是你們軟體裡的位置）。
- 只送一顎、而且牙冠是**封閉**的（底部補起來）時，服務分不出咬合面朝哪邊，要一起給 `occlusal_up`、`occlusal_forward`（見〈座標系 `occlusal_up`、`occlusal_forward`〉），否則 job 失敗。開口的牙冠、或兩顎都送時不用。
- 開口（只有牙冠表面）或封閉（底部補起來）的牙冠都可以，對排牙結果的影響很小。**不要帶牙根**：排牙還沒考慮牙根。帶牙根的整顆牙之後再支援。
- 頂點疏密不影響排牙：排牙模型用牙冠的頂點找特徵點，所以服務會先把模型讀的那一份牙冠重新取成均勻的頂點（間距 0.3 mm）。回傳的網格、矩陣都還是用你送來的原網格。
- 只能做排牙：`steps` 要是 `["align"]`，`inputs` 只給 `crowns`。

  ```json
  {"service": "toothssm",
   "inputs": {"crowns": "<crowns.zip 的 get_url>"},
   "params": {"steps": ["align"]}}
  ```
- 服務把每一顎的牙冠合成一個網格（依牙位順序，每顆牙的面照原檔的順序），每個面標上它的牙位。接下來和「口掃＋labels 排牙」完全一樣。結果包裡：
  - `scan/<顎>.stl`：合成的網格。`labels/<顎>.trimp`：每個面的牙位。
  - `plan.json`：每顆牙的矩陣，在你送來的座標系（服務不移動牙冠）。把矩陣套在你們自己的牙冠上，就是排好的位置。
  - `manifest.json` 的 `inputs.crowns.teeth`：每個檔的牙位、面數、大小（mm）。
  - 結果包可以原樣當下一筆的 `bundle`。`arranged=true` 會附上每顆排好的牙冠。
- 只有牙冠，所以 ABO 的 RA 和 TOTAL 是 null（見〈plan.json〉）。
- 一顎少於 6 顆時有警告 `input.few_crowns`。
- 被拒絕時 job 是 `failed`、`error.code` 是 `input_rejected`，`message` 開頭是服務的錯誤碼：
  - `input_not_used`：`steps` 有 `segment` 或 `generate`。
  - `duplicate_input`：同時給了口掃、`labels` 或 `bundle`。
  - `invalid_input`：不是 zip、檔名不是牙位（例如 `19.stl`）、同一顆牙有兩個檔、牙位和資料夾不合、zip 裡一顆牙冠都沒有、牙冠大小的中位數不在 1–100 mm（單位不是 mm）。
- 時間：嘉義計算約 7 秒，不用先分牙或生成。經分派器的全程見〈時間〉。

## 只有一顎的口掃

客戶只有一顎的口掃時，只送那一顎，另一顎什麼都不要送（不要送空的檔案）。

- 怎麼送：和兩顎一樣，只是輸入只有一顎。例如三步都做：`"inputs": {"upper.scan": "<get_url>"}`；b、c 用 `upper.scan`＋`upper.labels`，或只有一顎的結果包當 `bundle`；只送牙冠時，`crowns` 的 zip 裡只有一顎的牙。
- 這筆 job 是哪一顎由輸入決定：結果包 `manifest.json` 的 `jaws` 只有那一顎。一顎的口掃配上另一顎的 labels 這類混搭會被拒絕（`missing_input`，`message` 說還缺哪些）。
- 和兩顎不同的地方：
  - 分牙：沒有另一顎可以對齊咬合，所以不轉動口掃。
  - 排牙：排牙模型是雙顎的，另一顎留空排。牙一樣會排整齊，但**沒有考慮咬合**，排法也和兩顎一起排時不同（8 個測試案例，每顆牙和兩顎的結果差：中位數約 1.1 mm、p90 約 2.5 mm）。只給下顎時，覆蓋常常變差。`issues` 會有一筆 `align.one_jaw`（info）提醒。
  - 座標系：由這一顎的牙冠算，也可以自己給，見下一節。
  - 推開重疊 `push_overlaps` 要兩顎才能做，一顎時只收縫（`close_gaps` 的 `push_why` 寫原因）。
  - ABO：OC、OR、OJ（兩顎之間的咬合）是 null；ABO7、TOTAL 只加有算的項目（`abo.before.scored` 列出是哪幾項），**不能和兩顎的分數比**。
- 兩顎都有、只想矯正一顎：請送兩顎，用 `fixed_teeth` 固定另一顎的全部牙位。排牙模型看得到咬合，結果比只送一顎好。
- 時間（嘉義，一次一筆，8 個案例的中位數；12-23 加速之前量的，現在會更短）：三步都做約 60 秒（同時量的兩顎約 81 秒），只排牙約 5.5 秒。經分派器的全程見〈時間〉。
- 只送一顎的**封閉**牙冠時，排法和同一副開口牙冠差得比兩顎時多（8 個案例：中位數約 0.4 mm、3.6°，最多約 1 mm、6°；兩顎時 0.6° 以內），ABO 差不多。

## 座標系 `occlusal_up`、`occlusal_forward`

排牙模型要先把兩顎擺正：咬合方向朝上、門牙朝前。服務預設從牙冠算這兩個方向：

- 兩顎：用下顎的牙冠（咬合平面，前方取前牙減後牙的重心）。
- 只有一顎：用那一顎的牙冠。上方取牙冠的平面（上顎取每顆牙最靠咬合面的 15% 頂點），前方取左右對稱牙（11 和 21、12 和 22…）中點的連線。

你們的軟體已經知道方向時，可以直接給，服務就照你給的排：

```json
"params": {"steps": ["align"], "occlusal_up": [0, 0, 1], "occlusal_forward": [0, 1, 0]}
```

- 座標系：你送來的口掃（兩顎時以 `lower.scan` 為準；只送牙冠時就是牙冠的座標系）。長度不拘；`occlusal_forward` 會被調成和 `occlusal_up` 垂直，兩者至少要差 45°。
- `occlusal_up`：病人頭頂的方向，也就是從下顎牙指向上顎牙。只給上顎時，是從上顎的咬合面往牙根；只給下顎時，是從下顎的牙根往咬合面。
- `occlusal_forward`：病人的前方，往門牙。
- 兩個要一起給，只給一個會被拒絕（`conflicting_params`）。
- 服務會拿你給的方向和牙冠算出的比：
  - `occlusal_up` 或 `occlusal_forward` 差超過 90°（多半是方向給反了）：不排，job 失敗（`input_rejected`，`message` 開頭是 `frame_refused`，後面說哪裡反了，差幾度在括號裡；正式站目前是 `step_failed`，裡面有 `align refused`）。
  - 差超過 15°：照你給的排，`issues` 加一筆 `align.frame_differs`（warning）寫差幾度。
  - 只送一顎的封閉牙冠時，服務算不出方向，不比。
- `plan.json` 的 `frame_check`：`source` 是 `computed`（服務算的）或 `caller`（你給的）、`method` 寫怎麼算的、`up` 和 `forward` 是實際用的方向（同上的座標系）；你有給時，`vs_computed.deg` 是和牙冠算的差幾度。
- 兩顎時服務只看下顎前後牙的重心，下顎一邊缺大臼齒時，算出的前方會偏 15–40°（8 個測試案例中有 3 例）。這種病例給 `occlusal_forward`，就照你給的方向排。

## 只重做手調過的牙（`regenerate`）

分牙後發現某顆分得不好、手調 labels 再送生成時，可以只重做那幾顆，其他牙沿用上一筆的結果，不用等全部重做。

```json
{"service": "toothssm",
 "inputs": {"bundle": "job:<上一筆做過 generate 的 id>", "upper.labels": "<改過的上顎 labels 的 get_url>"},
 "params": {"steps": ["generate"], "regenerate": "changed"}}
```

- `regenerate` 的值：
  - `"changed"`：服務比對你送的 labels 和 `bundle` 裡的 labels，只重做有變的牙：你手調的那顆，加上被它拿走或給它面的鄰牙。
  - 牙位的 list，例如 `[16]`、`[11, 21]`：只重做這幾顆。labels 可以不送，用 `bundle` 裡的。
  - `"all"`（預設）：全部重做，和以前一樣。
- 沒重做的牙：結果包裡的檔案和上一筆**逐位元組相同**，牙軸（`teeth/axes.json`）也一樣。重做的牙會讓開鄰牙，但不推動沒重做的牙。
- 結果包 `manifest.json` 的 `jaws.<顎>.teeth` 多了 `regenerated`（這次重做的）、`kept`（沿用的）、`removed`（labels 裡已經沒有、拿掉的）。
- 要給的：
  - `bundle`：上一筆做過 generate 的結果包（`job:<id>` 或上傳的網址），裡面要有整顆牙；用 `changed` 時也要有 labels。
  - 改過的 labels（`upper.labels`、`lower.labels`）：只送改過的那一顎，另一顎用 `bundle` 裡的。
- 會被拒絕（`input_rejected`，`message` 開頭是下面的錯誤碼）：
  - 和 `segment` 一起送：`conflicting_params`（分牙會重做所有的 labels）。
  - `crown` 不是 `fit`：`conflicting_params`。
  - `res`、`crown`、`root`、`root_fix`、`fast_roots` 和 `bundle` 當初的不同：`conflicting_params`（沿用的牙和新做的牙會對不起來）。
  - 另外送的口掃和 `bundle` 裡的不是同一份：`invalid_input`。
  - `bundle` 裡沒有整顆牙，或用 `changed` 時沒有 labels：`missing_input`，`message` 說缺什麼。
- labels 裡有、`bundle` 沒有整顆牙的牙，也會重做；`bundle` 有、labels 裡已經沒有的牙，就拿掉。
- 可以接著排牙：`"steps": ["generate", "align"]`，排的是沿用的牙加上重做的牙。
- 時間（經分派器的全程，2026-12-14）：重做 1 顆，派到嘉義約 13 秒、台中約 16 秒、雲端（兩台都忙時）約 40–50 秒；全部重做是 52、82、87 秒。嘉義 8 個案例的中位數：重做 1 顆 12.6 秒、2 顆 13.5 秒，全部重做 52.1 秒。
- 為什麼不乾脆全部重做：牙弓中心、咬合方向是用所有牙冠算的，全部重做時你沒動的牙也可能變。8 個測試案例只手改一顆，其中 3 例別的牙變了 3.7–7.4 mm，多半在牙根。用 `regenerate` 的話，只有重做的牙會變。

## 參數（`params`）

除了 `steps`，都可以不給；不給就用預設。給了這筆 job 不會跑的步驟的參數，會被拒絕（`param_not_used`）。

| 名稱 | 步驟 | 可選值 | 預設 | 說明 |
|---|---|---|---|---|
| `steps` | — | `segment`、`generate`、`align` 的非空子集 | （必填） | 照 a → b → c 的順序跑 |
| `seg` | segment | `ssm`、`tsegnet`、`toothroot` | `ssm` | 用哪個方法分牙，見〈分牙和牙根的方法〉 |
| `res` | generate | `128`、`160`、`192` | `128` | 生成整顆牙的解析度 |
| `crown` | generate | `fit`、`exact`、`zhu` | `fit` | 整顆牙的牙冠：`fit` 生成後貼合口掃；`exact` 保留口掃的牙冠頂點；`zhu` 照生成 |
| `root` | generate | `virtual`、`generated`、`none`、`toothroot` | `virtual` | 牙冠下面接什麼：`virtual` 沿牙軸的短虛擬牙根；`generated` AI 生成的牙根；`none` 只給開口的牙冠，接你自己的牙根（**不能排牙**）；`toothroot` ToothRoot 的長牙根（**目前只在測試站**，見〈分牙和牙根的方法〉） |
| `root_fix` | generate | `true`、`false` | `true` | 牙根方向修正 |
| `fast_roots` | generate | `true`、`false` | `true` | 牙根步驟的加速 |
| `regenerate` | generate | `all`、`changed`、FDI 牙位（11–48）的 list | `all` | 只重做部分牙：`changed`＝labels 和 `bundle` 裡的不同的牙；list＝這幾顆；其他牙沿用 `bundle` 裡的整顆牙。見〈只重做手調過的牙（`regenerate`）〉 |
| `close_gaps` | align | `true`、`false` | `true` | 排牙後收縫：沿牙弓平移，把排牙前就相鄰的牙收到剛好接觸（見〈plan.json〉的 `close_gaps`）；`false`＝排牙模型的結果原樣 |
| `push_overlaps` | align | `true`、`false` | `true` | 收縫時也把重疊的鄰牙推開：兩顎一起算，每顆牙沿牙弓、往唇／頰側各最多多移 0.5 mm；這樣還剩超過 0.5 mm 重疊的那一顎，放寬到各 3 mm。`false`＝只收縫（2026-12-02 以前的做法）。`close_gaps` 是 `false` 時沒有作用。見〈推開重疊 `push_overlaps`〉 |
| `fixed_teeth` | align | FDI 牙位（11–48）的 list | `[]`（不固定） | 這幾顆牙排牙時不動：不旋轉、不平移，矩陣是單位矩陣；其他牙照常排。例：`[16, 26, 36, 46]`。見〈固定牙齒 `fixed_teeth`〉 |
| `occlusal_up` | align | 三個數字的 list `[x, y, z]` | 不給（服務從牙冠算） | 兩顎的「上」：從下顎牙指向上顎牙（咬合方向），在你送來的口掃的座標系。要和 `occlusal_forward` 一起給。見〈座標系 `occlusal_up`、`occlusal_forward`〉 |
| `occlusal_forward` | align | 三個數字的 list `[x, y, z]` | 不給 | 兩顎的「前」：往門牙的方向，同上的座標系 |
| `arranged` | align | `true`、`false` | `false` | 也回傳排好的網格（`arranged/<顎>/<FDI>.*`）。它們就是矩陣套在牙上，多半不需要 |
| `mesh_format` | — | `tri`、`ply`、`stl` | `tri` | 這筆 job 寫出的網格格式（整顆牙、排好的網格）；你送來的檔案照原樣回傳 |

### 分牙和牙根的方法

三種分牙都能接後面的生成和排牙；標記的格式、結果包都一樣。不送 `seg`、`root` 就是原來的做法。

| `seg` | 做法 | 分牙時間（嘉義／台中，兩顎） |
|---|---|---|
| `ssm`（預設） | tooth_ssm 自己的分牙 | 約 15–19 秒／20–37 秒 |
| `tsegnet` | 公司的 AI 牙冠分離；結果和 `mode: segment` 相同 | 約 2–3 秒 |
| `toothroot` | ToothRoot 的分牙 | 約 2–4 秒 |

- 三步一次做完（2026-12-23，正式站、嘉義，3 個去識別化案例）：`tsegnet` 全程 22–29 秒，`ssm` 在同一台約 35–43 秒。剛開機的雲端主機第一次用 `tsegnet`、`toothroot` 時，分牙要 20–30 秒。
- `tsegnet`、`toothroot` 直接標你送來的檔案，不會刪碎片，也不會對調上下顎：AI 認為放錯時 `issues` 有 `input.jaw_mismatch`，照你說的上下顎做。編號接近兩種可能時有 `seg.number_unsure`，請給人看。
- 同一份口掃在同一台主機上每次相同；換一台主機，牙號相同，牙齒邊界約 0.1–3% 的面可能不同。
- `root: toothroot`（**目前只在測試站**；正式站回 422 `not available on this site yet`）：牙冠和牙根整顆由 ToothRoot 做，每顆約 3 萬面、封閉，長度約 20 mm（`virtual` 約 12 mm），兩顎約 9–15 秒。三種分牙和你改過的 `labels` 都能接。
  - 不能和 `res`、`crown`、`root_fix`、`fast_roots`、`regenerate` 一起送（422 `conflicting_params`）。
  - 長不出來的牙不在結果包裡，`issues` 有 `gen.failed` 說明原因；其他牙照常排。
  - 長牙根是 AI 猜的，口掃看不到牙根：不能當作真正的牙根位置。
- 原本用舊 TSegNet Server（pscp、TCP 8081、`.pts`）的程式要改接 `tsegnet`：見同一個視窗的「舊 TSegNet 改接說明」分頁，有舊編號 0–31 和 FDI 的對照、Python 和 C++ 範例。
- 想先檢查分牙再往下做：先送 `["segment"]`，看過或改過 `labels` 後，用那個結果包（`bundle`）加上改過的 `labels` 送 `["generate", "align"]`。結果和一次送完相同。

## 結果包（zip）

```
manifest.json             第一個檔：API 與程式版本、參數、每個檔的種類／顎／牙位／sha256、服務對口掃做了什麼
scan/<顎>.<副檔名>         你送來的口掃，逐位元組原樣
labels/<顎>.trimp         分牙標記，面的順序同 scan/<顎>
teeth/<顎>/<FDI>.tri      整顆牙（含牙根）
teeth/axes.json           牙軸（做了分牙或生成時；只做排牙時沿用輸入包裡的）
plan.json                 排牙：每顆移動的牙一個 4×4 矩陣、排牙前後的 ABO
arranged/<顎>/<FDI>.tri   排好的網格（只在 arranged=true）
internal/<顎>.tri         只在服務移動過那一顎時才有，見下
```

- **座標系**：所有網格、矩陣、牙軸都在你送來的那份口掃的座標系。labels 照你那份口掃的面順序。
- 分牙前服務會做兩件事，都不改你的檔案：
  - 清掉漂浮的碎片：碎片的面在 labels 裡是 254，不會被刪掉。
  - 兩顎朝同一方向時，把上顎轉到咬合位置：轉動記在 `manifest.json` 的 `jaws.<顎>.scan.pose`（16 個數，上傳 → 內部），結果都已經轉回你的座標系。`internal/<顎>.tri` 是服務實際計算用的那份，面和 `scan/<顎>` 一一對應。
- 每個結果包都是完整的：這筆 job 沿用的東西（例如 c 用的口掃和標記）會原樣放進去，所以結果包可以直接當下一筆的 `bundle`。

### plan.json

```json
{"format": "toothssm-plan", "version": 1, "units": "mm", "frame": "scan",
 "jaws": {"upper": {"moved": "teeth",
                    "teeth": [{"fdi": 11, "matrix": [16 個數], "rot_deg": 3.2, "trans_mm": 1.1},
                              {"fdi": 16, "matrix": [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
                               "rot_deg": 0.0, "trans_mm": 0.0, "fixed": true}],
                    "kept": [18, 28],
                    "fixed": [16],
                    "close_gaps": {"applied": true, "measured_on": "teeth", "pushed_apart": true,
                                   "slide_mm": {"11": 0.05, "21": 0.12}, "slide_max_mm": 0.24,
                                   "out_mm": {"11": 0.08, "21": -0.03}, "move_max_mm": 0.41, "move_limit_mm": 0.5,
                                   "gaps_over_0.05mm": {"model": 3, "after": 0},
                                   "overlaps_over_0.1mm": {"model": 6, "after": 4},
                                   "overlaps_over_0.3mm": {"model": 3, "after": 0},
                                   "overlaps_over_0.5mm": {"model": 1, "after": 0}, "deep_overlaps": [],
                                   "contacts": {"11-21": {"before": -0.08, "model": 0.18, "after": -0.05, "closed": true}}}},
          "lower": {}},
 "abo": {"before": {"TOTAL": 70, "RA": 15}, "after": {"TOTAL": 65, "RA": 15}, "ra_teeth": 24, "note": ""}}
```

- `matrix`：16 個數，列優先（row-major）的 4×4 齊次矩陣，在 `scan/<顎>` 的座標系：排好的位置 = M × [x, y, z, 1]ᵀ。對那顆牙的任何一點都適用：口掃上的牙冠、整顆牙都一樣。
- `kept`：沒有預測的牙（第三大臼齒），留在原位。`moved` 是 `teeth`（有整顆牙）或 `crowns`（只有牙冠）。
- `fixed`：這顎被 `fixed_teeth` 固定的牙（沒有固定時是 `[]`）。那幾顆在 `teeth` 裡的列多一個 `"fixed": true`，矩陣是單位矩陣。見下面〈固定牙齒 `fixed_teeth`〉。
- `close_gaps`：排牙後收縫、推開重疊做了什麼，見下面〈收縫 `close_gaps`〉、〈推開重疊 `push_overlaps`〉。
- ABO 是扣分，越低越好，用來比較排牙，不是 ABO 的及格標準。RA 只算有整顆牙的牙；完全沒有整顆牙時，RA 和 TOTAL 是 null。
- 同一份輸入重跑，矩陣會差到約 0.015 mm、0.06°；分牙在少數口掃上每次也會差幾十個面。不同主機（嘉義、台中、雲端）之間，收縫後可能差到約 0.06 mm。要比較兩次結果，請用容許誤差，不要要求完全相同。

#### 收縫 `close_gaps`

- 為什麼要收：排牙模型每顆牙各自預測位置、沒有考慮鄰接，排完多數相鄰牙稍微重疊、少數留一點縫。參數 `close_gaps` 預設開，`false` 就是排牙模型的結果原樣。
- 怎麼收：只沿牙弓平移，不改排牙模型的轉動。**排牙前相距 1 mm 以內**的相鄰牙收到剛好接觸（約重疊 0.05 mm）；排牙前就隔 1 mm 以上的空隙不收，也不會變大。每顆牙最多多移 1 mm，多半在 0.3 mm 以內。平移已經含在 `matrix` 和 ABO 裡。
- 量在哪裡：有整顆牙（`generate` 的結果或 `bundle` 裡的整顆牙）時，量整顆牙露出牙齦的部分；只送牙冠（`crowns`）時量牙冠。只有從口掃切出的牙冠、沒有整顆牙時（例如 `segment`＋`align`）不做：`applied` 是 `false`，`why` 寫原因。
- `measured_on`：`teeth` 或 `crowns`。`slide_mm`：每顆牙多移幾 mm；`slide_max_mm`：最大的那顆。
- `gaps_over_0.05mm`：列入要收的牙對中，縫隙超過 0.05 mm 的對數。`model` 是排牙模型排完，`after` 是收縫後。
- `contacts`：每對相鄰牙的鄰接值，mm，正的是縫隙、負的是重疊。`before` 排牙前、`model` 排牙模型排完、`after` 收縫後。`closed` 是這對有沒有列入要收的牙對，**不代表一定收起來了**，請看 `after`。
- 目前的限制：排牙模型拉開超過約 1.5 mm 的縫收不起來，`after` 會維持原樣。遇到時請告訴我們。
- 某顆整牙不完整（牙齦線以上幾乎沒有東西）時，收縫不算它，`skipped` 列出牙號（沒有這種牙就沒有這個欄位）。程式出錯時 `applied` 是 `false`、`why` 以 `failed:` 開頭，牙齒在排牙模型排的位置。

#### 推開重疊 `push_overlaps`

- 為什麼要推：只收縫時，排牙模型留下的重疊還在（8 個測試案例 174 對相鄰牙，重疊超過 0.3 mm 的有 62 對）。參數 `push_overlaps` 預設開，`false` 就是只收縫。**預計 2027-01-02 前沒有收到問題回報，就拿掉這個參數，一律推開。** 推開後的結果請矯正團隊目視確認，有不對的地方請告訴我們。
- 怎麼推：上下顎一起算。收縫會收的牙對，連重疊的也收到剛好接觸。每顆牙保留排牙模型的轉動，只在咬合面上沿牙弓、往唇／頰側平移，各最多 0.5 mm；某一顎這樣推完還有超過 0.5 mm 的重疊（牙很擠，排牙模型沒留出位置），那一顎就放寬到各最多 3 mm 再算，另一顎不變。下顎牙往外不會比對咬的上顎牙多 0.05 mm 以上（保住覆蓋）。平移已經含在 `matrix` 和 ABO 裡。
- 結果（同 8 個案例，2026-12-28）：重疊超過 0.1／0.3／0.5 mm 的牙對，排牙模型排完是 117／77／49 對，推開後 45／10／1 對（剩的 1 對是分牙把同一顆牙標成兩個牙位）。沒有放寬的案例，比排牙模型多移最多約 0.7 mm。
- **很擠的牙弓推開後會變長，請看移動量是不是能接受。** 8 個案例有 3 個放寬到 3 mm。最擠的一例（12、13 互相插入 3.0 mm，推開後 0.1 mm）：上顎每顆牙多移的中位數 1.6 mm、最多 3.3 mm；和口掃比，門牙往前 1.4 mm、最後一顆大臼齒往後 1.7 mm；ABO7 從 53 變 63，主要是覆蓋（OJ）。要不要改用鄰面去釉、拔牙或擴弓，由醫師決定，程式不會選。
- 推不開或不推的：同一顆牙被分成兩個牙位（排牙前就互相插入超過 1 mm）不拉開，請先修分牙標記；只有一顎時不推開，重疊會留著。
- 什麼時候做：上下顎都量得到時（有整顆牙，或只送牙冠 `crowns`）。只有一顎量得到時，那一顎照舊只收縫，`push_why` 寫原因；只從口掃切出牙冠、沒有整顆牙時，兩顎都不動（同收縫）。`fixed_teeth` 固定的牙不動，重疊由鄰牙退開（同樣最多 0.5 mm，重疊很深時 3 mm）。
- plan 的欄位（在 `close_gaps` 裡）：`pushed_apart`（有沒有推開）；`out_mm`：每顆牙往外移幾 mm，正的往唇／頰側；`move_max_mm`：比排牙模型多移最多的那顆（沿牙弓加往外）；`move_limit_mm`：這一顎用的上限，0.5 或 3.0（3.0＝有很深的重疊，建議目視確認這一顎）；`overlaps_over_0.1mm`、`0.3mm`、`0.5mm`：重疊超過那個深度的牙對數，`model` 是排牙模型排完，`after` 是推開後；`deep_overlaps`：推開後還重疊超過 0.5 mm 的牙對（例如 `"43-42"`），通常是空的；有的話多半是分牙標錯。`slide_mm`、`contacts` 同收縫。
- 時間：兩顎都量得到時 `align` 每筆多約 0.2 秒（整顆牙）到 0.9 秒（只送牙冠）（嘉義）；雲端約多 1–3 秒。有很深的重疊時再多約 1–1.5 秒。
- 同一份輸入重跑，推開後的位置會差到約 0.05 mm。

#### 固定牙齒 `fixed_teeth`

- 用途：植體、牙橋、不治療的牙等，排牙時要留在原位的牙。例：`"params": {"steps": ["align"], "fixed_teeth": [16, 26]}`。
- 固定的牙完全不動：不旋轉、不平移（`matrix` 是單位矩陣，`rot_deg`、`trans_mm` 是 0）。
- 可以固定任意幾顆、任意牙位，兩顎都可以。輸入裡沒有的牙會略過，`warnings` 寫 `fixed_teeth: 16 not in either jaw, skipped`。第三大臼齒本來就不動（`kept`）。
- 其他牙照常由排牙模型排。收縫時固定的牙不滑動，相鄰的牙往它靠、收到剛好接觸；兩顆都固定的牙對不動。收縫只在有整顆牙或只送牙冠時做（見上一節）；只從口掃切出牙冠、沒有整顆牙時，固定的牙只是放回原位。
- 限制：
  - 排牙模型本身不會繞著固定的牙排，其他牙的位置和不固定時幾乎一樣，只有固定牙的鄰牙因收縫多移一點（多半 0.3 mm 以內）。
  - 固定牙和鄰牙之間的重疊：`push_overlaps` 開時由鄰牙退開（最多 0.5 mm，重疊很深時 3 mm），關時不推開。排牙前就有的大空隙（超過 1 mm）不會被補起來。
  - 固定越多，ABO 越高：固定的牙本身的歪斜不會被修。
- 不是 11–48 的整數，或不是 list（例如 `19`、`51`、`"all"`、單一個數字），整筆 job 不做：`input_rejected`，`message` 開頭是 `invalid_params`。
- 時間：和不固定一樣。

### 牙軸 teeth/axes.json

2026-12-16 起，牙軸從**分好的牙冠**算（不再從生成的牙根算），所以：

- **只做分牙（a）就有牙軸**，不用等生成（約 16 秒）。有分牙或生成的 job 都會給；生成給的和分牙給的相同。
- 拿 a 的結果包再做排牙（c），牙軸照樣帶在結果包裡。只送分開的牙冠（`crowns`）排牙沒有牙軸。
- 生成時，牙齦線的切法和虛擬牙根（`root=virtual`）也沿這個牙軸，整顆牙的牙根和 `axes.json` 方向一致。
- 和技師在 CBCT 上的真實牙軸比，平均差約 8°（舊的、從生成牙根算的約 13°）。每筆 job（兩顎）多花約 0.3 秒。
- `regenerate` 時，沒重做的牙的牙軸和上一筆**逐位元組相同**。

座標系是你送來的口掃，單位 mm。每顆牙的欄位在下面，另外有：

| 欄位 | 說明 |
|---|---|
| `source` | `crown`：從牙冠算的。舊的結果包（12-16 以前）沒有這個欄位或不是 `crown`；`regenerate` 沿用舊包的牙軸時是 `mixed` |
| `model` | 算牙軸的模型版本，例如 `crown_axis v1 (2026-12-15)` |

每顆牙（`teeth` 裡以 FDI 為鍵）：`origin` 牙冠中心；`z` 從牙根指向牙冠的單位向量（牙軸）；`y` 朝牙弓外側；`x`＝`y`×`z`；`apex` 估計的根尖（`origin` 沿 −`z` 走該牙種的牙根中位長度，只是估計）；`matrix` 4×4（列優先），牙齒座標系 → 口掃座標系。

## 分牙標記檔 `.trimp`

TRIMP v1（TRI Mark Per-face；v1 是檔案格式的版本，和 API 的版本無關）。每個面一個 byte，照 `scan/<顎>` 的面順序：`0`＝牙齦、`11`–`48`＝那顆牙的 FDI、`254`＝不屬於任何部分。檔案是 32 byte 的檔頭、標記資料、（選用的）延伸區塊，little-endian：

| 位移 | 大小 | 欄位 | 內容 |
|---|---|---|---|
| 0 | 4 | magic | `TRMP` |
| 4 | 1 | version | `1`；不認得的版本要拒絕 |
| 5 | 1 | element | `0`＝每個面一個標記（結果包都是 0）、`1`＝每個頂點一個 |
| 6 | 1 | jaw | `0`＝未指定、`1`＝上顎、`2`＝下顎 |
| 7 | 1 | codec | `0`＝不壓縮、`1`＝zlib（RFC 1950，zlib 的 `uncompress` 直接解） |
| 8 | 4 | count | `uint32`，標記數＝口掃的面數 |
| 12 | 8 | fingerprint | 口掃的指紋（見下） |
| 20 | 4 | payload_len | `uint32`，標記資料（壓縮後）的 byte 數 |
| 24 | 4 | crc32 | `uint32`，解壓後 `count` 個標記的 CRC-32（zlib 的 `crc32`） |
| 28 | 4 | reserved | `0` |
| 32 | payload_len | payload | 標記資料 |
| … | | chunks | 到檔尾為止：4 個 ASCII 字元的 tag、`uint32` 長度、資料。目前沒有定義任何區塊；讀取時跳過不認得的 |

- **指紋**：把口掃每個面的三個角點座標（`float32`，依面的順序，角點照面裡存的順序，每個面 36 byte）接起來算 SHA-256，取前 8 byte。`-0.0` 當成 `+0.0`。讀取時用手上的口掃算一次，面數或指紋對不上就不要用：表示標記屬於另一份口掃，或口掃被重新匯出、面的順序變了。
- 口掃被移動、減面、重新排序後指紋就會變：標記只屬於產生它的那一份口掃。
- 改標記後寫回：改標記資料裡的值，重算 CRC-32、重新 zlib 壓縮、更新 `payload_len`；`count` 和 `fingerprint` 不變（同一份口掃）。
- `.tri` V1（整顆牙、排好的網格用的格式，口掃也可以用它上傳）：little-endian，`uint32` 頂點數 V、`uint32` 面數 F、`float32[V][3]` 頂點座標（mm）、`uint32[F][3]` 每個面的三個頂點索引（從 0 開始）。
- C++ 讀取範例：[trimp_read.cpp](/docs/toothssm/trimp_read.cpp)，只需要 zlib。讀 `.tri` 口掃和它的 `.trimp`、檢查面數和指紋、印出每個標記有幾個面，也可以把一顆牙的面輸出成 OBJ：

```bash
g++ -std=c++17 -O2 trimp_read.cpp -lz -o trimp_read
./trimp_read scan/upper.tri labels/upper.trimp tooth_11.obj 11
```

## 狀態（`GET /v2/jobs/{id}`）

| 欄位 | 說明 |
|---|---|
| `status` | `queued`、`running`、`succeeded`、`failed`、`cancelled` |
| `where`、`attempts` | 在哪台做、做了幾次（換台重做時是 2） |
| `progress` | 跑的時候：`step`（目前的步驟）、`step_elapsed_s`、生成時的 `teeth_done`／`teeth_total`、`waiting_for`（在等主機上的其他工作） |
| `predicted_finish_s` | 預估還要幾秒 |
| `timings` | `queued_s`（排隊）、`run_s`、`total_s`（建 job 到做完） |
| `summary` | 做完時：`manifest`（`jaws` 裡只有這筆 job 做的顎）、`labels`（每顎一個 base64 的 TRIMP）、`plan`、`axes`、`issues`、`warnings`、`steps_s`（每步秒數） |
| `result_url`、`result_bytes`、`result_sha256` | 結果包 |
| `warnings` | 例如 summary 太大沒放（上限 1 MB；結果包裡有同樣的東西） |
| `error` | 失敗時：`code`、`message` |

- `summary.labels` 的大小看口掃的面順序：面依空間排好的口掃一顎約 8 KB，面順序亂的一顎 50–110 KB。
- `issues` 是分牙、生成、排牙的問題清單，見〈問題回報 `issues`〉。有問題 job 也不會停。

## 問題回報 `issues`

`summary.issues` 列出服務自己檢查到的問題。發現問題時 job 不會停下來，會照常做完；要怎麼顯示、要不要擋下這筆結果，由呼叫端決定。job 失敗時，前面步驟檢查到的問題寫在 `error.message` 最後（「先前的檢查：…」）。

每一筆的欄位：

| 欄位 | 內容 |
|---|---|
| `code` | 固定的英文代碼（見下表），程式用它判斷 |
| `level` | `error`：幾乎確定有錯；`warning`：可能有錯，請看一下；`info`：提醒，不一定是錯 |
| `stage` | `segment`、`generate` 或 `align` |
| `jaw` | `upper`、`lower`；和兩顎都有關時是 null |
| `teeth` | 相關的 FDI 牙位（服務標的號碼） |
| `message` | 中文說明，可以直接顯示 |
| `details` | 數字依據（寬度、高度、重疊體積……），各代碼不同 |

```json
{"code": "seg.merged", "level": "error", "stage": "segment", "jaw": "upper", "teeth": [25, 26],
 "message": "26 寬 21.2 mm，約一般 26 的 1.8 倍，像兩顆牙被分成同一顆（25 沒有分到）",
 "details": {"width_mm": 21.2, "typical_mm": 11.7}}
```

| `code` | `level` | 意思 |
|---|---|---|
| `seg.merged` | error | 這顆的寬度像兩顆牙：兩顆牙冠被分成同一個號碼。`teeth` 是這顆和沒分到的鄰牙 |
| `seg.number` | error 或 warning | 依牙寬和牙弓上的順序，這幾顆的號碼比較像另一組；`details.suggested` 是建議的號碼。最常見的是缺牙（例如拔掉的 15）時沒有跳號 |
| `seg.number_unsure` | warning | `tsegnet`、`toothroot`：編號接近兩種可能，請給人看 |
| `seg.order` | error | 號碼順序和牙弓上的位置不一致 |
| `seg.boundary_on_crown` | error | 相鄰兩顆的分界線越過牙冠的咬合面：一顆牙被切成兩半，或一顆長到鄰牙上 |
| `seg.unlabelled_tooth` | warning | 兩顆之間有空隙，但那裡和牙冠差不多高：可能有一顆牙沒分到 |
| `seg.pieces` | warning | 同一個號碼分成好幾塊 |
| `seg.small` | warning | 牙冠太小，可能是碎片 |
| `seg.few_teeth` | warning | 一顎分到的牙少於 6 顆 |
| `seg.space` | info | 兩顆之間有一顆牙大小的空隙（缺牙或拔牙的空間） |
| `input.not_in_bite` | warning | 兩顎的咬合方向不平行 |
| `input.jaws_reposed` | info | 兩顎朝同一邊，上顎已擺到估計的咬合位置 |
| `input.jaw_mismatch` | warning | `tsegnet`、`toothroot`：上下顎可能放反 |
| `seg.engulfed` | error | 生成的牙長到鄰牙的位置，已用鄰牙切開，多半是分牙錯。`stage` 是 `generate` |
| `gen.failed` | error | 有牙冠，但沒有生成整顆牙；`details.why` 是原因 |
| `gen.crown_not_fitted` | warning | `crown=fit` 或 `exact`：這顆的牙冠沒能貼到口掃上 |
| `gen.generated_root` | info | `root=virtual`：做不出虛擬牙根，改接 AI 生成的牙根 |
| `gen.overlap_left` | warning | 推開鄰牙後仍有重疊 |
| `align.one_jaw` | info | 只有一顎，排牙沒有考慮咬合 |
| `align.frame_differs` | warning | 給的座標系和牙冠算的差超過 15° |
| `align.tooth_not_measured` | warning | 某顆整牙不完整，收縫時沒算它 |
| `align.gaps_failed` | warning | 這次沒有收縫，牙齒在排牙模型排的位置 |

- 之後可能會增加新的代碼。遇到不認得的代碼，請照它的 `level` 處理、顯示 `message`。
- **看不出來的錯**：寬度差不多的牙互相標錯（47／48、16／17、下顎門牙 31／32、上顎 12／13、14／15）；牙弓最後面那顆臼齒整顆沒分到；31 和 41 左右對調；留存的乳臼齒會被當成號碼錯，以 `seg.number` 的 warning 回報。

## 錯誤

建 job 時（HTTP 回應）：

| HTTP | `error.code` | 原因 |
|---|---|---|
| 400、422 | `invalid_request` | JSON 格式、欄位錯；`steps` 不是非空的 list；`job:<id>` 找不到、不是你的、不是 v2、還沒做完 |
| 409 | `conflict` | 這個 `job_id` 在分派器上剛好不能用（很少見），換一個 `job_id` 再送 |
| 503 | `no_capacity` | 現在沒有能做的主機（`Retry-After: 30`） |

job 失敗（`status` 是 `failed`）：

| `error.code` | 原因 | 要不要重送 |
|---|---|---|
| `input_rejected` | 主機拒絕輸入或參數；`message` 開頭是服務的錯誤碼和中文說明（下表） | 改了再送 |
| `input_fetch_failed` | 主機抓不到輸入網址（多半是過期） | 重新上傳再送 |
| `host_failed` | 主機出錯，已自動換一台重做一次，還是失敗 | 稍後再送 |
| `deadline_exceeded` | 超過建 job 時給的 `deadline_s` | — |

服務的錯誤碼（出現在 `input_rejected` 的 `message`）：`unknown_input`（沒有這個輸入名稱）、`missing_input`（缺哪些輸入；一顎的口掃配另一顎的 labels 也是）、`input_not_used`、`duplicate_input`（`crowns` 和口掃、labels、`bundle` 一起送）、`param_not_used`、`conflicting_params`（例如 `root=none` 又要排牙、`occlusal_up` 和 `occlusal_forward` 只給一個、`regenerate` 和 `segment` 一起送）、`invalid_params`（例如 `occlusal_up` 和 `occlusal_forward` 差不到 45°）、`invalid_input`（檔案讀不了，或標記和口掃對不上），以及某一步算失敗時的這幾個：

下面的表 2026-12-24 起正式站也有（2026-12-23 起在測試站）。之前這些情況一律是 `step_failed` 加英文（例如 `align refused: …`、`73_align.py exited with 1`），收縫出錯時整筆失敗。

| 服務的錯誤碼 | 意思 | 怎麼辦 |
|---|---|---|
| `no_teeth` | 某一顎的口掃分不出牙齒，或那一顎沒有牙冠可以排 | 確認上下顎的檔案沒有送錯、口掃是完整的 |
| `too_few_teeth` | 排牙要靠下顎（只送一顎時就是那一顎）定方向，至少要 4 顆牙；訊息會寫分到哪幾顆 | 檢查口掃，或改分牙後從 `generate` 再送 |
| `frame_refused` | 定不出咬合面、前後或左右：缺前牙或後牙、牙號左右相反、`occlusal_up`／`occlusal_forward` 指反、封閉的牙冠沒有咬合 | 照訊息改 |
| `align_failed`、`step_failed` | 排牙（或其他步驟）的程式出錯 | 先看訊息最後的「先前的檢查」：多半是某顆牙分錯，改好再送；看不出來就把單號給我們 |

`message` 的樣子：`too_few_teeth: 下顎只分到 3 顆牙（36、37、46），至少要 4 顆才能排牙。請檢查下顎的口掃，或修正分牙後再送（align refused: …） (step align)`。前面的步驟檢查出問題時，後面會接「。先前的檢查：下顎 46 寬約 1.6 倍，像兩顆牙被分成同一顆」。括號裡的英文是給我們查原因用的，不要拿來判斷；要用程式分類請看開頭的錯誤碼，沒看過的錯誤碼當成 `step_failed`。

收縫（`close_gaps`）出問題不會讓 job 失敗：job 照樣 `succeeded`，`issues` 會有 `align.tooth_not_measured`（某顆整牙不完整，收縫時沒算它；`plan.json` 的 `close_gaps.skipped` 有牙號）或 `align.gaps_failed`（這次沒有收縫，牙齒在排牙模型排的位置）。

## 時間

2026-12-23 換版後的實測：去識別化的全口案例、兩顎、一次一筆。每一步的主機計算時間（秒）：

| 步驟 | 嘉義 | 台中 |
|---|---|---|
| `segment`，`ssm`（預設） | 15–18 | 20–41（同一張卡上別的工作多時較慢） |
| `segment`，`tsegnet` | 約 2–3 | 約 2–4 |
| `segment`，`toothroot` | 約 2–4 | 約 3–4 |
| `generate`，`virtual`（預設） | 15–21 | 18–31 |
| `align` | 2.2–3.1 | 2.7–8（剛開始用時最慢約 15） |

- 要做的步驟加起來，再加 1.5–3 秒（準備、打包、S3 傳檔），就是全程。
- 三步一次做完的全程：嘉義用 `ssm` 約 35–43 秒、用 `tsegnet` 約 22–29 秒；台中用 `ssm` 約 45–62 秒。
- 結果包：只有分牙、排牙時約 9–17 MB（和口掃大小有關），有整顆牙時約 13–25 MB。
- 全程＝`POST /v2/jobs` 到狀態變成 `succeeded`，不含上傳口掃、下載結果包。
- 只送牙冠（`crowns`；一個案例的牙冠，兩顎 24 顆、3.2 MB 的 zip；11-11 傍晚經 eztest 送一筆）：全程約 8.6 秒，其中服務計算 6.8 秒；上傳 zip 1.5 秒，結果包 3.3 MB。
- 2026-11-23 起排牙多了收縫：有整顆牙或只送牙冠時，`align` 每筆多約 0.6 秒（嘉義；台中約 1 秒）。2026-12-02 起預設推開重疊，再多約 0.2–0.9 秒（見〈推開重疊〉）。上表已經包含。
- 只有一顎（2026-12-02 量的，在 12-23 加速之前，現在會更短；另一個去識別化案例的下顎，一次一筆）：派到嘉義時，只送下顎牙冠全程 8.7 秒、三步 63.3 秒（分牙 22.3、生成 33.5、排牙 5.6）、用它的結果包只排牙 7.0 秒；主機都忙、派到雲端時是 29.8 秒（雲端剛開機）、114.1 秒、12.8 秒。同一個案例兩顎三步派到嘉義 88.0 秒，和換版前一樣。
- 從台灣上傳兩顎（2.5 MB）約 2 秒，下載結果包 0.8–1.3 秒；實際看你們的網路。
- 同時有別的單、或嘉義的卡在忙時要排隊；`predicted_finish_s` 是分派器的預估。

## 從 v1 換到 v2

v1（`/toothssm/v1/…`）2026-12-24 停用。還有舊程式的話，照這張表改：

| v1 | v2 |
|---|---|
| `POST /v1/jobs`（預設一路做到排牙） | `steps: ["segment", "generate", "align"]` |
| `until=segment` | `["segment"]` |
| `until=generate` | `["segment", "generate"]` |
| `start=generate`＋`teeth` zip | `["generate"]`＋`bundle` |
| `start=align`＋`teeth` zip（要牙冠和整顆牙） | `["align"]`＋`bundle` 或口掃＋labels（整顆牙可以不給） |
| （沒有） | `["segment", "align"]`：分牙後直接排牙，約 21 秒 |
| `/run` 換參數重跑、`/run` 加 `labels_upper`／`labels_lower` | 新的 job，`inputs` 用 `job:<id>` |
| 精簡包 `contents=slim` | 結果包；v1 的精簡包也能當 v2 的 `bundle` |
| `result/tooth_axes.json` | `teeth/axes.json` |
| `aligned_transforms_world.json` | `plan.json` |
| 合併、上色的整顎網格 | 不提供 |
| 主機的網址，自己備援 | 一個網址，分派器挑台、自動換台 |

## 範例（Python 標準函式庫）

```python
import json, os, time, urllib.request

B = "https://test-ai.inteware.com.tw"
H = {"CF-Access-Client-Id": os.environ["DISPATCHER_CF_ID"],
     "CF-Access-Client-Secret": os.environ["DISPATCHER_CF_SECRET"],
     "User-Agent": "ortho-team-test/1.0", "Content-Type": "application/json"}


def call(method, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(B + path, data=data, headers=H, method=method)
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read() or b"null")


def upload(path):
    u = call("POST", "/v2/uploads", {"filename": os.path.basename(path)})
    with open(path, "rb") as fh:          # S3 的簽名網址：不帶 Cloudflare 的 header
        req = urllib.request.Request(u["put_url"], data=fh.read(), method="PUT",
                                     headers={"User-Agent": H["User-Agent"]})
    urllib.request.urlopen(req, timeout=300).close()
    return u["get_url"]


def run(steps, inputs, **params):
    job = call("POST", "/v2/jobs", {"service": "toothssm", "inputs": inputs,
                                    "params": {"steps": steps, **params}})
    while True:
        s = call("GET", f"/v2/jobs/{job['id']}?wait=20")
        if s["status"] in ("succeeded", "failed", "cancelled"):
            return s


scans = {"upper.scan": upload("upper.stl.gz"), "lower.scan": upload("lower.stl.gz")}
a = run(["segment"], scans)                          # 分牙
assert a["status"] == "succeeded", a.get("error")
c = run(["align"], {"bundle": "job:" + a["id"]})     # 用分牙結果直接排牙
plan = c["summary"]["plan"]                          # 每顆牙的矩陣、ABO
urllib.request.urlretrieve(c["result_url"], "result.zip")
call("DELETE", f"/v2/jobs/{a['id']}")
call("DELETE", f"/v2/jobs/{c['id']}")
```

只送分開的牙冠（接上面的 `call`、`upload`、`run`）：

```python
import zipfile

with zipfile.ZipFile("crowns.zip", "w", zipfile.ZIP_DEFLATED) as z:
    for fdi, path in my_crowns.items():           # {11: "out/11.stl", ..., 47: "out/47.stl"}：兩顎每顆牙一個檔
        z.write(path, f"{fdi}.stl")                    # zip 裡的檔名就是牙位
c = run(["align"], {"crowns": upload("crowns.zip")})
assert c["status"] == "succeeded", c.get("error")
plan = c["summary"]["plan"]                            # 矩陣在你們牙冠的座標系
call("DELETE", f"/v2/jobs/{c['id']}")
```

只有一顎（接上面的 `call`、`upload`、`run`）：

```python
a = run(["segment", "generate", "align"], {"lower.scan": upload("lower.stl.gz")})   # 只送下顎，上顎什麼都不送
assert a["status"] == "succeeded", a.get("error")
print(list(a["summary"]["manifest"]["jaws"]))           # ['lower']
print(a["summary"]["plan"]["frame_check"])              # 服務這次用的座標系（up、forward）
c = run(["align"], {"bundle": "job:" + a["id"]},        # 用你們軟體的方向再排一次（下顎口掃的座標）
        occlusal_up=[0, 0, 1], occlusal_forward=[0, 1, 0])
call("DELETE", f"/v2/jobs/{a['id']}")
call("DELETE", f"/v2/jobs/{c['id']}")
```
