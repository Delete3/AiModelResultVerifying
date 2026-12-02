# 牙冠設計 API 串接說明

文件版本：2026-12-02 晚上（改寫成以新寫法為主：最前面加「改接清單」、使用流程與範例改用 `mode`、上下顎不用先標、一筆多顆；補上 `auto_orient=false` 兩顎要用同一個旋轉、帶座標的參數也要在轉過的座標，`inputs.scans` 不能和 `margin_pts`、`stump_url` 一起送，一筆多顆時 `all_tooth_numbers` 要自己填。API 本身沒有改）。之前：2026-12-02（支台齒照 QC 修整：齦下深度、尖端圓角、前牙舌側補直、修平順、肩台帶，資料庫支台齒的高度從牙冠定，見「無支台齒與支台齒」；`mode`、一筆多顆、不給齒位由 AI 判、口掃 AI、`auto_orient=false`、指出上下顎檔案放反，兩站都有；margin AI 換新模型，見「更新內容」）。之前：2026-11-18 傍晚（PEEK abut 的外壁下緣也整理成一圈）；2026-11-18 下午（支台齒 `mode=stump`：預設多回牙冠外壁、`outputs` 選要哪些檔、收掃描桿的位置與軸向、送回改過的支台齒重做外壁（`stump_shape=supplied`）、回報外壁厚度；外壁下緣整理成一圈）；2026-11-18 呼叫方式改以 **AI 分派器**為主，直連主機的方式移到最後一節「直連主機（舊方式）」；2026-11-18 補上支台齒 `mode=stump` 與無支台齒的 `stump_shape`；2026-11-17 台中也有 `crown_model=heygears`、`occlusal_detail`；2026-11-11 `crown_model=heygears` 換成新版模型，`occlusal_detail=1` 改上 HeyGears 咬合面紋路，舊版暫時保留為 `heygears_v1`；2026-11-04 貼合鄰牙不再留下折痕、新增 `occlusal_detail`；2026-11-03 新增 `crown_model=heygears`。每次 API 更新的內容，見同一處的「更新內容」（changelog.md）。

上傳一組上下顎口掃和要做牙冠的牙位（FDI），服務會自動擺正口掃、預測 margin（也可以用你畫好的 margin）、生成牙冠，最後回傳一個 zip。還沒有支台齒的位置（例如植體）也能做牙冠外壁（`no_abutment`），或做支台齒加上面的牙冠外壁（`mode=stump`），也能送回你們改過的支台齒重做牙冠外壁，見「無支台齒與支台齒」。

**請呼叫 AI 分派器 `https://ai.inteware.com.tw`。** 分派器把每個 job 交給有空的主機：嘉義（RTX 5090）或台中（RTX 5080）；兩台都忙到讓 job 明顯變慢時，再開雲端 GPU（Modal）一起做。你只要記一個網址，排隊、換台、出錯重做都由分派器處理。兩台主機和雲端跑的是同一版程式與模型。

直連主機的網址（`https://ezai2.inteware.com.tw/pipeline`、`https://ezai.inteware.com.tw/pipeline`）在現有呼叫端改接完成以前照常開著、行為不變，但之後只給內部用；**新的串接請不要再用**。

**新的串接、正在改接的呼叫端，請照下一節的「改接清單」做。** 2026-12-02 以前的寫法（`service: crown`＋`params.mode`、一顆一筆、先標好上下顎）照收、結果不變，但用不到下面這些新功能。

## 改接清單（2026-12-02 起）

每一項都寫了怎麼確認接好了，請在測試站（`https://test-ai.inteware.com.tw`）逐項確認。

| # | 以前 | 請改成 | 怎麼確認接好了 |
|---|---|---|---|
| 1 | `service: crown`＋`params.mode`（`full`、`margin_only`、`margin_override`、`stump`） | 最上層的 `mode`：`margin`、`crown`、`stump`；不送 `service`、`params.mode`（見「`mode`：指定要做到哪一步」） | 回應有 `mode` 欄位 |
| 2 | 使用者先標好哪個檔是上顎、哪個是下顎 | 兩份口掃放進 `inputs.scans`（不分上下、順序不限），AI 判上下顎。之後要帶 margin 的 job 照 AI 的答案填 `upper_stl_url`、`lower_stl_url`（見「上下顎不用先標」） | `result.scans[].arch_source`（或 `crowns.json` 的 `arch[].arch_source`）是 `model` |
| 3 | 擺正：每顎送一筆 `service: jaw`、自己給 `is_upper`，再自己平均兩個四元數 | 一筆 `mode: orient`（或連齒位一起的 `mode: sites`），兩份口掃、不用說上下；`result.pair.rotation` 就是兩顎共用的旋轉（見「口掃 AI」） | `result.pair.rotation` 和你們以前自己平均的四元數只差浮點誤差（`q` 和 `-q` 是同一個旋轉） |
| 4 | 口掃已經轉到擺正座標，pipeline 還是再擺正一次 | `params.auto_orient: false`，跳過擺正，每顆省 0.2–0.5 秒。**兩顎要用同一個旋轉**，帶座標的參數也要在轉過的座標（見「口掃已經擺正」） | 結果 `manifest.json` 的 `orient.source` 是 `input`、`alignment.json` 是單位矩陣 |
| 5 | 同一個病例好幾顆牙冠，每顆一筆 | 沒有 margin 的牙一筆送：`params.fdi: ["25", "26"]`，`all_tooth_numbers` 照舊填。帶你們 margin 的牙、PEEK abut、支台齒仍然一顆一筆（見「一筆多顆、不給齒位」） | `crowns.json` 每顆一列；結果 zip 每顆在 `crowns/<fdi>/` |
| 6 | 結果 zip 只讀最上層的 `crown.ply`、`margin.json`… | 多顆、不給齒位、用 `inputs.scans` 的 job，zip 改成 `crowns/<fdi>/…`＋`crowns.json`，解析程式要分兩種 | 用一筆兩顆的 job 測：兩顆都讀得到 |
| 7 | 齒位全部由人填 | 可以先送 `mode: sites`（約 1 秒），拿 AI 建議的齒位與產品（牙冠、植體、橋體）預先填好，**讓人確認後**再送（見「AI 判的齒位要先讓人確認」） | 畫面上有確認這一步；`auto_accept` 目前一律 `false` |
| 8 | 上下顎檔案放反沒有提醒 | 讀 `warnings`：`arch_swapped` 時提醒使用者確認上下顎（見「口掃 AI」） | 測試站把上下顎網址對調送一筆 `mode: orient`，畫面跳出提醒 |
| 9 | AI 沒把握也照做 | 用到 AI 判斷的 job 送 `params.on_uncertain: stop`：上下顎沒把握時停下、回給人確認 | 沒把握時 `stopped_at` 是 `arch` |
| 10 | 支台齒形狀要自己修 | `mode: stump`（`library`、`cutback`）2026-12-02 起預設就照 QC 修整，不用送參數；要讓技師調齦下深度就送 `gingival_depth_*`（見「無支台齒與支台齒」） | `manifest.json` 有 `stump.finish` |

第 1–3、5、6 項是建議一定要接的；第 4 項只在你們的口掃本來就轉到擺正座標時才有用；第 7–10 項看你們的畫面要不要用。

## 經分派器和直連主機的差別

| | 經分派器（請用這個） | 直連主機（舊方式） |
|---|---|---|
| 網址 | 一個：`https://ai.inteware.com.tw` | 嘉義、台中各一個，要自己決定送哪台 |
| 主機忙或壞掉 | 自動交給另一台；兩台都忙時開雲端 | 回 429／503，要自己換台、重新上傳 |
| 排隊 | 分派器排隊，不會回 429 | 一台最多 100 筆，滿了回 429 |
| 主機出錯 | 自動換一台重做一次 | job 失敗 |
| 口掃 | 用網址交：向分派器要上傳網址，或給你自己 S3 的網址 | 可以直接夾帶在表單裡 |
| 參數 | 全部放在 JSON 的 `params` | 有的是表單欄位、有的是網址參數，放錯會被忽略 |
| 多花的時間 | 每個 job 約 0.3–0.4 秒（結果放上 S3） | — |

## 連線與認證

| 站 | 網址 | 用途 |
|---|---|---|
| 正式站 | `https://ai.inteware.com.tw` | 正式流量 |
| 測試站 | `https://test-ai.inteware.com.tw` | 串接測試。比正式站多一個 `route` 欄位，可以指定嘉義、台中或雲端 |

每個請求都要帶下面三個 header，缺一個就會被 Cloudflare 擋下：

| Header | 值 | 說明 |
|---|---|---|
| `CF-Access-Client-Id` | 你們團隊那把分派器 Service Token 的 Client ID | 每個團隊一把，另外提供，不寫在文件裡。**直連主機用的 token 不能用在分派器** |
| `CF-Access-Client-Secret` | 同一把的 Client Secret | 另外提供；只放在伺服器端，不要放進瀏覽器程式 |
| `User-Agent` | 自訂字串，例如 `yourteam-integration/1.0` | 程式語言預設的 UA（例如 `Python-urllib/3.x`）會被 Cloudflare 直接回 403 error code: 1010 |

- 沒帶憑證和帶錯憑證都回同一個 403 頁面，所以 403 只代表請求有送到 Cloudflare，不代表網址錯。驗證連線請用 `GET /v2/status`，拿到 200 才算通。
- 上傳網址、`result_url` 是 S3 的簽名網址，**不用**帶上面的 header；網址本身就是憑證，不要寫進 log。
- 分派器連不上時 Cloudflare 回 **530**：請當成「連不上」處理（和 502／503／504 一樣），稍後再試。
- Cloudflare 的一個請求最長約 100 秒，所以要用輪詢等結果（`?wait=20` 的長輪詢），不能開著連線等。

## 使用流程

一個病例建議這樣送（完整的程式見「範例程式」）：

1. **放口掃**：`POST /v2/uploads`，body `{"filename": "scan1.tri.gz"}`，回 `put_url`、`get_url`。15 分鐘內把檔案原樣 `PUT` 到 `put_url`，建 job 時給 `get_url`（1 小時內有效，同一個網址可以給好幾筆 job）。兩份口掃各要一組；檔名不用寫上下顎。
2. **判上下顎、擺正、建議齒位**：`POST /v2/jobs`，`{"mode": "sites", "inputs": {"scans": ["<get_url 1>", "<get_url 2>"]}}`，約 1 秒，答案直接在 job 的 `result`（見「口掃 AI」）。在畫面上讓使用者確認上下顎和要做的齒位；有 `arch_swapped` 警告時提醒使用者。只要擺正、不要齒位就用 `mode: orient`（約 0.5 秒）。
3. **建 job 做 margin、牙冠**：`POST /v2/jobs`，照確認過的上下顎填 `upper_stl_url`、`lower_stl_url`。沒有 margin 的牙一筆送：`mode: crown`（只要 margin 用 `mode: margin`），`params.fdi` 帶清單，例如 `["25", "26"]`。用你們的 margin 的牙（例如設計師改過的 margin）、PEEK abut、支台齒一顆一筆：`mode: crown`＋`inputs.margin_pts`，或 `mode: stump`。立刻回 202 與 job 狀態，`id` 是 job id。
4. **等結果**：`GET /v2/jobs/{id}?wait=20`，狀態有變或 20 秒到了就回；一直重複，直到 `status` 是 `succeeded`、`failed` 或 `cancelled`。進行中是 `queued`（排隊）→ `running`。
5. **拿結果**：`succeeded` 時下載 `result_url`（結果 zip）。一顆一筆的 zip 見「結果 zip」；多顆的 zip 每顆在 `crowns/<fdi>/`，見「一筆多顆、不給齒位」。網址 1 小時內有效，過期就再 `GET` 一次狀態拿新的。
6. **刪除**：`DELETE /v2/jobs/{id}`，回 204。口掃是病人資料，用完就刪；沒刪的話，上傳的口掃與結果 24 小時後自動刪除。

第 2 步也可以省掉：第 3 步直接用 `inputs.scans`，由 AI 判上下顎（每筆多約 0.5 秒）。但**帶 margin 的 job 一定要指定上下顎**（`inputs.scans` 不能和 `margin_pts`、`stump_url` 一起送），所以要做 margin 修改的流程，第一筆的答案（`crowns.json` 的 `arch`）請記下來。

口掃：

- **檔名決定格式**：`.stl`、`.ply`、`.obj`、`.tri`（公司格式 V1、V2），都可以再加 `.gz`。其他壓縮（`.zip`、`.zst`）不收。檔名請不要含病人姓名。
- 建議先 gzip（檔名加 `.gz`）或用公司的 `.tri` 格式：同一份口掃的 `.tri.gz` 約只有 STL 的四分之一大。
- 也可以不用 `/v2/uploads`，給你們自己 S3 的簽名網址（主機名稱在 `amazonaws.com` 底下、路徑要有檔名）；請簽 1 小時以上。

其他：

- 同一個病例有好幾顆沒有 margin 的牙，一筆送（`params.fdi` 給清單）；`all_tooth_numbers` 照舊填所有備牙的牙位（幫助 margin 模型分辨），給清單時不會自動帶。帶 margin 的牙一顆一筆，可以同時送。
- **重送是安全的**：同一個 `job_id`、同樣的內容（簽名網址的簽名不算內容）再送，拿到的是同一筆；內容不同就取消舊的、換成新的。
- `job_id` 是每把 Service Token 自己的：別人的 job 查不到（404）。測試站各團隊共用一把 token，`job_id` 請加自己的前綴。

## 端點一覽

| 方法 | 路徑 | 做什麼 | 成功時回傳 |
|---|---|---|---|
| POST | `/v2/uploads` | 要一組上傳網址，body `{"filename": …}` | 200 `{"key", "put_url", "get_url", "expires_in"}` |
| POST | `/v2/jobs` | 建立 job（JSON） | 202，job 狀態 |
| GET | `/v2/jobs/{id}?wait=20` | job 狀態；有變或 `wait` 秒到了才回（最多 25） | 200 |
| DELETE | `/v2/jobs/{id}` | 取消還在跑的 job、刪除做完的結果 | 204 |
| GET | `/v2/status` | 連線檢查、各服務的佇列 | 200 |

## 建立 job

`POST /v2/jobs` 的 JSON：

| 欄位 | 必填 | 說明 |
|---|---|---|
| `mode` | 建議 | `margin`、`crown`、`stump`（做 margin、牙冠、支台齒），或 `arch`、`orient`、`sites`（只跑口掃 AI）。見「`mode`：指定要做到哪一步」 |
| `service` | 否 | 舊寫法：`crown`＋`params.mode`。有 `mode` 時不用送；兩個都沒送＝`crown` |
| `inputs` | 是 | 口掃、margin、支台齒的網址（下表） |
| `params` | 是 | 參數（下表）；`margin`、`crown`、`stump` 通常要有 `fdi` |
| `job_id` | 否 | 你們自己的 id（英數、`_`、`.`、`-`，最多 64 字）；不給就由分派器產生 |
| `deadline_s` | 否 | 這個 job 最多等幾秒（5–3600，預設 330）；超過就 `failed`（`deadline_exceeded`） |
| `route` | 否 | 只有測試站：`auto`（預設）、`95`（嘉義）、`101`（台中）、`cloud`。指定的地方現在不能做就馬上回 503 |

`inputs`：

| 名稱 | 說明 |
|---|---|
| `scans` | 2026-12-02 起。1–2 份口掃網址的 list，**不分上下、順序不限**，由 AI 判上下顎（見「上下顎不用先標」）。和下面的其他名稱**不能一起送**：帶 margin、支台齒的 job 請用 `upper_stl_url`、`lower_stl_url` |
| `upper_stl_url`、`lower_stl_url` | 上、下顎口掃的網址（已經知道上下顎時用）。名稱沿用舊 API：`.tri.gz` 也用這兩個名稱。兩顎都要給，除非 `single_arch=true` |
| `margin_pts` | margin 檔的**文字內容**（≤64 KB），直接放在 JSON 裡，不用另外上傳。`mode: crown` 帶了它就是用你的 margin（以前的 `margin_override`）；`mode: stump` 必填（`stump_shape=supplied` 除外）；`mode: margin` 不能給 |
| `margin_pts_url` | 同上，改用網址（檔名決定格式：`.pts`、`.json`、`.txt`，可加 `.gz`）。和 `margin_pts` 二選一 |
| `stump_url` | 只配 `mode=stump`＋`stump_shape=supplied`：你們的支台齒，齦線以上、沿 margin 開口，**原始口掃的座標**；檔名決定格式（`.stl`、`.ply`、`.obj`、`.tri`，可加 `.gz`）。上一筆 `mode=stump` 結果的 `stump.ply` 就是這種形狀。開口的邊就是 margin，所以不能再給 `margin_pts` |

- margin 要在**你送來的口掃的座標系**（就是結果裡 `margin_original.pts` 的座標）。送 `auto_orient=false` 時就是轉過之後的座標。
- `.pts` 格式：`BEGIN_<FDI>`、每行 `x y z`、`END_<FDI>`；JSON 可以是 `[[x,y,z], …]`，或之前 job 的 `margin.json`。

`params`（**全部放在 `params` 裡**；值可以是字串、數字或 true／false，`true` 和 `"true"` 一樣）：

| 名稱 | 值 | 不帶時 | 說明 |
|---|---|---|---|
| `fdi` | 兩位數 FDI（11–48）；`margin`、`crown` 也可以給清單 `["25", "26"]` 或 `"25,26"` | 不給：AI 判齒位（要兩份口掃） | 要做的牙位，見「一筆多顆、不給齒位」。`stump`、帶 margin 的 job 只能一顆 |
| `mode` | `full`、`margin_only`、`margin_override`、`stump` | `full` | **舊寫法，請改用最上層的 `mode`**（`margin`＝`margin_only`、`crown`＝`full`／帶 margin 時 `margin_override`、`stump`＝`stump`）；兩個都送時要對得上。`full`：預測 margin 再生成牙冠。`margin_only`：只預測 margin，不生成牙冠。`margin_override`：用你給的 `margin_pts`，不跑 margin 模型。`stump`：支台齒和上面的牙冠外壁（`outputs` 選要哪些），見「無支台齒與支台齒」 |
| `all_tooth_numbers` | 例如 `"14,15"` | 空白（不給 `fdi` 時：AI 判的所有牙冠位置） | 所有備牙的牙位（含這一顆），給 margin 模型參考；單顆可不送。`fdi` 給清單時**不會自動帶**，請照舊填。帶你的 margin 時沒有作用 |
| `single_arch` | `true`、`false` | `false` | 只送備牙那一顎（另一顎不要給）。對咬用鄰牙高度的平面代替，咬合面不是照真實咬合做的，每顆都會有一則警告 |
| `contact_fit` | `true`、`false` | `true` | 牙冠穿進鄰牙的那面牆整平、往回推最多 0.3 mm；margin 上方 1 mm 內（牙齦帶）不動。推完還重疊的留給編修並發警告。`false` 回傳模型原樣 |
| `contralateral` | `true`、`false` | `false` | 只對前牙（牙位第二碼 1–3）：形狀擬合另一側的同名牙，每顆約多 2 秒。不適用時不套用，原因寫在 `warnings` |
| `crown_model` | `heygears`（`heygears_v1`：舊版，暫時保留） | v3 | 用哪個牙冠模型，見「牙冠模型」 |
| `occlusal_clearance` | −0.3–1.0（mm） | 不另外留 | 牙冠咬合面和對咬牙之間至少留這個距離。HeyGears 建議 `0.2` |
| `occlusal_detail` | 0–2 | 不補 | 生成後補回模型磨平的咬合面細節；`1` 是建議值。只對小臼齒、大臼齒，見「咬合面細節」 |
| `no_abutment` | `true`、`false` | `false` | 還沒有支台齒的位置（例如植體）：要帶你的 margin（`mode: crown`＋`margin_pts`，舊寫法 `mode=margin_override`）。服務放一個支台齒再生成牙冠，多回傳 `virtual_prep.ply`；**牙冠只用外表面** |
| `stump_height_mm`、`stump_shoulder_mm`、`stump_shape`、`insertion_axis`、`stump_clearance_mm`、`cutback_style`、`cutback_mm`、`cutback_occlusal_mm` | 見「無支台齒與支台齒」 | 服務決定 | 只能和 `no_abutment=true` 或 `mode=stump` 一起送 |
| `outputs`、`implant_position`、`implant_axis` | 見「無支台齒與支台齒」 | 服務決定 | 只能和 `mode=stump` 一起送 |
| `gingival_depth_buccal_mm`、`gingival_depth_lingual_mm`、`gingival_depth_mesial_mm`、`gingival_depth_distal_mm` | 見「無支台齒與支台齒」 | 0 | 2026-12-02 起。margin 往齦下；能和 `mode=stump` 或 `no_abutment=true` 一起送 |
| `stump_tip_radius_mm`、`stump_lingual`、`lingual_crown_min_mm`、`stump_smooth`、`stump_shoulder`、`stump_shoulder_radius_mm`、`stump_height_ref`、`stump_crown_top_mm`、`stump_crown_wall_mm`、`stump_lean`、`stump_twist`、`stump_mesial` | 見「無支台齒與支台齒」 | 服務決定 | 2026-12-02 起。支台齒的修整；只能和 `mode=stump` 一起送 |
| `auto_orient` | `true`、`false` | `true` | 2026-12-02 起。`false`：口掃已經在擺正座標，跳過擺正；兩顎要用同一個旋轉，見「口掃已經擺正」 |
| `on_uncertain` | `continue`、`stop` | `continue` | 2026-12-02 起。用到口掃 AI 的 job（`inputs.scans`、不給 `fdi`、`arch`／`orient`／`sites`）：AI 沒把握時要不要停，見「AI 判的齒位要先讓人確認」 |

- **名稱打錯**（例如 `no_abutement`）時，建 job 就回 422 `invalid_request`，`message` 列出不認得的名稱和 `crown` 收的所有名稱；不會被默默忽略。
- 值不對（例如 `occlusal_detail` 不是 0–2、`mode` 和 `margin_pts` 不搭）由主機檢查：job 會 `failed`，`error.code` 是 `input_rejected`，`message` 是主機的原話。
- 其他名稱（`res`、`steps`、`guide`、`frame`、`chamfer`、`shell`、`contact_clearance`、`jaw_samples`）是模型的內部設定，照收但不承諾以後不變，請維持預設；改了以後，結果就和其他客戶的不一樣。

## `mode`、口掃 AI、上下顎不用先標、一筆多顆（2026-12-02 起）

正式站和測試站都有（測試站 2026-12-01 起）。舊寫法（`service: crown`＋`params.mode`、一顆一筆）照收、結果不變。

### `mode`：指定要做到哪一步

| `mode` | 等於以前的 | 做什麼 |
|---|---|---|
| `margin` | `params.mode=margin_only` | 擺正 → margin，不做牙冠 |
| `crown` | `params.mode=full`（有給 `margin_pts` 時是 `margin_override`） | 擺正 → margin（或用你的 margin）→ 牙冠 |
| `stump` | `params.mode=stump` | 支台齒和上面的牙冠外壁，參數同「無支台齒與支台齒」 |
| `arch`、`orient`、`sites` | `orient` 取代每顎一筆的 `service: jaw` | 只跑口掃 AI，不做牙冠：判上下顎；判上下顎並回擺正的旋轉；判齒位（每個位置建議做牙冠、植體或橋體） |

- 有 `mode` 時 `service` 不用送；兩個一起送要對得上。`params.mode` 不用再送，送了要和 `mode` 一致（例如 `mode: crown` 配 `params.mode: stump` 回 422）。
- 回應多一個 `mode` 欄位。`margin`、`crown`、`stump` 只做一顆、口掃用 `upper_stl_url`、`lower_stl_url` 時，結果 zip 和以前完全相同。

### 口掃 AI：`arch`、`orient`、`sites`

```json
{"mode": "sites", "inputs": {"scans": ["<get_url 1>", "<get_url 2>"]}}
```

| `mode` | 做什麼 | 口掃 |
|---|---|---|
| `arch` | 判上顎還是下顎 | 1–2 份 |
| `orient` | 上下顎 → 擺正的旋轉；兩顎都有時另回整個病例共用的旋轉 | 1–2 份 |
| `sites` | 上下顎 → 擺正 → 建議的齒位與產品 | 2 份（上下顎各一） |

- 每個模式的答案都包含前面每一段：`sites` 的答案裡也有上下顎和旋轉，送一筆就夠。
- 答案直接放在 job 的 `result`（JSON，不用下載 zip）。`deadline_s` 預設 30 秒。
- 跑在 CPU：主機的牙冠名額滿了照樣收，不排在牙冠後面（見下面「實測」）。

`result` 的欄位：

| 欄位 | 說明 |
|---|---|
| `scans` | 每份口掃一列：`input`（在 `inputs.scans` 裡的位置，從 0 開始）、`arch`（`upper`、`lower`）、`arch_source`（`model`＝AI 判的、`input`＝你給的）、`p_upper`、`confident`。`orient`、`sites` 另有 `rotation`：這份口掃自己的擺正旋轉 |
| `pair` | 兩份口掃時：`upper`、`lower`（哪一份是上顎、哪一份是下顎，值是 `input`）、`confident`。`orient`、`sites` 另有 `rotation`：**整個病例共用的旋轉**（兩顎旋轉的中間值，牙冠 pipeline 自動擺正用的就是它） |
| `rotation` 的格式 | `quaternion`（`x`、`y`、`z`、`w`）和 3×3 的 `matrix`：`p_擺正 = matrix @ p_原始`（純旋轉，沒有平移） |
| `sites` | 只有 `sites`：建議做的位置，每個有 `fdi`、`product`（`crown`、`implant`、`pontic`…）、`p` |
| `sites_confidence`、`auto_accept` | 只有 `sites`：整例的把握；能不能不經人確認直接用（目前一律 `false`） |
| `warnings` | `arch_mismatch`、`arch_swapped`、`arch_swapped_unsure`、`same_jaw`（見下面）；也會列在 job 的 `warnings` |
| `models` | 用了哪一版模型，請記下來 |
| `stopped_at` | `on_uncertain: stop` 而且停下時：`arch`（上下顎沒把握，只回上下顎和把握） |

- 已經知道上下顎時，也可以照舊用 `upper_stl_url`、`lower_stl_url`（可以只給一個）：AI 照樣判一次當檢查，答案照你給的上下顎。
- **上下顎檔案放反**：用 `upper_stl_url`、`lower_stl_url` 指定、AI 又有把握兩個檔案放反時，`result.pair.swap.suggested` 是 `true`，`warnings` 有 `arch_swapped`。旋轉和 margin、牙冠仍照你給的上下顎做（工單的齒位跟著檔名），服務不會自己對調：請提醒使用者確認。任一份口掃看起來面朝內時改成 `arch_swapped_unsure`、`suggested: false`。一般的牙冠 job 遇到放反照樣有 `arch_mismatch` 警告（和以前一樣）。
- 模型判的值（`arch_source: model`、`sites`）請在畫面上標出來，先讓人確認。

### 上下顎不用先標：`inputs.scans`

- `margin`、`crown` 的 job 也收 `inputs.scans`（1–2 份、不分上下），由 AI 判上下顎：有給 `fdi` 時只判上下顎（每筆多約 0.5 秒），沒給 `fdi` 時連齒位一起判。
- **帶 margin（`margin_pts`、`margin_pts_url`）或 `stump_url` 的 job 不收 `inputs.scans`**（建 job 時 422）：請用 `upper_stl_url`、`lower_stl_url`，照 AI 前一次的答案填（`mode: orient`／`sites` 的 `result.pair`，或 `crowns.json` 的 `arch`）。`mode: stump` 一定帶 margin 或支台齒，所以也一樣。
- 用 `inputs.scans` 的 job，結果 zip 一律是多顆的格式（`crowns/<fdi>/…`＋`crowns.json`），只做一顆也是，見下一節。
- 只有一顎的口掃時照舊加 `single_arch: true`。
- **建議的做法**：一個病例先送一筆 `mode: sites`（或 `orient`），在畫面上確認上下顎，之後的 job 都用 `upper_stl_url`、`lower_stl_url`。上下顎只判一次、只讓人確認一次，一顆一筆的結果 zip 也和以前一樣。

### 一筆多顆、不給齒位

| `params.fdi` | 做什麼 |
|---|---|
| `"26"` | 一顆，和以前完全相同（用 `upper_stl_url`、`lower_stl_url` 時結果 zip 不變） |
| `["25", "26"]` 或 `"25,26"` | 這幾顆：一筆 job、同一台主機、一個 zip。1–16 顆，不能重複 |
| 不給 | **由 AI 判齒位**，在建議做牙冠的每個位置各做一顆；建議的植體、橋體只列出來，還不做。要上下顎兩份口掃 |

- 多顆和不給齒位只用在 `margin`、`crown`（不帶 margin）；`stump` 和帶 margin 的一次一顆。
- `fdi` 給清單時，`all_tooth_numbers` **不會自動帶**，請照舊填所有備牙的牙位；不給齒位時，AI 判的所有牙冠位置會當成 `all_tooth_numbers` 送給每一顆。
- 時間：主機一次做 2 顆，其他排隊，所以 N 顆約是一顆的 N/2 倍。這種 job 只在主機上做，不開雲端。

多顆、不給齒位或用 `inputs.scans` 時，結果 zip：

| 檔案 | 內容 |
|---|---|
| `crowns/<fdi>/…` | 每一顆的檔案，和一顆一筆的 zip 相同（`crown.ply`、`margin.json`、`margin_*.pts`、`alignment.json`、`manifest.json`…） |
| `crowns.json` | 摘要（下表），也放在 job 的 `summary` |
| `scan.json` | 有用到 AI（判上下顎或齒位）時，口掃 AI 的原始回答（格式同上面的 `result`） |

`crowns.json` 的欄位：

| 欄位 | 說明 |
|---|---|
| `fdi_source` | `input`（你給的）或 `model`（AI 判的） |
| `arch` | 每份口掃一列：`input`（在 `inputs.scans` 裡的位置）、`filename`、`arch`（`upper`、`lower`）、`arch_source`、`p_upper`、`confident` |
| `crowns` | 每顆一列：`fdi`、`arch`、`status`（`succeeded`、`failed`）、失敗時的 `error` |
| `sites`、`sites_confidence`、`auto_accept` | 不給齒位時：AI 的建議和把握 |
| `not_made` | 建議了但還不做的位置（植體、橋體） |
| `stopped_at` | `on_uncertain: stop` 停下時：`arch` 或 `sites` |
| `warnings` | 同 job 的 `warnings`（每顆的警告前面加 `fdi 26:`） |

- 幾顆失敗、其他成功：job 是 `succeeded`，失敗的列在 `crowns` 和 `warnings`。全部失敗：job `failed`。主機的問題（不是輸入的問題）整筆換一台重做。
- job 的 `meta.fdi` 是做了的齒位，例如 `"25,26"`。
- 一筆多顆裡的每一顆，和一顆一筆做出來的逐位元組相同（測試站 2026-12-01 比過）。

### AI 判的齒位要先讓人確認

`auto_accept` 目前一律是 `false`：用人確認過的大量病例校正、過了錯誤率的目標以前，AI 判的齒位都要先讓人看過。建議的流程：

1. 送 `mode: sites`（約 1 秒），拿到 AI 建議的齒位。
2. 在畫面上讓使用者確認或修改。
3. 送 `mode: crown`，`params.fdi` 帶確認過的清單。

`params.on_uncertain`：`continue`（預設）AI 沒把握也做完，標在 `crowns.json`；`stop` 上下顎沒把握時停在 `arch`，**不給齒位時一律停在 `sites`**，只回 `crowns.json`、`scan.json`，不做牙冠。用 `inputs.scans` 又沒有先讓人確認上下顎的 job，建議送 `stop`：上下顎判錯時，牙冠會做在錯的那一顎。

### 口掃已經擺正：`auto_orient=false`

`params.auto_orient: false`：主機跳過擺正、不檢查上下顎，margin、牙冠就在你送來的座標；每顆省約 0.2–0.5 秒。預設 `true`（照舊自動擺正）。兩台主機和雲端都收。

只在下面四點**都做到**時才送 `false`：

1. 口掃已經在 ezai 的擺正座標：門牙朝 +Y、上方是 +Z（上顎咬合面朝下、下顎咬合面朝上）。
2. **兩顎用同一個旋轉**：`mode: orient` 或 `sites` 回的 `result.pair.rotation`，兩顎每個頂點都是 `p_擺正 = matrix @ p_原始`。不要每顎各用自己的旋轉（`result.scans[].rotation`，或舊的 `service: jaw` 一顎一筆的答案）：兩顎的旋轉差幾度，上下顎的咬合關係就跑掉，牙冠的咬合面跟著錯。
3. 帶座標的參數也在轉過的座標：`margin_pts`、`stump_url` 的支台齒、`insertion_axis`、`implant_axis`、`implant_position`。
4. 收到的結果也在轉過的座標（`alignment.json` 是單位矩陣，`margin_original.pts` 和 `margin_canonical.pts` 相同）。要回到原始口掃的座標，乘上 `matrix` 的轉置。

- **座標錯了服務不會發現**：margin、牙冠會做錯，而且沒有警告。第一次接的時候請在測試站比一次：同一個病例、同一條 margin，一筆照常送原始口掃（不帶 `auto_orient`），一筆送轉過的口掃和轉過的 margin、`auto_orient: false`；第二筆的牙冠乘上 `matrix` 的轉置後，應該和第一筆幾乎相同（差不到 0.01 mm），差很多就是座標錯了。請用帶 margin 的 job 比：AI 畫的 margin 對極小的數值差很敏感，座標對了也可能畫出另一條品質相同的 margin。
- `manifest.json` 的 `orient.source` 是 `input`（自動擺正時是 `model`），`timings_ms.jaw_ms` 約 0。
- 口掃沒轉過、或不確定兩顎是不是用同一個旋轉轉的，請不要送 `false`：照常送原始口掃，服務自己擺正，結果在原始座標。

### 實測（正式站，2026-12-02）

去識別化的測試病例，從分派器本機呼叫：

| 呼叫 | 時間 |
|---|---|
| `mode: orient`，兩份口掃，一次一筆 | 中位數 0.51 秒、p90 0.77 秒（舊的擺正 `service: jaw` 一顎一筆，同一份 0.75、0.76 秒） |
| `mode: arch`，一份口掃 | 約 0.5 秒 |
| `mode: sites`，兩份口掃 | 約 0.9 秒 |
| 16 顆牙冠同時送（兩台各 8 顆，名額全滿）時每 1.5 秒送一筆 `orient` | 20 筆排隊時間 p90 0.00 秒、最多 0.09 秒；整筆中位數 0.73 秒、p90 0.87 秒（沒有牙冠時 0.78、0.85 秒）。16 顆牙冠全部成功，整筆中位數 17.5 秒 |
| `mode: crown`，`fdi: ["15","16"]`（測試站，12-01） | 11.3 秒（裡面的 16 和一顆一筆做的逐位元組相同） |

## 牙冠模型：`crown_model`

| | 不帶（`default`，v3） | `heygears` |
|---|---|---|
| 是什麼 | 所有客戶目前用的模型 | 2026-11-11 起：用全部訓練牙冠重新訓練的較大模型，再用 HeyGears 技師的 exocad 牙冠微調，學 HeyGears 的牙冠風格。之前（11-03 到 11-10）是 v3 再訓練的版本，現在叫 `heygears_v1` |
| 牙位 | 全部 | **只有小臼齒、大臼齒**（牙位第二碼 4–7）。前牙、犬齒、智齒帶了 `heygears` 也會用 v3 生成，並在 `warnings` 註明 |
| 建議一起送 | — | `occlusal_clearance=0.2`：HeyGears 的牙冠和對咬牙通常留約 0.2 mm，模型自己學不到。`occlusal_detail=1`：HeyGears 咬合面紋路（見「咬合面細節」） |

- 嘉義、台中、雲端都有（台中 2026-11-17 起）。分派器交給哪裡做，拿到的都是同一版 HeyGears 模型。
- `heygears_v1` 是 11-10 以前的 `heygears`，只為了比對暫時保留，之後會拿掉；新的串接請用 `heygears`。

HeyGears 的 job 像這樣：

```json
{"service": "crown",
 "inputs": {"upper_stl_url": "<get_url>", "lower_stl_url": "<get_url>"},
 "params": {"fdi": "36", "crown_model": "heygears", "occlusal_clearance": 0.2, "occlusal_detail": 1}}
```

**怎麼確認真的用了 HeyGears 模型**：

- 結果 zip 裡 `manifest.json` 的 `backends.crown.model` 是 `heygears`。前牙等沒學過的牙位是 `default`，同時 `warnings` 有一則 `crown_model: asked for 'heygears', the crown service used 'default'`。
- 值打錯（例如 `heygear`）時 job 會 `failed`（`input_rejected`），`message` 有 `unknown model 'heygear'; this server has default, heygears, heygears_v1`。

**2026-11-11 新版和舊版比**（第二批 75 例 HeyGears 病例，沒有參與訓練，和 HeyGears 技師的牙冠比；兩版都帶 `occlusal_clearance=0.2&occlusal_detail=1`，同一個病例前後接著送；中位數）：

| | 舊版（`heygears_v1`） | 新版（`heygears`） |
|---|---|---|
| 形態誤差（去掉大小差異，mm） | 0.182 | 0.180（47/75 例更接近技師） |
| 咬合面的形態誤差（mm） | 0.218 | 0.214 |
| 和對咬牙的最近距離（mm） | 0.132 | 0.136 |
| 咬進對咬牙超過 0.02 mm 的病例 | 11 / 75 | 12 / 75 |
| 牙冠服務每顆秒數 | — | 比舊版多約 0.5 秒（同一病例相比的中位數） |

- 數字上的差別小；差在看起來：新版的窩溝比較細、比較利，比較像技師的牙冠。我們內部的目視盲評（20 例，看不出是哪一版）新版大多排第一。
- 新版的咬合面紋路只在帶 `occlusal_detail=1` 時才有（見下一節）；不帶時只換了模型。

**11-03 那一版（現在的 `heygears_v1`）的效果**（同一批 75 例；一次一個請求）：

| | v3 | HeyGears | HeyGears＋0.2 mm |
|---|---|---|---|
| 形態誤差（去掉大小差異，mm） | 0.214 | 0.181（少 15%，83% 的病例變好） | 0.181 |
| 咬進對咬牙的病例 | 36 / 75 | 30 / 75 | 10 / 75 |
| 牙冠服務每顆秒數 | 2.61 | 2.48 | 2.85 |

- 形態差最多的是鄰接面（0.182 → 0.148 mm）、咬合面（0.252 → 0.215 mm）、頰舌面（0.185 → 0.161 mm）。
- 近心鄰接區的高度補上和 HeyGears 之間 77% 的差距；頰舌側外形的凸出量這批沒有改善。

## 咬合面細節：`occlusal_detail`

模型生成的牙冠，咬合面最細的起伏（例如窩溝底的 V 形）比技師設計的平滑。`occlusal_detail=1` 讓牙冠服務在生成後把它補回來。做法看牙冠模型：

| | v3、`heygears_v1` | `heygears`（2026-11-11 起） |
|---|---|---|
| 做什麼 | 沿窩溝、窩往下挖深；挖多少，依技師牙冠量出的「模型平均磨掉多少」 | 換上 HeyGears 咬合面紋路：從 HeyGears 技師的牙冠學來，窩溝更細、更利；可升可降 |
| 不動的地方 | 牙尖、接觸點、外壁、邊緣。只往下挖，所以不會更靠近對咬牙 | 外壁、邊緣。升高的地方不會碰到對咬牙（但可能吃掉一點 `occlusal_clearance` 留的間隙），往下離支台齒至少留 0.5 mm |
| 牙位 | 小臼齒、大臼齒（牙位第二碼 4–7） | 同左，但**下顎第一小臼齒（34、44）還沒有紋路範本，不加**，`warnings` 會註明 |
| 值 | `1`＝量出來的強度；可給 0–2（`0.5` 挖一半深、`2` 挖兩倍深） | 大於 0 就加上同樣的紋路，數值不影響強度 |
| 時間 | 每顆約多 0.1 秒 | 每顆約多 0.4 秒（只用 CPU） |

- 不適用的牙位照常生成、不補，`warnings` 會註明。`0` 或不帶＝不補；超出 0–2 或不是數字，job 會 `failed`（`input_rejected`）。
- 嘉義、台中、雲端都有（台中 2026-11-17 起）。

**怎麼確認有補**：

- 結果 zip 裡 `manifest.json` 的 `backends.crown.occlusal_detail` 是 `applied`。`backends.crown.occlusal_detail_info`：
  - v3、`heygears_v1`：`deepest_mm`（最深挖了幾 mm）、`mean_mm`（平均）、`moved`（動了幾個頂點）、`seconds`。
  - `heygears`：`method` 是 `texture`；`dz_max`、`dz_min`（最多升高、降低幾 mm）、`dz_mean_abs`（平均移動）、`seconds`。
- 不是 `applied` 時 `warnings` 會有一則 `occlusal_detail: …`：`skipped: FDI 13 (premolars and molars only)` 是牙位不適用；`skipped: no template for L4` 是 `heygears` 在下顎第一小臼齒沒有紋路範本；`failed: …` 是處理失敗，回傳模型原本的牙冠，job 仍然成功。

**`heygears` 的紋路效果**（第二批 75 例，73 例有範本；除以技師牙冠的值，1＝和技師一樣；中位數）：

- 窩溝寬度 1.10 倍、窩溝深度 1.10 倍、銳利度 0.90、窩溝總長 0.75。
- 咬合面的形態誤差沒有變差；技師那種很細的副溝還是補不齊（窩溝總長只到技師的 75%）。
- 和對咬牙的距離見上一節的新舊版比較：帶 `occlusal_clearance=0.2` 時，最近距離中位 0.136 mm。

**v3、`heygears_v1` 的挖深效果**（同一批 75 例，和 HeyGears 技師的牙冠比；一次一個請求；中位數）：

| | HeyGears（v1）＋0.2 mm | 加 `occlusal_detail=1` | 技師 |
|---|---|---|---|
| 咬合面起伏（mm，越大越銳利） | 0.123 | 0.139（74/75 例變銳利） | 0.157 |
| 窩溝深度（mm） | 0.986 | 1.078 | 1.107 |
| 牙尖斜度 | 18.1° | 19.1° | 21.3° |
| 形態誤差（去掉大小差異，mm） | 0.181 | 0.182（47/75 例更接近技師） | — |

- v3 也一樣：起伏 0.132 → 0.148，形態不變。
- 看起來是「窩溝清楚一點」，不是大改；技師那種很細的副溝補不出來。
- 逐頂點量，沒有任何一顆更靠近對咬牙；移動量平均 0.04 mm，最深約 0.19 mm。

## 無支台齒與支台齒

還沒有支台齒的位置（例如植體）有兩種做法。兩種都**一定要你畫的 margin**（`margin_pts`，畫在牙齦上牙冠或支台齒要落的位置）：沒有支台齒時 margin 模型找不到邊緣線。支台齒還可以**送回你們改過的支台齒，重做牙冠外壁**（`stump_shape=supplied`，這時不給 margin）。

| | PEEK abut：`mode: crown`＋`margin_pts`＋`no_abutment=true`（舊寫法 `mode=margin_override`） | 支台齒＋牙冠外壁：`mode: stump` |
|---|---|---|
| 做什麼 | 在 margin 裡放一個支台齒，再生成牙冠；**牙冠只用外表面**（內側是配合那顆支台齒的），例如給 PEEK 牙冠的上半部 | 沿 margin 把口掃切開，縫進一顆支台齒（abutment 的上半部），再在支台齒上生成牙冠外壁；**牙冠內面由你們做** |
| 回傳 | `crown.ply`（外壁）、`virtual_prep.ply`（牙冠底下的支台齒） | 由 `outputs` 決定；不帶＝`stump.ply`＋`crown.ply`（`supplied`＝`crown.ply`） |
| `stump_shape` | 不帶＝一般的虛擬支台齒（預設）；`library`、`cutback`：牙冠改長在那種支台齒上 | `library`（預設）、`cutback`、`virtual`、`supplied` |
| 可以一起送 | `contralateral`、`crown_model`、`occlusal_clearance`、`occlusal_detail` | `crown_model`、`occlusal_clearance`、`occlusal_detail`、`contact_fit`、`contralateral`（要有牙冠） |
| 主機上的時間 | 和 `margin_override` 差不多（3–5 秒） | 有牙冠 4.4–5 秒；只要 `library` 支台齒、不要牙冠約 1 秒（見「速度」） |

支台齒的形狀：

| `stump_shape` | 做法 |
|---|---|
| 不帶（只有 `no_abutment`） | 一般的虛擬支台齒：高度＝牙齦到對咬的距離減 1.5 mm（限制在 1.5–4.0 mm），錐度 8°。牙齦到對咬不到 3 mm 時放不下牙冠，`warnings` 會說明 |
| `library` | 形狀取自 EZCAD 支台齒資料庫；高度、傾斜、寬度取同牙位真實支台齒的中位數，不會比 margin 寬；對咬太近時自動降低（最低 2.0 mm），`warnings` 會說明 |
| `cutback` | 先在 `library` 支台齒上生成牙冠，再把牙冠往內縮一層牙冠的厚度，剩下的就是支台齒。`mode=stump` 回的 `crown.ply` 就是這顆牙冠（整平鄰接後），支台齒是從它內縮來的。`scaled`（預設）：肩台與牆照 `ring`，咬合面用牙冠自己的咬合面等比縮進來，植體牙冠比 margin 寬很多時咬合面的起伏留得比較多；`ring`：牆和咬合面分開內縮。空間不夠切不出來時改回 `library` 支台齒並在 `warnings` 說明 |
| `virtual`（`mode=stump`） | 和 PEEK abut 同一種虛擬支台齒 |
| `supplied`（`mode=stump`） | **你們的支台齒**（`inputs.stump_url`），例如上一筆的 `stump.ply` 在你們的軟體改過後送回來。它的開口邊緣就是 margin（不收 `margin_pts`）：服務沿這條邊把口掃切開、縫上這顆支台齒，再**重新生成**牙冠外壁。支台齒本身不會被改動（只在開口邊緣多了和口掃共用的頂點）。要給齦線以上的部分、只有一個開口、開口至少 8 點；封閉的整顆支台齒（含齦線以下）還不收，另一個超過 3 mm 的開口也不收（都是 `input_rejected`）；小於 3 mm 的小洞照收並加警告 |

支台齒的參數（放在 `params`；不帶＝服務決定）：

| 名稱 | 能配什麼 | 值 | 說明 |
|---|---|---|---|
| `outputs` | `mode=stump` | 逗號分隔：`stump`、`crown`、`scan_with_stump` | zip 裡要哪些檔。不帶＝`stump,crown`（`supplied`＝`crown`）。只有不要 `crown` 的 `library`／`virtual` 支台齒會跳過牙冠（約 1 秒）；`cutback` 一定會做牙冠（支台齒從它內縮），不要 `crown` 只是不放進 zip。沒有 `crown` 又送 `contralateral`：`input_rejected` |
| `implant_position` | `mode=stump` | `"x,y,z"`（原始口掃的座標，mm） | 掃描桿量到的植體平台中心。**只記錄**（`manifest.json` 的 `stump.implant`：在 margin 下方多深、離 margin 中心多遠），不影響形狀；離 margin 太遠（可能是別的座標系）加警告 |
| `implant_axis` | `mode=stump` 的 `library`、`cutback` | `"x,y,z"`（原始口掃的座標，正負都可） | 掃描桿量到的植體軸向。沒送 `insertion_axis` 時支台齒沿這個方向立起（`stump.axis_source` 寫 `implant_axis`），也記下它和實際插入方向的夾角 |
| `stump_height_mm` | `no_abutment` 或 `mode=stump` | 虛擬支台齒 1.0–6.0；`library` 1.5–8.0 | 支台齒高度（從 margin 平均高度量到頂端） |
| `stump_shoulder_mm` | 同上 | 0.3–1.5（虛擬支台齒不帶＝0.8，`library`／`cutback` 不帶＝0.6） | 肩台寬（從 margin 往內） |
| `stump_shape` | 同上 | `library`、`cutback`；`mode=stump` 還有 `virtual`、`supplied` | 見上表 |
| `insertion_axis` | `library`、`cutback` | `"x,y,z"`（原始口掃的座標，正負都可） | 支台齒立起的方向。不帶＝有 `implant_axis` 就用它，否則牙位自然的傾斜。離咬合方向超過 60° 時 job 會 `failed`（`input_rejected`），超過 30° 加警告 |
| `stump_clearance_mm` | `library`、`cutback` | 0.5–3.0（不帶＝1.0） | 和對咬牙至少保留的距離 |
| `cutback_style` | `cutback` | `scaled`（預設）、`ring` | 其他值 `input_rejected` |
| `cutback_mm`、`cutback_occlusal_mm` | `cutback` | 0.5–2.5（不帶＝1.0）、0.5–3.0（不帶＝1.8） | 牆內縮多少、咬合面沿插入方向往下降多少（mm） |
| `gingival_depth_buccal_mm`、`gingival_depth_lingual_mm`、`gingival_depth_mesial_mm`、`gingival_depth_distal_mm` | `mode=stump`（`supplied` 除外）、PEEK abut（`no_abutment`） | −3～0（不帶＝0；負＝往齦下） | 2026-12-02 起。margin 在頰（唇）、舌、近心、遠心往齦下降多少，四個值沿一圈依角度內插（同 Dent Designer 的 Gingival Depth）。支台齒、縫進去的口掃、牙冠沿插入方向一起往下移，牙冠在支台齒上的厚度不變、margin 上方 2 mm 以上形狀不變。`stump.ply` 的開口邊＝降低後的 margin；`margin.json` 的 `sunk` 有降低後的 margin；`manifest.json` 的 `stump.gingival_depth` 記四個值 |
| `stump_tip_radius_mm` | `mode=stump` 的 `library`、`cutback` | 0–1（不帶＝0.5；前牙 cutback 0.6） | 2026-12-02 起。支台齒凸起的邊、尖端最小的圓角半徑；0＝不修。只削不加，牙冠只會變厚。PEEK abut 送了 `input_rejected` |
| `stump_lingual` | 同上 | `straight`（預設）、`as_built` | 2026-12-02 起。前牙（牙位第二碼 1–3）舌側凹進去的牆補直；`as_built` 不補 |
| `lingual_crown_min_mm` | 同上 | 0.3–1.5（不帶＝0.6） | 2026-12-02 起。舌側補直、整體修平順時，牙冠在支台齒上至少留多厚 |
| `stump_smooth` | 同上 | `true`（預設）、`false` | 2026-12-02 起。最後把整顆支台齒修平順（去掉零點幾 mm 的起伏，1 mm 以上的形狀不動）；`false` 不修 |
| `stump_shoulder` | 同上 | `band`（預設）、`as_built` | 2026-12-02 起。支台齒最下面約 1 mm 重建成一條平順的肩台帶；`as_built` 照舊 |
| `stump_shoulder_radius_mm` | `stump_shoulder=band` | 0–1（不帶＝0.6） | 2026-12-02 起。肩台和牆之間的圓角（0＝直角）；肩台太窄的地方自動變小。配 `as_built` 回 `input_rejected` |
| `stump_height_ref` | `library` | `crown`（`outputs` 有 `crown` 時的預設）、`antagonist` | 2026-12-02 起。支台齒高度怎麼定：`crown`＝長在牙冠裡面（頂端在牙冠頂下方 `stump_crown_top_mm`、牆離牙冠外壁至少 `stump_crown_wall_mm`）；`antagonist`＝照以前長到離對咬 `stump_clearance_mm`。配 `crown` 時送 `stump_height_mm` 是牙冠裡面的高度 |
| `stump_crown_top_mm`、`stump_crown_wall_mm` | `stump_height_ref=crown` | 0.8–3.0（不帶＝1.5）、0.3–1.5（不帶＝0.6） | 2026-12-02 起。支台齒頂端在牙冠頂下方多少（後牙是整個咬合面）；牙冠在支台齒牆上至少留多厚 |
| `stump_lean` | `library` | `true`、`false`（不帶：前牙開、後牙關） | 2026-12-02 起。插入方向往牙冠自己的軸傾斜（最多 25°、離咬合方向不超過 40°），支台齒跟著牙冠長、不會穿出唇側。送了 `insertion_axis`（或當成插入方向用的 `implant_axis`）時不會傾斜，再送 `true` 回 `input_rejected` |
| `stump_twist` | `stump_height_ref=crown` | `true`、`false`（不帶：前牙開、後牙關） | 2026-12-02 起。支台齒頂端繞插入軸轉到和牙冠切端同方向（最多 30°）；軸不變，可以和 `insertion_axis` 一起送。`manifest.json` 的 `stump.in_crown.turn` 記角度或沒轉的原因 |
| `stump_mesial` | `library` | `contacts`（門牙的預設）、`arch`（其他牙的預設） | 2026-12-02 起。支台齒頂端面向哪條線：`contacts`＝兩顆鄰牙最近點的連線；`arch`＝照以前沿牙弓。缺鄰牙、或連線和牙弓差超過 35° 時用 `arch`，原因寫在 `stump.mesial` |

**支台齒的修整（2026-12-02 起預設就做，`library`、`cutback`）**：依 QC 的回饋，支台齒做好、牙冠做好之後再修：尖端和凸起的邊修圓（`stump_tip_radius_mm`）、前牙舌側凹進去的牆補直（`stump_lingual`）、整顆修平順（`stump_smooth`）、最下面約 1 mm 重建成平順的肩台帶（`stump_shoulder`）；資料庫支台齒（`library`）的高度改成長在牙冠裡面（`stump_height_ref=crown`），前牙的插入方向跟著牙冠傾斜、頂端轉到切端的方向（`stump_lean`、`stump_twist`），門牙面向兩顆鄰牙的連線（`stump_mesial`）；`mode=stump` 的 `stump_clearance_mm` 預設 1.5（PEEK abut 仍是 1.0）。所以同一份輸入的 `stump.ply`、`crown.ply` 和 2026-12-02 以前不同。修整都不會讓牙冠穿進支台齒，也不會讓牙冠薄於 `lingual_crown_min_mm`／`stump_crown_wall_mm`；`manifest.json` 的 `stump.finish`（`tips`、`lingual`、`smooth`、`shoulder`）、`stump.in_crown` 記每一步做了什麼。要以前的形狀：`stump_tip_radius_mm=0`、`stump_lingual=as_built`、`stump_smooth=false`、`stump_shoulder=as_built`、`stump_height_ref=antagonist`、`stump_lean=false`、`stump_mesial=arch`、`stump_clearance_mm=1.0`。齦下深度（`gingival_depth_*`）預設 0，不送就不變。PEEK abut（`no_abutment`）只收齦下深度，其他修整不做。

`mode=stump` 做了牙冠時：

- 貼合鄰牙（`contact_fit`）預設開，和一般牙冠一樣。
- `manifest.json` 的 `stump.fit` 給你們做牙冠內面時參考：
  - `thickness`：牙冠外壁到支台齒表面的距離（mm），分咬合面 `occlusal_mm`、軸面 `axial_mm`（最小、第 5 百分位、中位數），離 margin 1 mm 以內不算。外壁穿進支台齒（`inside_points` > 0）或比 0.3 mm 薄時加警告。
  - `rim`：牙冠外壁下緣離 margin 多遠。下緣刻意放在 margin 外約 **0.2 mm**（模型的倒角寬度），不在 margin 上；做內面時要接到這條邊。
- **外壁下緣是一圈**（`mode=stump` 有牙冠時，以及 PEEK abut）：服務把下緣的頂點沿 margin 排好順序，下緣不會沿 margin 往回走，也沒有座標完全相同的點，所以用座標焊接（例如 0.0001 mm）之後還是一圈。下緣還在原本那條線上（margin 外約 0.2 mm），只改了順序；每筆約多 0.02 秒。`manifest.json` 的 `stump.crown_rim.result`（PEEK abut 是 `no_abutment.crown_rim.result`）：`clean`（本來就是一圈）、`reseated`（重排過）、`skipped: …`（下緣沒有繞 margin 一圈，例如咬合空間不夠時的退化外殼：原樣回傳並加警告）、`closed`（外壁沒分離出來，見「結果 zip」）。PEEK abut 的外壁拿去放樣到植體（AbutmentLoft）時，不經 `cleanShell` 下緣也是一圈；外壁內部還有很短的邊，`cleanShell` 請照舊留著。
- `manifest.json` 的 `stump` 也記錄這顆支台齒：形狀、高度與怎麼決定的、離對咬、插入方向（`insertion_axis_original`，原始座標）和它的來源（`axis_source`）、要了哪些檔（`outputs`）；`supplied` 時另有口掃怎麼切、縫合（`cut`、`seam`）。PEEK abut（`no_abutment`）的支台齒記在 `no_abutment`。

範例（`mode` 放在最上層；口掃用 `upper_stl_url`、`lower_stl_url`，這些 job 不收 `inputs.scans`）：

| 要做什麼 | `mode` | `params` | `inputs` 另外要給 |
|---|---|---|---|
| 支台齒＋牙冠外壁（cutback，沿掃描桿的軸） | `stump` | `{"fdi": "26", "stump_shape": "cutback", "implant_axis": "0.1,-0.2,0.97"}` | `margin_pts` |
| 只要資料庫支台齒（約 1 秒） | `stump` | `{"fdi": "26", "outputs": "stump"}` | `margin_pts` |
| 改過的支台齒，重做牙冠外壁 | `stump` | `{"fdi": "26", "stump_shape": "supplied"}` | `stump_url`（不給 margin） |
| PEEK abut（資料庫支台齒） | `crown` | `{"fdi": "21", "no_abutment": true, "stump_shape": "library"}` | `margin_pts`（帶了 margin 就是 `margin_override`） |

## job 狀態

`GET /v2/jobs/{id}`（以及 `POST /v2/jobs` 的 202 回應）是 JSON：

| 欄位 | 說明 |
|---|---|
| `id`、`service`、`mode` | job id；`crown`（口掃 AI 是 `scan`）；送了 `mode` 時是那個 `mode` |
| `status` | `queued` → `running` → `succeeded`／`failed`／`cancelled` |
| `where` | 在哪做：`95`（嘉義）、`101`（台中）、`cloud`（雲端） |
| `attempts` | 做了幾次。主機出錯會自動換一台重做一次，這時是 2 |
| `predicted_finish_s` | 還沒做完時，預估還要幾秒 |
| `timings` | `queued_s`（排隊）、`run_s`（主機上的計算）、`total_s`（建 job 到做完） |
| `result_url`、`result_bytes`、`result_sha256` | 成功時的結果 zip（S3 簽名網址，1 小時內有效）；`arch`、`orient`、`sites` 沒有 zip |
| `result` | 只有 `arch`、`orient`、`sites`：口掃 AI 的答案（JSON），見「口掃 AI」 |
| `summary` | 多顆、不給齒位、用 `inputs.scans` 的牙冠 job：同 zip 裡的 `crowns.json`，見「一筆多顆、不給齒位」 |
| `meta` | 主機回的摘要：`fdi`、`mode`、`has_crown`（`1`／`0`）、`output_frame`、`warnings`（警告的筆數） |
| `warnings` | 警告（英文），例如單顎、margin 離口掃太遠、牙冠還和鄰牙重疊、模型改用 v3。有警告不等於失敗，結果還是可以用；請顯示給使用者或記錄下來 |
| `error` | 失敗時：`code`、`message`、`retryable`（見「錯誤與限制」） |

## 結果 zip

下表是一顆一筆、口掃用 `upper_stl_url`、`lower_stl_url` 的 zip。多顆、不給齒位、用 `inputs.scans` 的 job，每一顆的這些檔放在 `crowns/<fdi>/` 底下，另有 `crowns.json`，見「一筆多顆、不給齒位」。表裡的「原始口掃」是你送來的口掃的座標；送 `auto_orient=false` 時就是你轉過的座標。

| 檔案 | 座標系 | 內容 |
|---|---|---|
| `crown.ply` | **原始口掃** | 牙冠外壁（`margin_only` 沒有；`mode=stump` 看 `outputs`，預設有）：一片開口在 margin 的外表面，不含內側的黏著面 |
| `margin_original.pts` | **原始口掃** | 這次用的 margin（預測的或你給的） |
| `margin_canonical.pts` | 擺正後 | 同一條 margin，擺正座標 |
| `margin.json` | 兩者 | 兩條 margin 的 JSON，加上 margin 是否有效；`margin_override` 時另有你的 margin 離口掃多遠（`surface_check`，超過 0.3 mm 會警告） |
| `alignment.json` | — | 擺正用的旋轉矩陣：`p_canonical = rotation_matrix @ p_original` |
| `manifest.json` | — | 參數、每步耗時、警告，以及各 AI 服務回報的資訊（見下） |
| `virtual_prep.ply` | **原始口掃** | 只有 `no_abutment=true`：牙冠底下的支台齒（帶 `stump_shape` 時是那種支台齒） |
| `stump.ply` | **原始口掃** | 只有 `mode=stump` 且 `outputs` 有 `stump`（預設有，`supplied` 預設沒有）：支台齒本身（肩台＋支台齒），開口的邊就是 margin；`supplied` 時是縫進口掃之後的樣子 |
| `scan_with_stump.ply` | **原始口掃** | 只有 `mode=stump` 且 `outputs` 有 `scan_with_stump`（2026-11-18 以前一律有）：口掃沿 margin 切開、縫上支台齒（共用頂點，沒有縫隙、沒有重疊） |
| `cutback_crown.ply` | — | 2026-11-18 起**沒有這個檔**：`cutback` 內縮之前的那顆牙冠改成 `crown.ply`（整平鄰接後）送出 |

回傳的牙冠和 margin 都在**你送來的口掃的座標系**，不必另外轉換（`auto_orient=false` 時就是你轉過的座標）。

外壁偶爾分離不出來（第二批 75 例 HeyGears 病例：v3 2 例、HeyGears 1 例，不同病例）。這時 `crown.ply` 是**封閉的整顆牙冠**，`warnings` 有一則 `requested shell=outer but received shell=full; …`，貼合鄰牙（`contact_fit`）也會跳過並另有一則警告。請用這兩則警告判斷，不要假設 `crown.ply` 一定有開口。

`manifest.json` 裡值得讀的欄位：

- `backends.crown.model`：實際用的牙冠模型（`default`、`heygears` 或 `heygears_v1`）。
- `crown_params`：送給牙冠服務的參數（含 `model`、`occlusal_clearance`、`occlusal_detail`）。
- `backends.crown.occlusal_detail`、`occlusal_detail_info`：只有帶了 `occlusal_detail` 才有；有沒有補、補了多少（見「咬合面細節」）。
- `backends.crown.antagonist_relief`：大於 0 表示備牙的咬合空間不夠，服務把對咬往外移了這麼多 mm 才做得出牙冠，`warnings` 也會說明；這種牙冠的咬合要另外處理。
- `backends.crown.antagonist`：單顎時用的對咬替身。
- `contact_fit`：和鄰牙的重疊處理前後的數字。
- `stump`、`no_abutment`：支台齒的紀錄；`stump.fit`（外壁厚度、下緣離 margin 多遠）、`stump.crown_rim`、`no_abutment.crown_rim`（下緣整理），見「無支台齒與支台齒」。
- `request`：收到哪些參數（`sent`）、每個選項實際用的值，含預設（`applied`）、這個 `mode` 下沒有作用的參數（`no_effect`）。
- `warnings`、`timings_ms`：警告與每一步的毫秒數（`jaw_ms`、`margin_ms`、`crown_ms`、`contact_fit_ms`、`total_ms`…）。
- 同一份輸入在同一台得到逐位元組相同的牙冠。嘉義和台中之間只有浮點誤差等級的差異（牙冠中位數 ≤0.02 mm）。雲端的顯示卡不同，而 AI 預測的 margin（`full`、`margin_only`）對極小的數值差很敏感：少數病例和主機的 margin 差 0.5 mm 以上（13 例中 4–5 例），牙冠也跟著不同；哪一邊比較好沒有比過。在哪裡做的看 job 的 `where`。

## 錯誤與限制

建 job 時（HTTP 回應，body `{"error": {"code", "message", "retryable"}}`；Cloudflare 擋下的是 HTML 頁面）：

| 狀態碼 | `code` | 原因 | 怎麼處理 |
|---|---|---|---|
| 403 | — | Cloudflare：沒帶或帶錯 Service Token，或用了預設 User-Agent（error code: 1010） | 檢查三個 header |
| 400、422 | `invalid_request` | JSON 或欄位錯：不認得的參數名稱、一顎口掃都沒給、網址不是 https／不在 `amazonaws.com`／快過期、`margin_pts` 超過 64 KB、`stump_shape=supplied` 沒給 `stump_url` 或又給了 margin、`stump_url` 沒配 `supplied`；`inputs.scans` 又給了其他 `inputs`（例如 `margin_pts`）、`scans` 不是 1–2 個網址、`mode` 和 `params.mode` 對不上、`stump` 或帶 margin 的 job 給了好幾顆或沒給 `fdi`、沒給 `fdi` 或 `sites` 只有一份口掃、`fdi` 清單超過 16 顆或重複 | 看 `message`，改了再送 |
| 409 | `conflict` | 這個 `job_id` 剛好不能用（很少見） | 換一個 `job_id` |
| 503 | `no_capacity` | 現在沒有能做這種 job 的地方；回 `Retry-After: 30` | 稍後再送 |
| 404 | `not_found` | 查詢、刪除的 job 不存在、已刪除，或不是你們的 | — |
| 530 | — | 分派器連不上（Cloudflare） | 當成連不上，稍後再試 |

job 失敗（`status` 是 `failed`，看 `error.code`；`GET` 仍然回 200）：

| `code` | 原因 | 要不要重送 |
|---|---|---|
| `input_rejected` | 主機拒絕輸入或參數，`message` 是主機的原話：沒有 `fdi`、缺一顎或 `single_arch` 又給了對咬顎、不支援的副檔名、讀不出檔案、牙位不對、`margin_pts` 和 `mode` 不搭、`no_abutment` 沒有搭配 `margin_override`、`occlusal_detail` 不是 0–2、支台齒參數超出範圍或配錯模式、`mode=stump` 不做牙冠又帶了 `contralateral`、送來的支台齒是封閉的或有另一個大開口、`insertion_axis` 離咬合方向超過 60°、`cutback_style` 不是 `scaled` 或 `ring`、`crown_model` 打錯 | 改了再送；原樣重送一樣會失敗 |
| `input_fetch_failed` | 主機抓不到口掃網址（多半是過期或 403） | 重新上傳或重新簽網址再送 |
| `host_failed` | 主機出錯，已自動換一台重做一次，還是失敗 | 稍後再送 |
| `deadline_exceeded` | 超過 `deadline_s` | 視情況加長 `deadline_s` 再送 |

限制：

- 牙冠模型只學過有支台齒的牙；沒有支台齒的位置請用 `no_abutment=true`（或用 `mode=stump` 先做支台齒）。
- 沒有 margin 的牙冠一筆最多 16 顆（見「一筆多顆、不給齒位」）；帶 margin 的牙冠、PEEK abut、支台齒一筆一顆。牙橋要拆成單顆送。
- 每個口掃檔最大 200 MB；`margin_pts` 放文字時最大 64 KB。

## 速度

主機上的時間（嘉義，一次一個 job）：

| 模式 | 一個 job | 說明 |
|---|---|---|
| `crown`（AI 預測 margin＋牙冠；以前的 `full`） | 約 6.5–7.5 秒 | 擺正 0.4–0.7、margin 約 3、牙冠約 2.5–3、貼合鄰牙約 0.6 秒 |
| `crown`＋你的 margin（以前的 `margin_override`） | 約 3–5 秒 | 不跑 margin 模型 |
| `margin`（以前的 `margin_only`） | 約 4 秒 | 不生成牙冠 |
| `crown`，一筆 N 顆 | 約一顆的 N/2 倍 | 主機一次做 2 顆，其他排隊 |
| `stump`（`library`＋牙冠，預設） | 約 4.6 秒（2026-12-02 以前約 4.2） | 支台齒約 0.5 秒、牙冠、貼合鄰牙、長進牙冠約 0.1 秒、修整約 0.4 秒、厚度檢查 0.1–0.2 秒 |
| `stump`（`cutback`） | 約 5.1 秒（2026-12-02 以前約 4.4） | 牙冠做一次，支台齒從它內縮；修整約 0.5 秒 |
| `stump`（`supplied`） | 約 4.4 秒（台中約 4.5） | 沿支台齒邊緣切口掃、縫合 0.3–0.9 秒 |
| `stump`（`library`，`outputs=stump`） | 約 1 秒（台中約 1.2） | 不生成牙冠 |
| `arch`、`orient`、`sites`（口掃 AI） | 主機上約 0.2–0.5 秒；經分派器整筆約 0.5–0.9 秒 | 跑在 CPU，不排在牙冠後面，見「實測」 |

- `crown_model=heygears` 每顆比 v3 多約 0.2 秒（`heygears_v1` 和 v3 差不多快）；`occlusal_clearance=0.2` 每顆約多 0.3–0.4 秒；`occlusal_detail=1` 每顆約多 0.1 秒（`heygears` 的紋路約 0.4 秒）；`contralateral=true` 每顆約多 2 秒。
- `auto_orient=false` 每顆省掉擺正（約 0.2–0.5 秒）；牙冠 job 用 `inputs.scans` 時多一次判上下顎（約 0.5 秒）。
- 經分派器比直連多約 0.3–0.4 秒（主要是把結果放上 S3）。另外要加上你上傳口掃、輪詢與下載結果的時間，主要看口掃大小與你的網路。
- 每台主機同時做 8 個 job。兩台都忙到雲端能早 10 秒以上做完時，分派器才開雲端：雲端一個 job 約 7–9 秒，開機後的第一個約 17 秒。所以平常都在主機上做，大量同時送的時候才會用到雲端。

## 範例程式

Python（`pip install requests`），一個病例：上傳兩份口掃 → AI 判上下顎、建議齒位 → 沒有 margin 的牙一筆做完 → 設計師改過 margin 的那顆再做一次。Service Token 從環境變數讀，不要寫死在程式裡。

```python
import gzip, io, json, os, zipfile, requests

BASE = "https://ai.inteware.com.tw"          # 測試站：https://test-ai.inteware.com.tw
H = {"CF-Access-Client-Id": os.environ["AI_CF_CLIENT_ID"],
     "CF-Access-Client-Secret": os.environ["AI_CF_CLIENT_SECRET"],
     "User-Agent": "yourteam-integration/1.0"}

def upload(path, name):
    """gzip 後放到分派器的 S3，回傳建 job 用的 get_url（1 小時內可以給好幾筆 job）。"""
    with open(path, "rb") as f:
        data = gzip.compress(f.read(), compresslevel=6)
    u = requests.post(f"{BASE}/v2/uploads", headers=H, json={"filename": name}, timeout=30)
    u.raise_for_status()
    u = u.json()
    requests.put(u["put_url"], data=data, timeout=300).raise_for_status()   # S3：不帶 H
    return u["get_url"]

def run(body):
    """建 job，長輪詢到結束，回傳最後的狀態。"""
    r = requests.post(f"{BASE}/v2/jobs", headers=H, json=body, timeout=60)
    r.raise_for_status()                     # 422：原因在 r.json()["error"]["message"]
    job = r.json()["id"]
    while True:
        s = requests.get(f"{BASE}/v2/jobs/{job}", headers=H, params={"wait": 20}, timeout=60).json()
        if s["status"] in ("succeeded", "failed", "cancelled"):
            break
    for w in s.get("warnings") or []:
        print("warning:", w)                 # 請顯示給使用者或記錄下來
    return s

def result_zip(s):
    z = requests.get(s["result_url"], timeout=120)        # S3：不帶 H
    return zipfile.ZipFile(io.BytesIO(z.content))

def delete(s):
    requests.delete(f"{BASE}/v2/jobs/{s['id']}", headers=H, timeout=60)

# 1. 放口掃：檔名不用寫上下顎
scans = [upload("scan_a.stl", "scan1.stl.gz"), upload("scan_b.stl", "scan2.stl.gz")]

# 2. AI 判上下顎、擺正、建議齒位（約 1 秒）：答案在 result，不用下載
s = run({"mode": "sites", "job_id": "case123-sites", "inputs": {"scans": scans}})
pair = s["result"]["pair"]
upper, lower = scans[pair["upper"]], scans[pair["lower"]]
rotation = pair["rotation"]["matrix"]        # 兩顎共用的擺正旋轉：p_擺正 = rotation @ p_原始
suggested = [str(x["fdi"]) for x in s["result"]["sites"] if x["product"] == "crown"]
delete(s)
# ……在畫面上讓使用者確認上下顎（pair["confident"] 是 false、或有 arch_swapped 警告時要提醒）和齒位……
teeth = suggested                            # 換成使用者確認過的清單

# 3. 沒有 margin 的牙一筆做完
s = run({"mode": "crown", "job_id": "case123-crowns",
         "inputs": {"upper_stl_url": upper, "lower_stl_url": lower},
         "params": {"fdi": teeth, "all_tooth_numbers": ",".join(teeth),
                    "crown_model": "heygears", "occlusal_clearance": 0.2,
                    "occlusal_detail": 1}})  # 不要 HeyGears：拿掉後三個
if s["status"] == "succeeded":
    zf = result_zip(s)
    for c in json.loads(zf.read("crowns.json"))["crowns"]:
        if c["status"] == "succeeded":
            open(f"crown_{c['fdi']}.ply", "wb").write(zf.read(f"crowns/{c['fdi']}/crown.ply"))
        else:
            print("failed:", c["fdi"], c.get("error"))
else:
    print(s["status"], s.get("error"))
delete(s)

# 4. 設計師改過 margin 的那顆：一顆一筆，口掃要指定上下顎（inputs.scans 不能和 margin_pts 一起送）。
#    get_url 超過 1 小時就重新 upload。
s = run({"mode": "crown", "job_id": "case123-26-edit",
         "inputs": {"upper_stl_url": upper, "lower_stl_url": lower,
                    "margin_pts": open("margin_26.pts").read()},
         "params": {"fdi": "26", "crown_model": "heygears", "occlusal_clearance": 0.2,
                    "occlusal_detail": 1}})
if s["status"] == "succeeded":
    zf = result_zip(s)                                    # 一顆一筆：檔案在 zip 最上層
    crown = json.loads(zf.read("manifest.json"))["backends"]["crown"]
    print("crown model:", crown.get("model"))              # 後牙應該是 heygears；前牙等是 default
    print("occlusal detail:", crown.get("occlusal_detail"))   # 後牙應該是 applied（34、44 是 skipped: no template for L4）
    open("crown_26_edit.ply", "wb").write(zf.read("crown.ply"))
delete(s)
```

curl：

```bash
H=(-H "CF-Access-Client-Id: $AI_CF_CLIENT_ID" -H "CF-Access-Client-Secret: $AI_CF_CLIENT_SECRET" -A "yourteam-integration/1.0")
B=https://ai.inteware.com.tw

curl -s "${H[@]}" $B/v2/status                                          # 200 才算通
curl -s "${H[@]}" $B/v2/uploads -H "Content-Type: application/json" -d '{"filename": "scan1.stl.gz"}'
curl -s -T scan1.stl.gz "<put_url>"                                     # 另一份口掃同樣再做一次
curl -s "${H[@]}" $B/v2/jobs -H "Content-Type: application/json" -d '{
  "mode": "sites", "job_id": "case123-sites",
  "inputs": {"scans": ["<第一份 get_url>", "<第二份 get_url>"]}}'
curl -s "${H[@]}" "$B/v2/jobs/case123-sites?wait=20"                    # result.pair.upper：哪一份是上顎
curl -s "${H[@]}" $B/v2/jobs -H "Content-Type: application/json" -d '{
  "mode": "crown", "job_id": "case123-crowns",
  "inputs": {"upper_stl_url": "<上顎 get_url>", "lower_stl_url": "<下顎 get_url>"},
  "params": {"fdi": ["25", "26"], "all_tooth_numbers": "25,26"}}'
curl -s "${H[@]}" "$B/v2/jobs/case123-crowns?wait=20"                   # 重複到 succeeded
curl -s -o result.zip "<result_url>"
unzip -p result.zip crowns.json                                         # 每顆在 crowns/<fdi>/
curl -s "${H[@]}" -X DELETE $B/v2/jobs/case123-crowns
curl -s "${H[@]}" -X DELETE $B/v2/jobs/case123-sites
```

## 直連主機（舊方式）

現有直連主機的呼叫端在改接完成以前照常可用、行為不變；新的串接請用上面的分派器。改接時，下表是對照：

| 直連主機 | 分派器 |
|---|---|
| `POST https://ezai2.inteware.com.tw/pipeline/v1/jobs?job_id=X`，multipart | `POST /v2/jobs`，`{"mode": "crown", "job_id": "X", "inputs": {…}, "params": {…}}` |
| 表單欄位 `mode`（`full`、`margin_only`、`margin_override`、`stump`） | 最上層的 `mode`：`crown`（帶 margin 就是 `margin_override`）、`margin`、`stump` |
| 表單欄位 `fdi`、`all_tooth_numbers`、`single_arch`、`contact_fit`、`contralateral`、`no_abutment`、支台齒的欄位 | 原名放進 `params` |
| 網址參數 `crown_model`、`occlusal_clearance`、`occlusal_detail` | 原名放進 `params`（不用分表單或網址參數） |
| 表單欄位 `upper_stl_url`、`lower_stl_url`、`margin_pts_url` | 原名放進 `inputs` |
| 夾帶檔案 `upper_stl`、`lower_stl` | 不收夾帶：`POST /v2/uploads` 拿上傳網址，建 job 時給 `get_url` |
| 夾帶檔案 `margin_pts` | `inputs.margin_pts` 放檔案的文字（≤64 KB），或 `margin_pts_url` |
| 夾帶檔案 `stump`（`stump_shape=supplied` 的支台齒），或表單欄位 `stump_url` | `inputs.stump_url`（先 `POST /v2/uploads`） |
| 輪詢 `GET …/v1/jobs/X`，要送回同一台 | `GET /v2/jobs/X?wait=20`，不用管在哪做 |
| `GET …/v1/jobs/X/result` | 下載 `result_url`（S3，不用帶 header） |
| `DELETE …/v1/jobs/X` | `DELETE /v2/jobs/X` |
| `POST …/jaw/predict`（表單 `file`、`is_upper`），每顎一筆，自己平均兩個旋轉 | 一筆 `mode: orient`，`inputs.scans` 兩份、不用說上下；`result.pair.rotation` 是兩顎共用的旋轉（見「口掃 AI」） |
| 主嘉義、備台中，自己 `GET /health`、遇到 502／503／504 換台 | 一個網址；換台由分派器做。530 當成連不上 |
| 429（佇列滿） | 分派器排隊，不回 429 |
| 422（參數錯）、500 | 參數名稱錯：建 job 時 422；值錯：job `failed`（`input_rejected`）；主機出錯：自動重做一次，再失敗才 `host_failed` |
| 每台主機各一把 Service Token | 每個團隊一把分派器的 Service Token |

直連主機的細節（給還沒改接的呼叫端）：

- 基底網址：嘉義 `https://ezai2.inteware.com.tw/pipeline`、台中 `https://ezai.inteware.com.tw/pipeline`，兩台各用一把 Service Token，header 同上。兩台的程式、模型和參數預設值都一樣。
- 端點：`POST /v1/jobs`（multipart/form-data，回 202 與 `job_id`）、`GET /v1/jobs/{job_id}`、`GET /v1/jobs/{job_id}/result`（zip）、`DELETE /v1/jobs/{job_id}`、`GET /health`、`GET /`（認得哪些選項）。
- 參數名稱和上面 `params` 相同，但 **`crown_model`、`occlusal_clearance`、`occlusal_detail`、`job_id` 是網址參數**（接在 `/v1/jobs?` 後面），放在表單裡會被忽略；其他是表單欄位。口掃可以夾帶（`upper_stl`、`lower_stl`），`margin_pts`、`stump`（`supplied` 的支台齒；或用 `stump_url`）是檔案欄位。
- 狀態回應的欄位是 `job_id`、`status`、`stage`（`jaw`、`margin`、`crown`、`packaging`）、`queue_position`、`timings_ms`、`warnings`、`error`、`error_stage`、`links.result`。結果 zip 的內容和經分派器相同。
- 每台同時跑 8 個 job、最多 100 個排隊（滿了回 429 與 `Retry-After: 30`）；job 結束 1 小時後自動刪除。job 只存在收到它的那一台，輪詢、下載、刪除都要送回同一台；一台在 job 進行中掛掉時要重新上傳到另一台。
- 錯誤回 JSON `{"detail": …}`：404 job 不存在、409 結果還沒好、410 結果已清掉、413 上傳超過 100 MB、422 參數或檔案不對（原因同上面的 `input_rejected`）、429 排隊已滿、503 `/health` 有服務連不上。
