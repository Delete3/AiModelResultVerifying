## 安裝套件 `npm install`
## 啓動專案 `npm run dev`
## 瀏覽器開啓 http://localhost:5173/

## FlowToothSDF 一鍵牙冠生成

checkingViewer 會依序執行：

```text
原始 upper/lower STL → direction 擺正 → predict_margin_two_stage → margin .pts → FlowToothSDF crown PLY
```

所有瀏覽器請求都使用 checkingViewer 的同源 `/api/*` proxy，口掃不會因 CORS 修正而直接送往其他 origin。

1. 在同層的 `FlowToothSDF` 啟動 API：

   ```bash
   cd ../FlowToothSDF
   docker compose -f docker-compose.api.yml up -d
   curl http://localhost:8010/health
   ```

2. 確認本機 direction v6 雙模型 API 已啟動；若 health 失敗再執行啟動命令：

   ```bash
   curl http://localhost:8000/health

   docker exec -d -w /workspace ai-training-gpu-1 \
     python3 -m trainJawDirection6.api.main --device cpu --port 8000
   ```

3. Margin API 的正式配方是 `stage1_v6_sibseed` + `stage2_v8_plain`。若 8011 的
   `/health` 顯示兩個 stage-1 模型，請從 Margin 專案重新建立服務，使其讀取最新 Compose：

   ```bash
   cd ../trainAiMarginModel
   docker compose up -d --force-recreate training-env
   curl http://localhost:8011/health
   ```

4. 啟動 checkingViewer：

   ```bash
   docker compose -f docker-compose.yml up -d --build
   ```

4. 開啟 http://localhost:5174/。

## 畫面

左邊是面板，右邊是 3D 畫面。面板的分頁：

| 分頁 | 做什麼 |
|---|---|
| 牙冠設計 | 主要流程：病例 → Margin → 生成牙冠，全部走 `ezai-pipeline` |
| peek abut設計 | 沒有支台齒的口掃（植體位置）→ 牙冠外壁（嘉義正式 `/pipeline/`，2026-10-07 以前是 `/pipeline-noabut/`，已拆），PEEK 牙冠下半部在瀏覽器裡建置（見〈peek abut設計〉） |
| 模型預覽 | 拖曳任意多個 STL / PLY / OBJ / TRI 模型與 PTS margin 線進來一起看，各自調整顏色、透明度、顯示（見〈模型預覽〉） |
| 直接呼叫 FlowTooth | 繞過 pipeline，直接打這台的 FlowToothSDF dev 8010 / prod 8013 做對照 |
| Abutment（5090） | 呼叫嘉義 5090 上的 FSAbutment（`ezai2` 的 `/fsabutment/`），四個檔案都在這個分頁自己上傳 |
| AI分牙・排牙 | 矯正：口掃 → 分牙 → 生成牙根 → 排牙，每一步可選方法（tooth_ssm、ToothRoot、TSegNet），也可以只做到其中一步（見〈AI分牙・排牙〉） |
| 舊工具 | 牙冠流程之前的擺正 / margin / task / GT 工具，原封不動搬過來 |

3D 畫面右上角可以切換上顎、下顎、牙冠、AI margin 是否顯示、口掃半透明、全部置中。
滑鼠：右鍵旋轉、中鍵平移、滾輪縮放；左鍵只給畫 margin 用。

### 牙冠設計

1. **病例**：FDI、上顎、下顎。FDI 決定哪一顎是「備牙顎」（面板會標出來）。
   口掃可以是 STL、PLY 或公司的 TRI（見下方〈口掃格式〉）。
   **只上傳備牙顎也可以**，會以單顎模式生成（見下方）。
2. **Margin**，二選一：
   - **AI 自動預測**：pipeline `mode=full`。多顆備牙時可填「同顎所有備牙 FDI」
     （例如 `14,15`，須含目標 FDI），單顆留白。
     也可以按「先讓 AI 預測 margin，再手動修改」（`mode=margin_only`），結果會載入編輯器。
   - **自訂（繪製 / 上傳）**：pipeline `mode=margin_override`，用這裡的 margin 生成，
     margin 模型完全不跑。PEEK abutment 這類 AI 認不得的案例用這個。
     - 開始繪製：左鍵沿邊緣點選；點第一點（橘色）或 Enter 閉合；Backspace 退一點；Esc 取消
     - 修改：拖曳綠點；點紅線新增控制點；Shift + 點綠點刪除；Ctrl + Z 復原
     - 上傳 `.pts`（`BEGIN_<fdi>` 格式、`[[x,y,z],…]` JSON、或舊 job 的 `margin.json`）後同樣可以拖曳修改
     - 下載 `.pts` 可以把畫好的 margin 存下來
3. **生成牙冠**：選 Pipeline 目標，按「生成牙冠」。按鈕下方會列出還缺什麼。
   完成後可下載牙冠 PLY 或整包結果 ZIP；AI 模式另外有「用這條 AI margin 修改」。

**margin 的座標系就是上傳口掃的座標系。** 線是畫在口掃 mesh 上、以 mesh 的區域座標存的，
這正是 `margin_override` 要求的（`margin_pts` 必須和同一次上傳的口掃同座標系）。
上傳的 `.pts` 如果離口掃表面中位數超過 0.3 mm，面板會警告它可能是別的座標系
（例如 `margin_canonical.pts`）——pipeline 自己也用同一個門檻警告。

### 模型預覽

開發時看模型用：把 `.stl`、`.ply`、`.obj`、`.tri` 模型，以及 `.pts` margin 線，拖曳到面板上的框或
右邊的 3D 畫面（可一次多個），每個檔案一列：

- 勾選框：顯示／隱藏；色塊：換顏色（預設依序給 8 個容易分辨的顏色）
- 透明度 0–100%；「線框」看網格；檔案本身有頂點顏色時，可勾「檔案內的顏色」改用它（預設不用，
  讓色塊和畫面上的顏色一致）
- 「置中」對準這個模型；「移除」
- 一行摘要：格式（TRI 會標 V1／V2）、頂點數與面數（STL 不列頂點數，因為每個三角形的角都各存一次）、
  外框尺寸 mm、檔案大小

`.pts` 的 margin 線另外有：

- 「線寬」1–10 px；「顯示在最上層」讓線不被模型擋住（例如看另一個座標系的線、或線跑進模型裡面時）
- 摘要列出點數、是否閉合、線長 mm（和 pipeline `margin.json` 的周長可以直接對照）
- 一個檔案有多個 `BEGIN_<fdi>` … `END_<fdi>` 區塊時，每個區塊畫成各自的線，不會把兩顆牙的線連起來
- 最後一點和第一點相同（ground truth 的寫法）或只差約一個間距時當作閉合；差很遠就畫成開放的線
- `[[x,y,z],…]` 或舊 job 的 `margin.json` 內容存成 `.pts` 也讀得到（和「牙冠設計」上傳 margin 用同一個 parser）

上方有「全部顯示／隱藏」「全部置中」「全部清除」。讀不了的檔案會列出原因，其他照常載入。

幾件設計上的事：

- **只在這個分頁看得到，病例不受影響。** 預覽模型畫在自己的圖層（three.js layer 1），攝影機在這個分頁
  只看這一層、在其他分頁只看 layer 0，所以切回「牙冠設計」時病例、margin、視角都和離開時一樣；
  預覽這邊也保有自己的視角。還在跑的 pipeline job 回來的牙冠也不會跑進預覽畫面。
- 在預覽分頁時 margin 編輯器暫停，點畫面不會在看不到的口掃上加點。
- 預覽分頁的縮放範圍放寬到 0.02–60 倍（牙冠設計是 0.4–8），小到螺絲、大到公分單位的模型都能看。
- PLY 沒有面（`element face 0`）就當點雲畫；OBJ 可以有多個物件和線段，會一起畫、一起調整。
- TRI 的頂點顏色：V1 讀檔尾的顏色區塊，V2 讀 `17000` 區塊。筆電上 1920 個有顏色的 V1 檔都讀得到；
  V2 目前沒有看到帶顏色的實際檔案，只用自製檔案驗證過。
- 檔案只在瀏覽器裡讀，不會上傳到任何地方。

### AI分牙・排牙

矯正流程的三步放在同一個分頁（2026-12-22 起；之前是「AI分牙」「AI排牙」兩個）：**分牙 → 生成牙根 → 排牙**。
每一步可以選方法，也可以只做到分牙或牙根；什麼都不改就是全部 tooth_ssm。

| 步驟 | 方法 |
|---|---|
| 分牙 | tooth_ssm（預設）、ToothRoot、TSegNet（AI 牙冠分離） |
| 生成牙根 | tooth_ssm 虛擬牙根（預設）、ToothRoot 長牙根、不做（直接用牙冠排牙） |
| 排牙 | tooth_ssm |

- **哪些接得起來**：三種分牙都能接兩種牙根和排牙。
- 做好的步驟會留著：換後面的方法時只重做需要的步驟，「全部重做」才從頭來。口掃沒換時，不同方法的分牙結果並排在「分牙方法比較」。
- 相鄰的 tooth_ssm 步驟合成一筆 job（分牙＋牙根＋排牙一次送），比分開送快。
- 輸入：上下顎口掃（STL、PLY、OBJ、TRI）、只有一顎也可以，或一包分開的牙冠（zip，只排牙）。選檔時會用上下顎 AI 檢查有沒有放反。
- 結果表列出每一步用的方法、主機、秒數和 job_id；可以下載 STL、tooth_ssm 結果包、`plan.json`、`axes.json`。
- 程式：`src/views/ortho/`（畫面）、`src/utils/function/ortho/`（`orthoFlow.js` 是哪些組合、怎麼接；`orthoScan.js` 讀口掃和標記；
  `OrthoScene.js` 畫圖，three.js layer 2）。tooth_ssm 的舊版 API v1 和它的面板 2026-12-24 拿掉了。

三種分牙、兩種牙根都是 tooth_ssm v2 同一筆 job 的參數（`seg`、`root`），經 AI 分派器或直接送嘉義、台中。ToothRoot 的模型由
v2 旁邊的 `ezai-crownseg` 跑；它原本獨立的服務（`/toothroot/`）2026-12-24 停用。

- 長牙根（`root=toothroot`）只在測試站，還在改善形狀；它是 AI 猜的，不是真正的牙根位置。
- 要用**原始口掃**。ToothRoot 測試包裡的 `reference_labels/*_arch_segmented.ply` 是封閉牙殼拼成的牙弓，拿來跑會讓牙根短一半。

### peek abut設計

給植體位置還沒有 abutment 的口掃。和「牙冠設計」共用口掃、FDI 與 margin 編輯器；margin 自訂，或從掃描桿預測（見下一節）。

1. 送到嘉義 5090 的正式 `/pipeline/`（`no_abutment=true`、`mode=margin_override`；2026-10-07 起，之前是測試端點 `/pipeline-noabut/`（同日拆除），
   兩邊的外壁相同，5 筆 case 驗證過）：服務在 margin 環內放虛擬支台齒再生成牙冠，
   **只回外壁**（`crown.ply`）。不再請服務做 PEEK 下半部（`peek_lower`）。
2. **PEEK 下半部在瀏覽器裡建置**，用的是 AIrDesign（airdental）呼叫端同一套算法：
   `src/utils/function/peek/AbutmentLoft.js` 是 airdental `workflow/AbutmentDesign/AbutmentLoft.js` 的逐字複製（只改了 import 路徑），
   airdental 改了就再複製一次。外壁下緣先對齊 margin，再從下緣放樣到鈦基座介面。
   - 植體位置：這裡沒有 scan body，預設從口掃的軟組織隧道估計（`implantPlacement.js`），深度、偏移、傾斜都可以改；軸向預設是擺正後的咬合方向。
   - 鈦基座：「通用」是四個尺寸的佔位形狀；「模型庫」用 AIrDesign 的植體模型庫（EZCAD 的 9 個 Inteware 系統，interface 與 TiBase 檔）。
   - 穿齦段：整體外擴／內縮、bone avoidance，對應 AIrDesign Abutment 設計的同名參數（那邊的 8 個控制點這裡一起移動）。
   - 改參數會自動重建（約 0.2–0.6 秒）；改植體位置時要重新對齊外壁，久一點。
   - `cleanShell.js`：pipeline 的外壁有極短的邊（< 0.0001 mm）、下緣自己碰到自己、下緣小段逆行，原樣交給 `AbutmentLoft.js`
     會失敗或留下破洞，所以先整理。AIrDesign 拿到同樣的外壁也會遇到，之後應該改在 pipeline 端處理。

**模型庫不在 git 裡**（`public/` 整個被 `.gitignore` 排除）。要放到某個實例上：

```bash
python scripts/make_implant_library.py <airdental>/client/default/airdesign/constants/scanbody-library/ImplantAbutment public/implant-library
```

（約 29 MB、117 個檔。）沒有這個資料夾時，面板只能用「通用」鈦基座。

### 植體的 margin：掃描桿自動預測

「牙冠設計」的 PEEK abut、支台齒，第 2 步放入掃描治具（jig，裝著掃描桿的同一顎口掃，`.stl`）後，第 3 步可以選
「掃描桿自動預測」，和牙冠的「AI 自動預測」用法一樣：先預測再手動修改，或直接按生成。

1. 治具送到分派器的 `mode=scanbody`（和「掃描桿定位」分頁同一個服務）找植體平台中心和軸向，約 10 秒；同一份治具只問一次。
   治具上有好幾支時，要選哪一支是這個 FDI。
2. margin 在瀏覽器裡算（不到 1 秒）：`src/utils/function/implant-margin/` 的 `index.js`、`implantSite.js`、`gingivalMargin.js`、
   `marginShaping.js`、`periodic.js` 是 airdental `workflow/AbutmentDesign/abutmentMargin/` 的原樣複製（`997d8d2ab`，只改縮排）：
   沿植體軸找牙齦緣（畫面上的藍綠線），再照齒位沿隧道壁往下沉（紅線）。`jigMargin.js` 是 airdental 呼叫端做的事
   （頰側方向、把線投影到口掃、什麼時候要提醒檢查）。
3. 送出去的就是一般的自訂 margin（`margin_pts`），pipeline 沒有改。

- 治具和口掃要在同一個座標系：相差超過 1 mm 就停（放錯顎、不是同一個病例），0.1–1 mm 會提醒。
- 調算法：沉多深在 `index.js` 的 `getMarginDepths`、`marginShaping.js` 的 `SHAPE_OPTIONS`，找牙齦緣在 `gingivalMargin.js`。存檔後開著的頁面
  會保留口掃和治具，再按一次預測就看得到差別。調好要送回 airdental。
- `useJigMargin` 故意和元件放在同一個檔（`JigMargin.jsx`）：放在 `.js` 時，增減 hook 會讓所有開著的頁面變白。

### 單顎模式

只有備牙顎、沒有對咬顎時自動使用；兩顎都有時也可以勾「忽略對咬顎」拿來比較。
送出時帶 `single_arch=true` 且不帶對咬顎。pipeline 會用一片「鄰牙高度的平面」當對咬，
**牙冠咬合面不是依照真實咬合做的**，結果會附警告。品質與選擇依據見
`ezai-pipeline` README 的 *One arch only* 一節（27 個 case：到技師牙冠的中位距離
單顎 0.32 mm、上下顎 0.18 mm）。

**兩台的正式 pipeline 都自 2026-09-16 起支援單顎**（台中 8031、嘉義 ezai2）。哪些目標支援是
`PIPELINE_TARGETS` 裡的 `singleArch` 旗標：沒有這個功能的部署會回 422，面板寧可在送出前就
擋下，所以旗標留著。

### 口掃格式（STL / PLY / TRI）

上顎、下顎都可以上傳 `.stl`、`.ply` 或 `.tri`（公司 airdental / airdesign 的格式，V1、V2 都讀；
讀法在 `src/utils/loader/TRILoader.js`）。TRI 並沒有真的加密：V2 只在檔頭塞了幾個固定數字，
其餘就是索引三角網格的原始資料，不需要金鑰。

送 pipeline 時，檔名用**口掃真正的副檔名**（`upper.tri`、`lower.ply`…），走 S3 時 key 也一樣，
因為 pipeline 只看副檔名決定怎麼讀。2026-09-18 以前這裡一律送成 `<jaw>.stl`，所以在這裡上傳 PLY
雖然畫面看得到，送出後 job 會在第一階段失敗。

目標還不能直接讀的格式，會在瀏覽器裡**從原始檔**轉成 PLY 再送（目前只有「TRI 送台中 8031」
會發生，結果面板會顯示紫色的「.tri → .ply（瀏覽器轉換）」）。轉換不失真：頂點位元不變、
面的順序不變，和嘉義 pipeline 自己轉出來的是同一個 mesh。一定要從檔案轉、不能從畫面上的 mesh
轉：margin 編輯器建 BVH 時會就地重排 index，而擺正模型是依面的順序抽樣的，順序不同就是不同的輸入。

哪個目標能直接讀哪些格式，是 `PIPELINE_TARGETS` 的 `formats`。台中 8031 升級到支援 TRI 的版本後，
把它改成 `TRI_FORMATS` 就好；沒改也只是多一次轉換，結果不會錯。部署本身支援哪些格式，
可以看它 `GET /` 回傳的 `mesh_formats`。

「直接呼叫 FlowTooth」分頁：FlowToothSDF 只讀 STL（收到什麼都存成 `upper.stl`），所以 PLY、TRI
會先在瀏覽器轉成 binary STL 再送。

### Pipeline 目標

| 目標 | 送去 | 口掃怎麼傳 | 單顎 | TRI |
|---|---|---|---|---|
| z790 8031 | 本機正式 pipeline `:8031` | multipart | 是 | 瀏覽器先轉 PLY |
| z790 8033 測試版 | 本機另一個 pipeline 容器，放還沒上線的 build。**目前沒有實例在跑**（單顎已上 8031），選單裡是灰的；要用時啟動實例並設 `PIPELINE_TEST_API_URL` | multipart | 是 | 瀏覽器先轉 PLY |
| 5090 ezai2 | `ezai2.inteware.com.tw`，經 Cloudflare tunnel | multipart | 是 | 直接送（2026-09-18 起） |
| 5090 ezai2 · S3 | 同上，同一個 proxy | 先上傳 S3，POST 只帶 URL | 是 | 直接送（2026-09-18 起） |

選擇會記在瀏覽器（localStorage）。這個實例沒有設定的目標（例如沒有 Service Token）會在
選單裡變灰，來源是 `GET /api/viewer-config`（只回 true/false，不含任何網址或憑證）。
「檢查」按鈕打該目標的 `/health`，會列出三個後端是否連得到。

### 直接呼叫 FlowTooth

口掃沿用「牙冠設計」分頁上傳的檔案（PLY、TRI 會先轉成 STL，見〈口掃格式〉）；margin 用這個分頁上傳的 `.pts`，沒有的話就用
「牙冠設計」分頁畫好的那條。**不會擺正**：Contacts、jaw matrix 與 abutment points 必須和
提交的 STL 在相同座標系。

這兩個按鈕送往這台機器上的兩個 FlowToothSDF 服務。dev 跟著目前在改的東西跑，prod 是釘住的正式版、有自己的工作目錄（`/opt/ai_services/FlowToothSDF-prod`），所以這兩顆按鈕回答的是「我現在看的版本跟正在出貨的差多少」。

```text
dev   /api/flowtooth       → FLOWTOOTH_API_URL       (8010)
prod  /api/flowtooth-prod  → FLOWTOOTH_PROD_API_URL  (8013)
```

prod 的下載檔名會多一個 `_prod` 後綴（`outer_crown_FDI45_prod.ply`），兩邊的 job id 也分別帶 `checkingviewer-dev-` 與 `checkingviewer-prod-`，所以下載檔與伺服器 log 都分得出是哪一個服務。「檢查 FlowTooth API」會一次檢查兩個服務。

### 為什麼有三個遠端 / S3 目標（原本的三顆一鍵按鈕）

2026-09-15 以前，這三個目標是面板上的三顆一鍵按鈕；現在收進「Pipeline」選單，行為不變。
它們跑的是同一條 `ezai-pipeline` 流程，差別只在**送去哪台機器、以及口掃檔怎麼送過去**：

| 按鈕 | 送去 | 口掃檔怎麼傳 |
|---|---|---|
| 一鍵：擺正 → Margin → 牙冠（台中 5080） | 本機 `:8031` | multipart 直接上傳 |
| 一鍵：擺正 → Margin → 牙冠（嘉義 5090） | `ezai2.inteware.com.tw`，經 Cloudflare tunnel | multipart 直接上傳 |
| 一鍵：口掃走 S3 → …（嘉義 5090） | 同上，同一個 proxy | 先上傳 S3，POST 只帶 URL |

前兩顆是為了比較兩張 GPU，所以除了位址以外**刻意共用同一段程式**——兩次執行只有在
其他條件都相同時才可比。第三顆是為了測 `ezai-pipeline` 的 URL 輸入路徑
（`upper_stl_url` / `lower_stl_url`），送出的 body 從 30 MB 變成約一千個位元組，改由
嘉義那台自己去 S3 拉檔。

**憑證都在 `.env`，由 `vite.config.js` 在伺服器端使用，不會進到瀏覽器。** 這條規則對
Cloudflare Service Token 和 AWS 金鑰都一樣：**不要移進 `src/` 底下任何檔案**。瀏覽器只會
拿到一個十分鐘有效、對應它自己剛送出那個檔案的 presigned GET URL。沒設定時按鈕會回報
「未設定」，而不是丟出難懂的錯誤。

三件實作上的取捨，改之前先看：

- **上傳是「瀏覽器 → 這個 Vite 程序 → S3」，不是瀏覽器直接送 S3。** 瀏覽器直接 PUT 進
  bucket 需要那個 bucket 有 CORS 規則，而 `pori-test` 是共用的。走這裡不必動這個
  checkout 以外的任何東西。**代價是面板上「S3 上傳」那一列不等於遠端呼叫端的上傳時間**，
  面板本身有寫這句話。誠實的那一半是嘉義那台自己的拉檔時間，來自 job 的 `sources`。
- **物件在 pipeline 回 202 的當下就刪除。** 它是在那個 POST 裡面就把檔案抓完才回應的，
  之後沒有人需要它們——而這些是真實臨床口掃，放在共用的測試 bucket 裡。
- **這顆按鈕只放在這個對外的 checkout，不放 `AiModelResultVerifyingDev`。**
  `/api/s3/upload` 是一個寫入 bucket 的端點，它的保護完全來自前面擋著的東西：這個實例
  綁 `127.0.0.1`、經 cloudflared，由 Cloudflare Access 把關；而 dev 那個實例是刻意綁
  `0.0.0.0:5174`，同一個端點放上去就等於讓同網段任何人不帶憑證就能寫進 bucket。
  **任何帶憑證的端點放上來之前，先確認前面擋著什麼。**

海外呼叫端請改用 `s3-accelerate.amazonaws.com` 端點簽章，實測上傳快 1.7–3.4 倍；
細節見 [ezai-pipeline/S3-TRANSFER.md](https://github.com/Delete3/ezai-pipeline/blob/main/S3-TRANSFER.md)。

## predict_margin_two_stage CORS

不要在瀏覽器直接呼叫 `http://192.168.0.101:8011/8012`。不同 host/port 會觸發 CORS preflight；目前後端對 `OPTIONS /predict_margin_two_stage` 回 405，沒有 `Access-Control-Allow-Origin`。

前端應呼叫同源路徑：

```text
/api/margin-two-stage-v6/predict_margin_two_stage
/api/margin-two-stage-v8/predict_margin_two_stage
```

Vite 再由伺服器端代理到以下 targets：

```text
DIRECTION_API_URL=http://host.docker.internal:8000
MARGIN_V6_API_URL=http://host.docker.internal:8011
MARGIN_V8_API_URL=http://host.docker.internal:8012
FLOWTOOTH_API_URL=http://host.docker.internal:8010
```

如果未來改成正式 production server，需在 Nginx/後端建立相同 reverse proxy；另一種作法是在 FastAPI 加 `CORSMiddleware`，僅允許正式 viewer domain，但仍建議保留 reverse proxy，避免 mixed-content 和暴露內部模型 port。

# 查看日誌
docker compose -f docker-compose.yml logs -f
# 停止容器
docker compose -f docker-compose.yml down
# 重啟容器
docker compose -f docker-compose.yml restart
