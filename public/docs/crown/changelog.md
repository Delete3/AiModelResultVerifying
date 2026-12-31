# 牙冠設計 API 更新內容

最新的一版在最上面。每次 API 更新都會在這裡加一節，並同步更新「API 串接文件」。這裡的 API 是牙冠生成服務：上傳口掃與牙位，回傳牙冠；還沒有支台齒的位置（植體）也能做牙冠外壁（`no_abutment`）或支台齒加牙冠外壁（`mode=stump`）。2026-11-18 起請經 AI 分派器（`https://ai.inteware.com.tw`）呼叫；更早的條目寫的是直連主機的網址（結尾 `/pipeline`），參數名稱和意思兩邊相同。

## 2026-12-31　植體上的後牙牙冠：夠寬、貼到鄰牙、咬合面夠深

兩台主機、雲端都換了，經分派器的正式站、測試站都有。**不用改程式，但植體上的後牙牙冠形狀會變**；一般自然牙上的牙冠和所有前牙完全沒有變（檔案一個位元都不差）。

- **哪些會變**：邊緣線是植體大小的後牙（牙位第二碼 4–7；平均半徑大臼齒不到 4.3 mm、小臼齒不到 3.0 mm）。`no_abutment`、`mode=stump`、直接帶你的 margin 都一樣。
- **變寬**：以前牙冠會跟著小小的邊緣線一起縮。和 27 顆技師做的植體冠比（中位數），近遠心從窄 0.67 mm 變成寬 0.06，頰舌從窄 0.76 變成寬 0.30。頰舌仍窄超過 0.5 mm 的有 7 顆（以前 20 顆），都是第一大臼齒。
- **貼到鄰牙，接觸是一片圓的面**：以前常被植體周圍隆起的牙肉擋住，兩側留縫，貼到也只有一個點。技師有貼到、我們沒貼到的側面，52 側裡從 16 側變成 0；每側接觸面積中位數從 1.3 變成約 6 mm²，和技師差不多。近遠心的邊緣嵴比鄰牙低時，會抬到差不多高。
- **咬合面**：溝太淺時加深到 0.33 mm（小臼齒 0.26；最多加深一倍）；大臼齒中間比牙尖低不到 0.7 mm 時挖到 0.7；離支台齒太近時少挖。咬合面上的小圓突起、近遠心邊緣的整齊淺紋也去掉了。送 `occlusal_detail=0` 的不加深。
- **下段**：隆起的牙肉不會再在牙冠上壓出凹痕或小洞。下段比以前寬，會多壓到一點牙肉。
- **支台齒**：`cutback` 跟著牙冠做，也會寬一點；`library` 沒指定高度時跟著牙冠長，偶爾高一點（測 5 個位置，1 個高 0.4 mm）；`supplied`、虛擬支台齒不變。
- **「和鄰牙重疊」的警告變少**：拿 24 筆真實的植體單重做，6 則 → 0。
- **指定 `crown_model=v3` 的**：兩側照樣貼到，但不會變寬、加深。要這些改進請用預設的 v4。
- **速度**：和以前一樣。

詳見「API 串接文件」的「植體上的後牙」（有新的紀錄欄位）。

## 2026-12-30　`GET /v2/status` 只回服務狀態和自己的筆數

正式站、測試站都換了。建單、查單、取結果都沒有變。

- **回應內容**：以前會回主機、佇列和最近的事件，現在只有：這一站正不正常（`status`）、各服務現在收不收單（`accepting`）、自己這把 token 有幾筆在排和在跑（`your_jobs`）。
- **要不要改程式**：只用它確認連線的不用改（200 才算通）；有讀 `queues`、`workers` 的，改讀 `accepting`。
- **503 `no_capacity`**：訊息不再提到雲端預算和排隊筆數。代碼和處理方式沒變：照 `Retry-After` 等一下再送。

## 2026-12-30　兩種支台齒的高度改成同一套：從 margin 最高點往上，或從牙冠最高點往下

兩台主機、雲端都換了，經分派器的正式站、測試站都有。只影響 `mode=stump` 的 `library`、`cutback`；牙冠、margin、PEEK abut、虛擬支台齒都沒有變，沒送高度的支台齒高度也照舊。

- **有送 `stump_height_mm` 的呼叫端要改**：以前從 margin 的平均高度量，現在從 margin **最高點**量（和 AIrDesign 面板的「核心高度」同一個量法）。**畫面上的高度直接送，不要再換算**；繼續照舊換算，支台齒會多高 0.3–3.5 mm（中位數 1.25）。新 job 和 `rebuild_from` 都一樣。
- **`cutback_occlusal_mm` 兩種支台齒都收**，意思改成「做好的支台齒頂端在牙冠最高點下多少」。以前只有 `cutback` 收，而且是切的時候降多少，前牙做出來常常比要的低（中位數低 0.28 mm，最多 3 mm）。
- **範圍**：`stump_height_mm` 後牙 0.5–8.0、前牙 0.5–12.0；`cutback_occlusal_mm` 0.5–3.0。兩個只能送一個。
- **誤差 0.1 mm 以內**；`cutback` 牙冠容不下時給最接近的，`warnings` 會說。`library` 一定照你要的位置做，後牙離牙冠頂太近會穿出窩溝：`cutback_occlusal_mm` 建議 2.2 以上。
- **新的紀錄**：`manifest.json` 的 `stump.final.below_crown_top_mm`（頂端在牙冠最高點下多少）、`stump.occlusal_asked`、`stump.height_from`。`cutback` 的 `stump.occlusal_mm` 改成做好的距離，切的時候降多少改放 `stump.occlusal_cut_mm`。
- **修好**：支台齒下緣偶爾沿 margin 往回走或有夾點，拿去放樣到植體會失敗（面積為 0 的三角形）。34 顆裡有這種下緣的 15 → 0 顆。因為下緣重新排過，所有 `mode=stump` 的支台齒都會有 0.1 mm 左右的差別。
- **速度**：沒有變慢；指定高度時多約 0.1–0.3 秒，少數前牙到 2 秒。

詳見「API 串接文件」的「無支台齒與支台齒」→「支台齒的高度」與改接清單第 16 項。

## 2026-12-28　牙冠兩側直接做到貼著鄰牙

兩台主機、雲端都換了，經分派器的正式站、測試站都有。**不用改程式，但每一顆牙冠的形狀都會變**（AI margin、帶你的 margin、PEEK abut、`stump` 都是）；margin 不變。

- **貼鄰牙**：牙冠模型一開始就知道鄰牙和 margin 在哪裡，兩側直接做到貼著鄰牙，外壁也比較平順。技師有貼緊的側面，牙冠也貼到 0.15 mm 以內的：前牙 50% → 96%，後牙 59% → 91%（技師自己 94%；212 顆沒有拿來訓練的牙）。到技師牙冠的距離中位數：前牙 0.28 → 0.18 mm，後牙 0.22 → 0.18 mm。目視盲評 30 顆，29 顆選新的。
- **請多送 `all_tooth_numbers`**：隔壁那顆也要做牙冠時，每一筆都要列出這張單所有要做的牙（含這一顆），兩顆才會各做到中間；沒送時兩顆會重疊得比以前多（看得出隔壁也修過時，`warnings` 會提醒）。**帶你的 margin、PEEK abut、支台齒的 job 以前不用送，現在也要**。一筆多顆（`fdi` 給清單）改成自動帶。
- **故意要留縫**：送 `space_fit: false`（新參數）。
- **順便修好**（`space_fit: false` 也有）：下緣有一段沒有到 margin 的（以前每 100 顆約 16 顆）、外壁有破洞的（約 4 顆）。
- **速度**：和以前差不多。

詳見「API 串接文件」的「貼鄰牙」與改接清單第 15 項。

## 2026-12-23　`cutback` 支台齒可以直接指定高度；後牙的 `cutback_mm` 不再有作用；尖端修圓改好

兩台主機、雲端都換了，經分派器的正式站、測試站都有。**不用改程式也能照常用**；`mode=stump`（以及 PEEK abut）的 `stump_shape=cutback` 結果會有下面的不同，其他（牙冠、`library`、虛擬、`supplied` 支台齒）完全不變。

- **指定高度**：送 `stump_height_mm`（後牙 1.5–8.0、前牙 1.5–12.0），做好的支台齒從 margin 平均高度到頂端就是那個高度，服務自己找咬合面要降多少。牙冠容不下時給最接近的，`warnings` 會說。`rebuild_from` 也收，技師可以在畫面上直接拉高度，約 2 秒，不重跑 AI。
- **和 `cutback_occlusal_mm` 只能送一個**，都送會被拒絕。以前 `cutback` 送的 `stump_height_mm` 是底下那顆資料庫支台齒的高度，不是成品的；現在是成品的高度。
- **後牙的 `cutback_mm` 沒有作用了**：牙冠固定至少留 0.5 mm。送了不會失敗，`warnings` 和 `request.no_effect` 會列出來。以前它預設 1.0，會把支台齒頂端擋在離牙冠 1.0 mm 以下，所以 `cutback_occlusal_mm` 送 0.8 卻得到 1.1 左右；現在送多少就降多少。前牙的 `cutback_mm` 照舊。
- **尖端修圓的做法改好**：以前少數支台齒的牙尖、切端會有尖刺、鋸齒或皺褶（不指定高度時，後牙 15 顆有 1 顆、前牙 19 顆有 3 顆）。不送任何新參數也會改好；高度多半差 0.2 mm 以內，原本最高點就是尖刺的那幾顆會變矮。
- **新的紀錄**：`manifest.json` 的 `stump.final` 有做好的高度（從 margin 平均高度量，和從 margin 最高點量的「核心高度」），`library` 也有；有指定高度時另有 `stump.height_asked`。
- **速度**：不指定高度時沒有變慢；指定高度多約 0.1–0.3 秒，少數前牙到 2 秒。
- **文件改正**：`cutback_mm`、`cutback_occlusal_mm` 以前寫成「牆內縮多少、咬合面往下降多少」，容易誤會，這次寫清楚。

詳見「API 串接文件」的「無支台齒與支台齒」→「`cutback` 的高度」與改接清單第 14 項。

## 2026-12-22　請保管 `job_id`；每筆單會另存一份，只用來查問題

**呼叫方式和速度都沒有變。**

- **請把每筆 job 的 `job_id` 和病例存在一起，建議至少保留半年**，失敗的也要存。之後回報問題時給我們 `job_id`，就找得到當時的口掃、參數和結果，可以重做一次來查原因；沒有的話，常常查不出是哪一筆。細節見「API 串接文件」的「保管 `job_id`」。
- 從 2026-12-22 10:52 起，經分派器的每筆單，輸入、參數與結果我們會另存一份在自己的 AWS（東京），刪單以後、24 小時以後都還在，只用來查你們回報的問題。
- `DELETE /v2/jobs/{id}` 照舊：馬上回 204，結果就不能再下載。
- 要刪掉保存的那一份，也請把 `job_id` 告訴我們。

## 2026-12-15 下午　支台齒可以換參數重建，不重跑 AI（約 2 秒）

`mode: stump` 做完之後，技師要在畫面上調肩台寬、高度、內縮量時，不必再送一筆完整的 job（經分派器約 7 秒，牙冠也會跟著變）。兩站都有（測試站 12:11、正式站 13:52 起）。

- **怎麼送**：一樣是 `mode: stump`，`inputs` 只放 `rebuild_from: "job:<上一筆的 job_id>"`，`params` 放 `fdi` 和要改的支台齒參數。服務拿上一筆的結果重做支台齒，**不重跑 AI，牙冠和上一筆逐位元組相同**。
- **可以改的**：`stump_shoulder_mm`；`library` 的 `stump_height_mm`；`cutback` 的 `cutback_mm`、`cutback_occlusal_mm`；`outputs`（`stump,crown` 或 `stump`）。沒送的照上一筆。
- **不能改的**（口掃、margin、牙冠的參數、`insertion_axis`、`implant_*`、`gingival_depth_*`、換 `stump_shape`）：建單時就回 422，請送新 job。
- **時間**：經分派器從送出到拿到結果約 2.2 秒（正式站實測：中位數 2.2、p90 2.7；只要支台齒約 2.0）；服務本身約 0.3–0.6 秒。
- 結果可以再拿來重建；24 小時以後、或結果存在你們那邊時，改用 `inputs.rebuild_from_url`（結果 zip 的網址）。
- 一般的 job 沒有變：`mode=stump` 結果的 `manifest.json` 的 `stump.rebuild` 多記了重建要用的資料，其他檔和以前相同。

詳見「API 串接文件」的「無支台齒與支台齒」→「換支台齒參數重建」與改接清單第 12 項。

## 2026-12-15　牙冠預設改成 v4＋咬合面紋路；`heygears` 改名 `v4`，`heygears_v1` 下架

**不帶 `crown_model` 的 job，牙冠會不一樣**：牙冠、PEEK abut 的牙冠外壁、支台齒上的牙冠都一樣。

- **小臼齒、大臼齒（牙位第二碼 4–7）**：改用 v4 模型，並加上咬合面紋路（等於以前送 `crown_model=heygears&occlusal_detail=1`）。窩溝比較細、比較利，比較像技師的牙冠；牙冠那一步每顆約多 0.5 秒。
- **其他牙位**：照舊用 v3，結果和以前完全相同。
- **不想要紋路**：送 `occlusal_detail=0`。**要以前的牙冠**：送 `crown_model=v3`。
- **名稱**：`heygears` 改名 `v4`；舊名照收，結果相同。`heygears_v1` 下架，送了 job 會 `failed`。
- 預設帶來的模型、紋路不會發警告；`manifest.json` 的 `crown_params.defaulted` 列出哪些是用預設的。

## 2026-12-14　支台齒的植體位置可以用掃描桿定位的結果（API 沒有改）

`mode: stump` 的服務、參數、結果都沒有變，只改「API 串接文件」。

- **新的「掃描桿定位」API 上正式站**（`mode: scanbody`，約 1.6 秒）：從掃描治具找出每支掃描桿的種類、植體平台位置和軸向，取代人工點三點。說明在「掃描桿定位」分頁的「API 串接文件」。
- **接法**：人確認後，把 `platform: library` 那支的 `implant_position`、`implant_axis` 寫成 `"x,y,z"` 送進 `mode: stump`，不用轉座標（改接清單第 11 項）。`O_M_M`、`O_R_M` 的平台位置還在確認，照舊手動三點。

## 2026-12-03　支台齒還在調整的參數從文件拿掉（API 沒有改）

服務、參數、結果都沒有變，只改「API 串接文件」。

- **支台齒的修整參數請不要送**：尖端圓角、前牙舌側、修平順、肩台帶、高度怎麼定（長在牙冠裡面）、傾斜與切端方向，以及 `cutback_style`、`stump_clearance_mm`，還在依 QC 的回饋調整，預設和效果還會改，已經從串接文件拿掉。不送就是服務的預設。
- **支台齒照常可以送的**：`gingival_depth_*`（齦下深度）、`stump_height_mm`（指定高度）、`stump_shoulder_mm`、`stump_shape`、`insertion_axis`、`implant_axis`、`implant_position`、`outputs`、`cutback_mm`、`cutback_occlusal_mm`。
- **改正**：`cutback` 不是一律 `scaled`，2026-12-01 起前牙（牙位第二碼 1–3）和後牙的內縮方式不同；`mode=stump` 離對咬的預設是 1.5 mm（PEEK abut 1.0）。
- **`stump_height_mm` 寫清楚了**：2026-12-02 起 `mode=stump` 的 `library` 照你給的高度做，離對咬太近只加警告；有做牙冠時，是在牙冠裡面要長到的高度。

## 2026-12-02　串接文件改寫：以 `mode`、上下顎不用先標、一筆多顆為主（API 沒有改）

服務、參數、結果都沒有變，只改「API 串接文件」。

- **最前面加了「改接清單」**：以前的寫法、要改成什麼、怎麼確認接好了，共 10 項。新的串接、正在改接的呼叫端請照它做，並在測試站逐項確認。
- **使用流程與範例程式改成新寫法**：先送 `mode: sites`（約 1 秒）判上下顎、建議齒位，讓人確認；沒有 margin 的牙一筆做完（`params.fdi` 給清單）；帶 margin 的牙、PEEK abut、支台齒一顆一筆。
- **`auto_orient=false` 的條件寫清楚了**：兩顎要用同一個旋轉（`mode: orient`／`sites` 回的 `result.pair.rotation`），不能每顎各用自己的旋轉；`margin_pts`、支台齒、各種軸也要在轉過的座標；結果也在轉過的座標。座標錯了服務不會發現，第一次接請照文件在測試站比一次。
- **`inputs.scans` 不能和 `margin_pts`、`stump_url` 一起送**（建 job 時 422）：帶 margin 的 job 請照 AI 前一次的答案指定 `upper_stl_url`、`lower_stl_url`。
- **`fdi` 給清單時 `all_tooth_numbers` 不會自動帶**，請照舊填；不給齒位時才由 AI 判的位置自動帶。

## 2026-12-02　支台齒照 QC 修整；`mode`、一筆多顆、口掃 AI、`auto_orient` 兩站都有（兩台、雲端）

嘉義 12:08、台中 12:14 換版（主機的 pipeline），雲端 12:23，分派器 12:28。牙冠、margin、擺正的模型沒有動。

- **支台齒（`mode=stump` 的 `library`、`cutback`）預設多做修整**：尖端和凸起的邊修圓（最小半徑 0.5 mm，前牙 cutback 0.6）、前牙舌側凹進去的牆補直、整顆修平順、最下面約 1 mm 重建成平順的肩台帶；資料庫支台齒的高度改成長在牙冠裡面（頂端離牙冠頂 1.5 mm），前牙跟著牙冠傾斜、頂端轉到切端方向，門牙面向兩顆鄰牙；`stump_clearance_mm` 預設 1.5。所以 `stump.ply`、`crown.ply` 會變；牙冠不會穿進支台齒、也不會薄於設定值。形狀由服務決定，還在依 QC 的回饋調整（見 2026-12-03）。
- **新參數：margin 往齦下**（`gingival_depth_buccal_mm`、`_lingual_mm`、`_mesial_mm`、`_distal_mm`，−3～0）：`mode=stump` 和 PEEK abut 都收；不送就和以前一樣。
- **支台齒變慢一點**：`library`＋牙冠中位數 4.24 → 4.61 秒、`cutback` 4.42 → 5.12 秒（嘉義，5 個植體病例，新舊交錯）。
- **其他呼叫完全不變**：一般牙冠、`margin_only`、`margin_override`、PEEK abut（不送齦下深度），換版前後逐位元組相同（兩台各 38 筆），速度也沒變。
- **`mode`、一筆多顆、不給齒位由 AI 判、口掃不分上下（`inputs.scans`）、口掃 AI（`arch`、`orient`、`sites`）**：12-01 只在測試站，現在正式站也有。舊寫法照收、結果不變。
- **`auto_orient=false`**：口掃已經擺正時跳過擺正，兩台主機和雲端都收了（以前會 `input_rejected`）。
- **指出上下顎檔案放反**：`mode: orient`、`sites` 用 `upper_stl_url`、`lower_stl_url` 指定上下顎、AI 又有把握放反時，`result.pair.swap.suggested` 是 `true`、警告 `arch_swapped`；旋轉和牙冠仍照你給的上下顎做。
- 細節見「API 串接文件」的「新功能（2026-12-02 起兩站都有）」與「無支台齒與支台齒」。

## 2026-12-02　margin AI 換新模型（兩台、雲端）

台中 11:17、嘉義 11:23 換版，雲端 11:39 換版（測試站 11:36）。牙冠服務沒有動，參數和回傳格式都沒變，呼叫端不用改。

- **margin 換成新訓練的模型**：加進 2026-11 新收集的技師設計資料重新訓練，兩個階段都換成新的網路。我們固定的 658 顆測試牙（訓練時沒看過；正解是我們逐顆審過的答案）：
  - margin 畫在錯的位置（例如畫到隔壁牙，中心離正確的線超過 6 mm）：12.2% → 6.4%。
  - 嚴重錯誤（位置錯，或平均離正確的線超過 1 mm）：18.2% → 9.4%。
  - 兩版都畫對的牙，平均距離的中位數 0.127 → 0.10 mm。
- **同一顎有好幾顆備牙時，跟著工單的牙位畫**：工單指定的牙在備牙旁邊時，以前常畫到旁邊那顆備牙，現在畫在工單指定的那顆（還是跳到備牙的比例 62.8% → 28.5%）。只有一顆備牙時照舊會畫在那顆備牙上。`all_tooth_numbers` 請照舊填。
- **會變的檔**：由 AI 畫 margin 的呼叫（`mode=full`、`margin_only`）的 `margin.json`、`margin_*.pts` 都會變，`crown.ply` 跟著 margin 變；同一份口掃每次結果相同。`alignment.json`（擺正）不變。用你們的 margin 的呼叫（`margin_override`、PEEK abut、`mode=stump`）換版前後逐位元組相同。
- **速度沒有變**：margin 這一步中位數約 1.3 秒（嘉義，100 筆，換版前後各量兩輪）；整筆中位數台中 7.7 → 7.2 秒、嘉義 8.6 → 6.9 秒（各 26 筆，有正式流量，差別主要是當時的負載）。margin 的 GPU 記憶體少一半（每個 worker 1.76 → 0.91 GB）。

## 2026-11-18　PEEK abut 的外壁下緣也整理成一圈（兩台）

嘉義 17:03、台中 17:04 換版。牙冠服務沒有動。

- **PEEK abut 的 `crown.ply` 下緣也排成一圈**：`mode=margin_override`＋`no_abutment=true`（單用、配 `stump_shape=library` 或 `cutback`，`contact_fit` 開或關都是）回傳的外壁，下緣和 `mode=stump` 一樣，沿 margin 排好順序再回傳。以前外壁下緣常有往回走的一小段或座標完全相同的點（我們測的 16 個外壁都有），不經 `cleanShell` 直接放樣到植體（AbutmentLoft）會報錯或留洞；現在直接放樣也是水密的（用 AbutmentLoft 的複製測這 16 個外壁）。
- **會變的檔**：下緣被重排的 `crown.ply`（只動下緣和旁邊兩圈頂點，離原本的表面最多約 0.05 mm）；`manifest.json` 多了 `no_abutment.crown_rim`（`result`：`clean`、`reseated`、`skipped: …`、`closed`）和 `timings_ms.rim_ms`。`virtual_prep.ply`、`margin.json`、`margin_*.pts`、`alignment.json` 不變。下緣沒繞 margin 一圈的退化外殼（咬合空間不夠時）原樣回傳，`warnings` 多一則。
- **呼叫端不用改**：現在「先 `cleanShell` 再放樣」的做法照舊可用，最薄壁厚和以前相差不到 0.001 mm。外壁內部還有很短的邊，`cleanShell` 請留著。
- **速度**：整理下緣每筆約 0.02 秒，整筆時間沒有變（主機上的中位數：嘉義約 3.2 秒、台中約 3.8 秒）。
- **其他呼叫完全不變**：一般牙冠、`margin_only`、不帶 `no_abutment` 的 `margin_override`、`mode=stump`，換版前後逐位元組相同。

## 2026-11-18　支台齒：預設多回牙冠外壁、送回改過的支台齒重做外壁、外壁下緣整理成一圈（兩台）

嘉義 15:34、台中 15:42 換版（支台齒），16:15、16:23 再換一次（外壁下緣）。牙冠服務沒有動。

- **`mode=stump` 預設多回牙冠外壁**：支台齒做好後，接著在它上面生成牙冠外壁（`crown.ply`），牙冠內面由你們做。`cutback` 回的 `crown.ply` 就是被內縮的那顆牙冠（整平鄰接後），支台齒從它內縮來；**不再回 `cutback_crown.ply`**。有做牙冠時貼合鄰牙（`contact_fit`）預設開。
- **`outputs` 選 zip 裡要哪些檔**：`stump`、`crown`、`scan_with_stump`，逗號分隔。不帶＝`stump,crown`。**`scan_with_stump.ply` 不再預設回傳**；要和以前一樣，送 `outputs=stump,scan_with_stump`（和以前逐位元組相同）。只要資料庫支台齒、不要牙冠時照舊約 1 秒。
- **掃描桿**：`implant_axis`（植體軸向）沒送 `insertion_axis` 時當成支台齒立起的方向；`implant_position`（植體平台中心）只記錄在 `manifest.json` 的 `stump.implant`，不影響形狀。
- **送回改過的支台齒，重做牙冠外壁**：`stump_shape=supplied`，在 `inputs.stump_url` 給你們的支台齒（齦線以上、沿 margin 開口、原始口掃的座標，例如上一筆的 `stump.ply` 改過後）。開口的邊就是 margin，不給 `margin_pts`；服務沿這條邊切開口掃、縫上這顆支台齒，再重新生成外壁。只回 `crown.ply`。支台齒本身不會被改動。封閉的整顆支台齒（含齦線以下）還不收。
- **外壁厚度**：`manifest.json` 的 `stump.fit` 有牙冠外壁到支台齒的距離（咬合面、軸面）與下緣離 margin 多遠（約 0.2 mm，刻意放在 margin 外）；外壁穿進支台齒或比 0.3 mm 薄時加警告。
- **外壁下緣整理成一圈**：以前有些外壁下緣有座標完全相同的點、或一小段沿 margin 往回走，用座標焊接後會斷成好幾圈。現在服務把下緣頂點沿 margin 排好順序再回傳，焊接後也是一圈；下緣還在原本那條線上，只改順序。`manifest.json` 的 `stump.crown_rim` 記錄有沒有整理。咬合空間不夠的退化外殼（下緣沒繞 margin 一圈）原樣回傳並加警告。
- **速度**（主機上，一次一筆）：`library`＋牙冠約 4.5 秒（台中 4.8）、`cutback` 約 5 秒、`supplied` 約 4.4 秒；只要支台齒約 1 秒。整理下緣每筆約 0.02 秒。
- **其他呼叫完全不變**：一般牙冠、`margin_only`、`margin_override`、PEEK abut（`no_abutment`，含 `stump_shape`）換版前後兩台各 38 筆檢查 job 逐位元組相同，時間沒有變。
- **要改的地方**：用 `mode=stump` 拿 `scan_with_stump.ply` 的呼叫端要加 `outputs=stump,scan_with_stump`；用 `cutback_crown.ply` 的改讀 `crown.ply`。

## 2026-11-18　請改經 AI 分派器呼叫（`https://ai.inteware.com.tw`）

牙冠服務的呼叫端請改呼叫 AI 分派器，不再直連嘉義、台中的主機。「API 串接文件」改成以分派器為主，直連的方式移到最後一節。

- **為什麼**：分派器是一個網址，背後是嘉義、台中兩台主機；兩台都忙時會開雲端 GPU 一起做。呼叫端不用自己換台，主機忙、壞掉或出錯時由分派器換台重做，佇列滿了也是分派器排隊，不會回 429。
- **要改什麼**：
  - 網址：`https://ai.inteware.com.tw`（測試站 `https://test-ai.inteware.com.tw`），用分派器的 Service Token（每個團隊一把，另外提供；直連主機的 token 不能用）。
  - 建 job 改成 `POST /v2/jobs` 的 JSON：`{"service": "crown", "inputs": {…}, "params": {…}}`。參數名稱不變，**全部放在 `params`**，不用再分表單欄位和網址參數（`crown_model` 等）。
  - 口掃不能夾帶：先 `POST /v2/uploads` 拿上傳網址、把檔案 `PUT` 上去，建 job 時給 `get_url`；或給你們自己 S3 的簽名網址。margin 可以直接把文字放在 `inputs.margin_pts`。
  - 等結果用 `GET /v2/jobs/{id}?wait=20`（長輪詢），結果從 `result_url` 下載。
- **結果和功能都一樣**：同一版程式與模型（含 HeyGears、咬合面細節、無支台齒、支台齒），結果 zip 的內容相同。經分派器每個 job 多約 0.3–0.4 秒。
- **不同的地方**：參數名稱打錯會在建 job 時回 422，不會被默默忽略；值不對時 job 會 `failed`（`input_rejected`）。排到雲端的 job 約 7–9 秒（主機上 3–7 秒），只在主機都忙時才會用到。
- **直連主機的網址照常開著**：現有的呼叫端在改接完成以前不受影響；新的串接請用分派器。

## 2026-11-17　台中也有 HeyGears 模型和咬合面細節

台中（`https://ezai.inteware.com.tw/pipeline`）19:55 換版：牙冠服務約 20 秒不能用，pipeline 沒有動。

- **台中也認得 `crown_model=heygears`、`heygears_v1`、`occlusal_detail`**，和嘉義同一版（2026-11-11 的新版模型與 HeyGears 咬合面紋路）。HeyGears 的 job 兩台都能送；嘉義不能用時改送台中，拿到的也是 HeyGears 牙冠。
- **沒帶這些參數的 job 不受影響**：台中的預設牙冠（v3）換版前後逐位元組相同（38 筆回歸測試）。
- 呼叫方式不用改。

## 2026-11-17　支台齒（`mode=stump`）；無支台齒可以改用資料庫或 cutback 支台齒（兩台）

嘉義 09:23、台中 09:45 換版。牙冠服務沒有動。

- **新模式 `mode=stump`：支台齒**。給還沒有支台齒的位置（例如植體）：用你畫在牙齦上的 margin（`margin_pts` 必填）把口掃切開，縫進一顆支台齒，**不做牙冠**。回傳 `stump.ply`（支台齒本身）和 `scan_with_stump.ply`（縫好支台齒的口掃，沒有縫隙、沒有重疊），都在原始口掃的座標系；這種 job 沒有 `crown.ply`。
- **`stump_shape` 選支台齒的做法**：
  - `library`（`mode=stump` 的預設）：形狀取自 EZCAD 支台齒資料庫，高度、傾斜取同牙位真實支台齒的中位數，不會比 margin 寬，離對咬至少 1.0 mm。
  - `cutback`：先在資料庫支台齒上生成一顆牙冠，再把牙冠往內縮一層牙冠的厚度，剩下的就是支台齒；多回傳 `cutback_crown.ply`（內縮之前的牙冠）。`crown_model`、`occlusal_detail` 用在這顆牙冠上。
- **一起加的參數**：`insertion_axis`（支台齒立起的方向，例如掃描桿的軸）、`stump_clearance_mm`（離對咬）、`cutback_style`（`scaled` 預設、`ring`）、`cutback_mm`、`cutback_occlusal_mm`；`stump_height_mm`、`stump_shoulder_mm` 也可以用在 `mode=stump`。範圍見串接文件「無支台齒與支台齒」。
- **無支台齒（`no_abutment=true`）也可以帶 `stump_shape=library` 或 `cutback`**：牙冠改長在這種支台齒上，不是原本的虛擬支台齒；`virtual_prep.ply` 就是那顆支台齒。不帶 `stump_shape` 和以前完全一樣。
- `mode=stump` 不能和 `contralateral` 一起送（422）。
- **速度**（主機上，一次一筆）：資料庫支台齒嘉義約 1 秒、台中約 1.2 秒；cutback 嘉義 3.1–4.0 秒、台中約 4.2 秒（多做一顆牙冠）。
- **其他呼叫完全不變**：換版前後兩台各送 38 筆檢查 job（13 個病例、單顎 FDI 13、5 個無支台齒病例，各送預設與 `contact_fit=false`），結果逐位元組相同，時間沒有變（13 個病例中位數：嘉義 6.86 → 6.78 秒、台中 7.82 → 7.76 秒）。

## 2026-11-11　HeyGears 模型換新版，咬合面細節改成 HeyGears 紋路（嘉義）

嘉義（`https://ezai2.inteware.com.tw/pipeline`）11:21 換版：牙冠服務約 15 秒不能用，pipeline 沒有動，當時沒有 job 在跑。台中還沒有 HeyGears 模型。

- **`crown_model=heygears` 換成新版模型**：用全部訓練牙冠重新訓練的較大模型，再用 HeyGears 技師的 exocad 牙冠微調。參數名稱不變，照舊只對小臼齒、大臼齒，其他牙位用 v3 並在 `warnings` 註明。
- **舊版改名 `heygears_v1`**，只為了比對暫時保留，之後會拿掉。
- **`heygears` 加 `occlusal_detail=1` 時改上 HeyGears 咬合面紋路**（從 HeyGears 技師的牙冠學來，窩溝更細、更利），不再是沿窩溝往下挖：
  - 可升可降；升高的地方不會碰到對咬牙，往下離支台齒至少留 0.5 mm；外壁、邊緣不動。
  - 大於 0 就加同樣的紋路，數值不影響強度。
  - **下顎第一小臼齒（34、44）還沒有紋路範本**，不加；`occlusal_detail` 是 `skipped: no template for L4`，`warnings` 有一則。
  - `occlusal_detail_info` 的欄位不同：`method` 是 `texture`，加上 `dz_max`、`dz_min`、`dz_mean_abs`、`seconds`。
  - v3、`heygears_v1` 的 `occlusal_detail` 照舊是往下挖。
- **效果**（第二批 75 例 HeyGears 病例，沒有參與訓練，和技師的牙冠比；兩版都帶 `occlusal_clearance=0.2&occlusal_detail=1`；中位數）：
  - 形態誤差 0.182 → 0.180 mm（47/75 例更接近技師），咬合面 0.218 → 0.214 mm。
  - 和對咬牙的最近距離 0.132 → 0.136 mm；咬進超過 0.02 mm 的病例 11 → 12。
  - 窩溝（除以技師的值）：寬度 1.10 倍、銳利度 0.90、窩溝總長 0.75。
  - 數字上差別小，差在看起來：窩溝比較細、比較利。我們內部的目視盲評（20 例）新版大多排第一。
- **速度**：HeyGears 建議的組合每顆比之前多約 0.5 秒（同一病例相比的中位數；紋路約 0.4 秒，只用 CPU），牙冠服務每顆約 2.5–3 秒。
- **其他呼叫完全不變**：換版前後用 13 個病例、單顎 FDI 13、5 個無支台齒病例比對（不帶 `crown_model`），輸出逐位元組相同（只有 `manifest.json` 的時間不同）。
- 打錯模型名稱時的 `error` 現在列出 `default, heygears, heygears_v1`。

## 2026-11-04　貼合鄰牙不再在牙冠側面留下折痕（兩台）

嘉義 10:55、台中 11:01 換版：pipeline 各約 1 秒不能用，當時沒有 job 在跑。牙冠服務沒有動。

- **只改有做貼合鄰牙的牙冠**（`contact_fit` 預設開，牙冠穿進鄰牙才會動）。以前整平穿進鄰牙的那面牆時，margin 上方 1 mm 的牙齦帶也跟著重算，再在 0.5 mm 內接回原位；牆被移動將近 1 mm 的地方，就在 margin 上方約 1 mm、靠鄰牙那一側折出一條線（v3、HeyGears 都會）。現在牙齦帶固定不動，牆從它的邊緣照原本的斜度接上去。
- **效果**（同一批牙冠只換這一步：100 例後牙 v3、同 100 例 HeyGears、118 顆前牙）：
  - 有折痕的牙冠：v3 65/84 → 0、HeyGears 65/82 → 0、前牙 29/92 → 0（分母是有做貼合的牙冠）。
  - 被移動的部分離技師的牙冠：v3 0.168 → 0.164 mm、HeyGears 0.197 → 0.183 mm、前牙 0.259 → 0.260 mm。
  - 推完還留下的重疊（中位數）多約 0.02 mm，照樣留給編修並發警告。
- **換版檢查**（兩台各 38 筆，換版前後一次一筆：13 個病例、單顎 FDI 13、5 個無支台齒病例，各送預設與 `contact_fit=false`）：
  - `contact_fit=false` 的 19 筆逐位元組相同（只有 `manifest.json` 的時間不同）。
  - 預設的 19 筆：沒穿進鄰牙的 3 筆、整平的地方碰不到牙齦帶的 1 筆也相同；其他 15 筆只有 `crown.ply` 變了。折痕 6 → 0，兩台結果一樣。
- **速度**：有做貼合的牙冠這一步快約 0.1–0.2 秒（13 個病例中位數：嘉義 0.84 → 0.63 秒、台中 0.85 → 0.72 秒）。
- **API 沒有變**：參數、回傳欄位都一樣。台中這次只換了貼合鄰牙，仍然不認得 `crown_model`、`occlusal_detail`。
- 不要貼合鄰牙時照舊送 `contact_fit=false`。

## 2026-11-04　咬合面細節：`occlusal_detail=1`（先上嘉義）

嘉義（`https://ezai2.inteware.com.tw/pipeline`）08:49–08:51 換版：牙冠服務約 14 秒、pipeline 約 2 秒不能用，當時沒有 job 在跑。台中還沒有換。

- **新參數 `occlusal_detail`**（網址參數，不是表單欄位）：`occlusal_detail=1` 讓牙冠服務在生成後沿窩溝、窩往下挖深，補回模型磨平的咬合面細節。也可以給 0–2 的強度（`0.5` 挖一半深、`2` 挖兩倍深）；不帶或 `0` 就是原本的牙冠。
- **只往下挖**：牙尖、接觸點、外壁和邊緣不動，牙冠不會更靠近對咬牙，`occlusal_clearance` 留的間隙照樣保留。v3、HeyGears 模型都能用。
- **只處理小臼齒和大臼齒**（牙位第二碼 4–7）：其他牙位帶了也照常生成，只是不補，`warnings` 會註明。
- **不帶新參數的呼叫完全不變**：換版前後用 13 個病例、單顎 FDI 13、5 個無支台齒病例比對，輸出逐位元組相同（只有 `manifest.json` 的時間不同）。
- **新欄位**（只有帶了這個參數的 job 才有）：`manifest.json` 的 `backends.crown.occlusal_detail` 是 `applied`（有補）、`skipped: …`（牙位不適用）或 `failed: …`（處理失敗，回傳模型原本的牙冠，job 仍然成功）；`backends.crown.occlusal_detail_info` 是移動了多少（`deepest_mm` 最深、`mean_mm` 平均、`moved` 頂點數、`seconds`）。`GET /` 的 `options` 多了 `occlusal_detail`。
- **台中還不認得 `occlusal_detail`**：送了不會報錯、也沒有警告，拿到的牙冠沒有補細節，`manifest.json` 也沒有這兩個欄位。要寫成兩台通用，先看 `GET /` 的 `options`。
- **效果**（第二批 75 例 HeyGears 病例，沒有參與訓練，一次一個請求，和 HeyGears 技師的牙冠比）：
  - 咬合面起伏（越大越銳利）：HeyGears＋0.2 mm 0.123 → 0.139（多 12.6%，74/75 例變銳利），技師 0.157；v3 0.132 → 0.148。
  - 窩溝深度 0.986 → 1.078 mm（技師 1.107）；牙尖斜度 18.1° → 19.1°（技師 21.3°）。
  - 形態誤差不變（HeyGears 0.181 → 0.182 mm，47/75 例更接近技師）。
  - 逐頂點量，沒有任何一顆牙冠更靠近對咬牙。移動量平均 0.04 mm，最深約 0.19 mm（最多 0.33 mm）。
- **速度**：每顆多約 0.1 秒（只用 CPU）。

## 2026-11-03　HeyGears 牙冠模型：`crown_model=heygears`（先上嘉義）

嘉義（`https://ezai2.inteware.com.tw/pipeline`）07:30–07:35 換版：牙冠服務約 15 秒、pipeline 約 2 秒不能用，當時沒有 job 在跑。台中還沒有換。

- **新參數 `crown_model`**（網址參數，不是表單欄位）：`crown_model=heygears` 用 HeyGears 風格的牙冠模型生成；不帶就是原本的模型（v3）。
- **不帶新參數的呼叫完全不變**：換版前後各送 19 筆檢查 job（13 筆全口、1 筆單顎、5 筆無支台齒），牙冠和其他結果檔逐位元組相同；每筆時間也一樣（6 筆合計 25.45 → 25.43 秒）。
- HeyGears 模型是用 HeyGears 技師的 exocad 牙冠（191 例中能用的 186 例，加上原本的訓練資料）再訓練 v3 而成。**只學過小臼齒和大臼齒**（牙位第二碼 4–7）：前牙、犬齒、智齒帶了 `heygears` 也會用 v3 生成，並在 `warnings` 註明。
- **建議一起送 `occlusal_clearance=0.2`**：HeyGears 的設計習慣是牙冠和對咬牙留約 0.2 mm，模型自己學不到，要靠這個參數在生成後調整。
- **新欄位**：`manifest.json` 的 `backends.crown.model` 是這顆牙冠實際用的模型（`heygears` 或 `default`）。所有 job 都有；沒帶 `crown_model` 時是 `default`。
- 名稱打錯（例如 `heygear`）時 job 會失敗，`error` 列出這台有哪些模型。`GET /` 的 `options` 多了 `crown_model`，可以用它判斷一台主機認不認得這個參數。
- **台中還不認得 `crown_model`**：送了不會報錯、也沒有警告，拿到的是 v3 牙冠，`manifest.json` 也沒有 `backends.crown.model`。HeyGears 的 job 請先只送嘉義，並檢查 `backends.crown.model`。
- **效果**（第二批 75 例 HeyGears 病例，沒有參與訓練，和 HeyGears 技師的牙冠比）：
  - 去掉大小差異後的形態誤差：v3 0.214 → HeyGears 0.181 mm，少 15%；83% 的病例變好。
  - 咬進對咬牙的病例：v3 36 例；HeyGears 30 例；HeyGears 加 0.2 mm 間隙 10 例。
  - 近心鄰接區的高度補上和 HeyGears 之間 77% 的差距；頰舌側外形的凸出量這批沒有改善。
- **速度**（牙冠服務每顆，75 例、一次一個）：v3 2.61 秒、HeyGears 2.48 秒、HeyGears＋0.2 mm 2.85 秒。
- 同時上線：牙冠服務每個請求後會釋放記憶體，長時間執行更穩定。結果不受影響。

## 2026-10-08　前牙參考對側牙（`contralateral=true`）、牙冠邊緣過渡（兩台）

- `contralateral=true`（表單欄位）：前牙（牙位第二碼 1–3）的形狀擬合另一側的同名牙，每顆約多 2 秒。對側缺牙、也是支台齒或只掃半邊時不套用，原因寫在 `warnings` 與 `manifest.json` 的 `backends.crown.contralateral`。
- 不用送參數：牙冠外壁邊緣往內拉回超過 1 mm 時，改用 5 mm 的過渡，去掉頸部的垂直牆和轉角。`manifest.json` 多 `backends.crown.rim_pull_mm`、`rim_falloff_mm`。

## 2026-10-06／10-07　無支台齒、貼合鄰牙預設開、上顎前牙單顎替身（台中 10-06、嘉義 10-07）

- `no_abutment=true`：還沒有支台齒的位置（例如植體），搭配 `mode=margin_override` 與你畫的 margin。服務在 margin 裡放一個虛擬支台齒再生成牙冠，多回傳 `virtual_prep.ply`；牙冠只用外表面。
- `contact_fit`：**所有 job 預設開**。牙冠穿進鄰牙的那面牆會被整平、往回推最多 0.3 mm；推完還重疊的留給編修，並在 `warnings` 說明。每個 job 約多 0.6–1 秒。送 `contact_fit=false` 就和之前逐位元組相同。
- 單顎（`single_arch=true`）的上顎前牙（11–13、21–23）改用舌側斜面當對咬替身，結果和之前不同。

## 2026-09-30　台中也收 `.tri` 與 gzip

台中和嘉義一樣：口掃可以是 `.tri`，任何輸入都可以再加 `.gz`。

## 2026-09-24　嘉義收 gzip（`.gz`）

任何輸入（口掃、margin）都可以 gzip 後上傳，檔名加 `.gz`，例如 `upper.tri.gz`。用網址傳檔時，檔案的路徑也要照這樣命名。

## 2026-09-18　嘉義收 `.tri` 口掃

口掃除了 `.stl`、`.ply`、`.obj`，也可以是公司的 `.tri`（V1、V2）。結果和同一份口掃用 STL 送逐位元組相同，檔案只有 STL 的約 0.4 倍大。

## 2026-09-16　單顎（`single_arch=true`，兩台）

只送備牙那一顎。對咬用鄰牙高度的平面代替，每顆牙冠都會有一則警告：咬合面不是照真實咬合做的。

## 2026-09-01　margin 模式與網址傳檔（台中；嘉義 8 月底起）

- `mode=margin_only`（只預測 margin）、`mode=margin_override`（用你的 margin 生成牙冠，不跑 margin 模型）。
- `upper_stl_url`、`lower_stl_url`、`margin_pts_url`：給 https 網址（例如 S3 的 presigned URL），服務自己去抓，不必上傳整個檔案。
