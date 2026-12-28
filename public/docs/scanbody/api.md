# 掃描桿定位 API 串接說明

文件版本：2026-12-28（**預設改成 AI 版**；模型庫 `ezai-20261228`：Osstem 的位置修正 4 mm；軸向可能反了的一律 `needs_review`、警告 `axis_reversed`）。之前：2026-12-22（請保管 `job_id`，見改接清單第 7 項）、2026-12-16（模型庫 `ezai-20261216`）。每次 API 更新的內容，見同一處的「更新內容」（changelog.md）。

上傳一份裝了掃描桿的掃描（掃描治具，或口內裝了掃描桿的那一顎），服務找出每支掃描桿：是模型庫裡哪一種、植體平台的位置和軸向。人在畫面上確認後，把位置和軸向送進牙冠設計的 `mode: stump` 做支台齒，取代人工點三點。

**請呼叫 AI 分派器正式站 `https://ai.inteware.com.tw`。** 和牙冠設計同一個網址、同一把 Service Token、同一套上傳與 job 端點；這裡只寫掃描桿特有的部分，共用的部分見「牙冠設計」分頁的「API 串接文件」（〈連線與認證〉〈使用流程〉〈job 狀態〉〈錯誤與限制〉）。

- 跑在 CPU（每台主機的 ezai-scanbody；主機都不能用時開雲端 CPU）。主機的牙冠名額滿了、GPU 出錯時照樣收，也不影響同一台的牙冠時間。
- 不送 `method` 就是 AI 版（2026-12-28 起；之前是規則版）。呼叫端不用改。要先試還沒上正式站的新功能，請跟我們要測試端點。

## 改接清單

每一項都寫了怎麼確認接好了，請在正式站逐項確認（用沒有病人資料的治具掃描即可）。

| # | 以前 | 請改成 | 怎麼確認接好了 |
|---|---|---|---|
| 1 | 使用者在畫面上點三點定出植體 | 先送一筆 `mode: scanbody`（約 2–4 秒），把結果疊在掃描上讓人確認（見「使用流程」） | 畫面上看得到每支掃描桿的模型疊在掃描上，標出種類和狀態 |
| 2 | 不知道治具上有幾支 | 從工單帶 `params.expected`（植體數量） | 故意送少 1 的 `expected`，出現 `more_than_expected` 警告 |
| 3 | 每支都當成確定 | 依 `status` 和 `platform` 處理（見「畫面怎麼處理」）：只有 `confirmed` 且 `platform: library` 的可以直接用；其他要人確認或照舊手動三點 | 送 `classes` 只給不對的種類（例如治具上是 `01`，送 `"03"`）：那支不會是 `confirmed`（會是 `unknown_class`），畫面標成要確認或手動三點 |
| 4 | 自動找漏了就只能手動 | 讓使用者在漏掉的掃描桿頂面點一下，送 `params.seed` 只找那一支 | 點一下後補出那一支 |
| 5 | 三點算出的位置、軸向自己換算 | 確認過的那支，`implant_position`、`implant_axis` 寫成 `"x,y,z"` 直接送進 `mode: stump`（不用轉座標，見「接到支台齒」） | 支台齒 job 的 `manifest.json` 有 `stump.implant`，`stump.axis_source` 是 `implant_axis` |
| 6 | — | 拿到答案就 `DELETE /v2/jobs/{id}` | job 查不到（404） |
| 7 | — | 每筆 job 的 `job_id` 和病例存在一起，建議至少保留半年，失敗的也要存（見「保管 `job_id`」） | 在你們的系統打開一個舊病例，查得到每一筆的 `job_id` |

第 1、3、5、6、7 項請一定要接；第 2、4 項強烈建議。

## 使用流程

1. **放掃描**：`POST /v2/uploads`，body `{"filename": "jig.stl.gz"}`，把檔案 `PUT` 到 `put_url`（同牙冠設計；STL，二進位或 ASCII，建議 gzip）。檔名請不要含病人姓名。
2. **找掃描桿**：`POST /v2/jobs`，回應的 `id` 是 job id，**請和病例存在一起**（見「保管 `job_id`」）：

   ```json
   {"job_id": "<你的編號>", "mode": "scanbody",
    "inputs": {"scans": ["<get_url>"]},
    "params": {"expected": 2}}
   ```

3. **等結果**：`GET /v2/jobs/{id}?wait=20` 直到 `status` 是 `succeeded` 或 `failed`。答案直接在 job 的 `result`，**沒有 zip**。
4. **讓人確認**：用 `transform` 把模型庫的模型疊在掃描上，依「畫面怎麼處理」標示；漏掉的用 `seed` 補找（再送一筆，步驟 2–3）。
5. **刪除**：`DELETE /v2/jobs/{id}`，之後就不能再取得結果。沒刪的話，24 小時後也不能再取得，要留的結果請自己存。
   - 每筆單的輸入、參數與結果，我們會另存一份在自己的 AWS（東京），刪單以後也還在，只用來查你們回報的問題。回報時要給 `job_id`，所以刪單以後也請留著它（見「保管 `job_id`」）。
6. **做支台齒**：每支確認過的植體送一筆牙冠設計的 `mode: stump`，見「接到支台齒」。

## 保管 `job_id`

**請把每筆 job 的 `job_id` 和病例存在一起，建議至少保留半年。** 之後回報問題時，我們靠它找到當時那一筆的口掃、參數和結果，重做一次來查原因。沒有 `job_id`，只能靠時間去猜是哪一筆，常常查不出原因。

- **存哪一個**：建 job 時回應裡的 `id`。你們自己給 `job_id` 時就是同一個，但不能用的字元會換成 `_`、超過 64 字會截掉，所以以回應的 `id` 為準。
- **每一筆都要存，失敗的也要**：同一個病例通常有好幾筆（例如找掃描桿、用 `seed` 補找、之後的支台齒），請一起記下是哪一步、什麼時候送的。
- **每一筆新的 job 用新的 `job_id`**：同一個只用在網路斷掉、重送同樣內容的時候。重複使用的話，一個 `job_id` 會對到好幾筆，不知道是哪一筆。
- `job_id` 請不要含病人姓名。
- **回報問題時請給**：`job_id`、正式站還是測試站、送出的時間、哪一支掃描桿、看到什麼問題（有截圖更好）。

為什麼隔很久還查得到：從 2026-12-22 10:52 起，每筆單的輸入、參數與結果，我們會另存一份在自己的 AWS（東京），刪單以後、24 小時以後都還在，只用來查你們回報的問題。那之前的單沒有保存。要刪掉保存的那一份，也請把 `job_id` 告訴我們。

## 參數

`inputs.scans`：一個網址（只收一份掃描）。

| `params` | 必填 | 說明 |
|---|---|---|
| `expected` | 建議送 | 治具上有幾支植體（1–16，工單知道）。AI 版找到的比這少時，由規則版補找漏掉的（`retried: true`，補到的那支 `source` 是 `rule`）；還是不夠或比這多都加警告 |
| `classes` | 否 | 只回答這些種類，逗號分隔（例如 `"01,04"`，工單知道用了哪種掃描桿時）。其他種類照樣比對：形狀更像別種的會標 `needs_review`，不會硬說成這種 |
| `seed` | 否 | 使用者在畫面上點一下掃描桿頂面：`"x,y,z,nx,ny,nz"`（點的位置、該處的法向量，掃描的座標）。只在那裡找一支 |
| `method` | 否 | **請不要送**（預設 `ai`；`rule` 是 2026-12-28 以前的規則版，只給比較用） |

`deadline_s` 預設 90 秒。

## 結果

`result`（直接放在 job 裡）：

```json
{"mode": "scanbody", "method": "ai", "method_used": "ai",
 "scanbodies": [{"class": "01", "status": "confirmed", "source": "ai",
                 "fit": 0.93, "rms_mm": 0.021, "gap": 0.41,
                 "implant_position": [12.31, -4.02, 7.88], "implant_axis": [0.05, -0.12, 0.99],
                 "model_origin": [12.31, -4.02, 7.88], "platform": "library",
                 "transform": [[...], [...], [...], [0, 0, 0, 1]],
                 "scores": [{"class": "01", "fit": 0.93, "score": 0.812},
                            {"class": "02", "fit": 0.71, "score": 0.47}]}],
 "expected": 2, "retried": false,
 "warnings": [],
 "library": "ezai-20261228", "classes": ["01", "02", "03", "04", "O_M_M", "O_R_M"],
 "triangles": 1130412, "timing": {"total_s": 2.4}}
```

| 欄位 | 說明 |
|---|---|
| `scanbodies[]` | 每支一列，照掃描的 x 座標由小到大排 |
| `class` | 模型庫的種類：`01`（Inteware）、`02`（TDS）、`03`（5Axis）、`04`（5Axis mini）、`O_M_M`（Osstem TS Mini）、`O_R_M`（Osstem TS Regular）。AIrDesign 的 `AdditionalScanbody` 有同樣的模型：`class`＝xml 的 `Path` 去掉 `.stl`。植體廠牌、口徑分不出來，請由工單提供 |
| `status` | `confirmed`（確定）、`needs_review`（要人確認：兩種很像、形狀更像不在 `classes` 裡的種類、軸向可能反了，或這種掃描桿的平台位置還沒確認）、`unknown_class`（模型庫裡沒有夠像的） |
| `source` | 這支是誰找到的：`ai`、`rule`（規則版補找）、`seed`（使用者點的） |
| `platform` | `library`：`implant_position` 就是植體平台中心（模型庫 `ezai-20261228` 的 6 種都是）。`unknown`：位置是模型的原點、**不是平台中心**，`status` 一律 `needs_review`（模型庫裡平台還沒確認的種類才會這樣，現在沒有） |
| `implant_position`、`implant_axis` | 植體平台中心（mm）和軸向（單位向量，從植體指向牙冠），掃描的座標 |
| `model_origin` | 模型原點在掃描上的位置（`platform: library` 時和 `implant_position` 相同） |
| `transform` | 模型庫的模型到掃描的 4×4 矩陣，畫面上疊模型用。列優先，座標是送上去那份掃描的原始座標。當 AIrDesign 的 `scanbodyData.matrix` 用時：`oriScanStraightenMatrix` × `transform`；THREE 用 `new THREE.Matrix4().set(...transform.flat())`，不要用 `fromArray`（那是行優先） |
| `fit`、`rms_mm`、`gap`、`scores` | 疊合的好壞、和第二像的差距、最像的 3 種。給人看用，`status` 已經依這些判好 |
| `warnings` | `{"code", "message"}`，見下表。也列在 job 的 `warnings`（文字） |
| `library` | 模型庫版本。換模型或平台位置時版本號會變，請和結果一起記下 |

| 警告 `code` | 意思 | 畫面上 |
|---|---|---|
| `none_found` | 一支都沒找到 | 請使用者點 `seed`，或照舊手動三點 |
| `fewer_than_expected` | 比 `expected` 少 | 提示還有幾支沒找到，請點 `seed` 補 |
| `more_than_expected` | 比 `expected` 多 | 請使用者刪掉多的 |
| `not_confirmed` | 有 `needs_review` 或 `unknown_class` | 那幾支要人確認 |
| `axis_reversed` | 有軸向可能上下顛倒的（`message` 寫是第幾支），那幾支一定不是 `confirmed` | 請使用者看疊上的模型是不是反了；反了就點 `seed` 重找，或手動三點 |
| `ai_found_none` | AI 一支都沒找到，這次是規則版的答案（`method_used: rule`） | 請使用者多看一眼 |
| `platform_unknown` | 有平台位置還沒確認的種類（現在的模型庫沒有） | 那幾支照舊手動三點 |

## 畫面怎麼處理

| 情況 | 處理 |
|---|---|
| `confirmed`＋`platform: library` | 疊上模型、標成確定；使用者看過沒問題就可以直接用 |
| `needs_review`＋`platform: library` | 標成要確認，列出 `scores` 前兩名；使用者選對種類、確認疊合後才用 |
| `platform: unknown` | 可以疊上模型幫忙看位置，但**不要拿 `implant_position` 做支台齒**：照舊手動三點（現在的模型庫沒有這種種類） |
| `unknown_class` | 模型庫沒有這種掃描桿：手動三點 |
| 數量不對、沒找到 | 見上面的警告表 |

## 接到支台齒

- **不用轉座標**：治具掃描和牙齦隧道的口掃在同一個座標系（實測最近點距離中位數 0–0.06 mm）。`implant_position`、`implant_axis` 寫成 `"x,y,z"` 直接放進 `mode: stump` 的 `params`：

  ```json
  {"mode": "stump",
   "inputs": {"upper_stl_url": "…", "lower_stl_url": "…", "margin_pts": "…"},
   "params": {"fdi": "26", "stump_shape": "library",
              "implant_position": "12.31,-4.02,7.88", "implant_axis": "0.05,-0.12,0.99"}}
  ```

- 例外：送 `auto_orient: false`（口掃已經轉過）時，這兩個值也要用同一個旋轉轉過（`implant_axis` 只轉不平移）。
- 只送 `platform: library` 而且使用者確認過的那支。
- **Osstem（`O_M_M`、`O_R_M`）只適用 Long（12 mm）的掃描桿。** 口掃裡裝的如果是 Short（8 mm），`implant_position` 會低（往植體方向）4 mm，而兩種露出的部分一樣，服務分不出來。請由工單確認長短；是 Short 的請照舊手動三點。
- Osstem 的位置在 2026-12-28 修正過：之前的答案（`library` 是 `ezai-20261216`）`O_R_M` 高了 4.0 mm、`O_M_M` 高了 4.1 mm。請重找一次，不要沿用舊的位置。AIrDesign 疊模型用的檔案也要是 2026-12-24 的新檔（GitLab MR !2598），否則畫面會差 4 mm。
- `implant_axis` 決定支台齒立起的方向（沒送 `insertion_axis` 時）；`implant_position` 目前只記錄在 `manifest.json` 的 `stump.implant`，離 margin 太遠時加警告（可能是座標系不對）。參數的完整說明見「牙冠設計」分頁的「API 串接文件」〈無支台齒與支台齒〉。

## 錯誤與限制

- 掃描讀不了（格式不對、空的）或參數不對 → job `failed`、`input_rejected`。`params` 格式錯（`expected` 不是 1–16 的整數、`seed` 不是 6 個數字）在建單時就回 422。
- 找不到不算失敗：job `succeeded`、`scanbodies` 是空的、警告 `none_found`。
- 其他錯誤（`retryable`、530、429）的處理和牙冠設計相同。

## 速度

2026-12-28 實測（AI 版）：

- 服務本身，實驗室 5 份口掃（4.8–12.8 MB）：95 中位數 2.0 秒、p90 3.3 秒；101 中位數 1.7 秒、p90 2.8 秒。之前的規則版是 0.9 秒，每筆多約 1 秒。
- 正式站，從送單到拿到答案，不含上傳，10.4 MB 的治具：中位數 4.0 秒、最慢 4.7 秒（10 筆；規則版是 1.6 秒）。這份治具的表面特別大，一般口掃比較快。
- 要補找時（找到的比 `expected` 少）約多 0.5–2.5 秒。
- 主機都不能用、改開雲端時：同一份治具服務本身約 4–6 秒，第一筆再多約 5 秒。

## 範例程式

接著牙冠設計「範例程式」的 `upload`、`run`、`delete`（同一個 `BASE`、`H`）：

```python
# 1. 找掃描桿
jig = upload("jig.stl", "jig.stl.gz")
s = run({"mode": "scanbody", "inputs": {"scans": [jig]}, "params": {"expected": 2}})
delete(s)                                    # 答案在 s["result"]，拿到就刪
res = s["result"]
for w in res["warnings"]:
    print(w["code"], w["message"])           # 請顯示給使用者

# 2. ……在畫面上用 transform 疊模型給人確認；漏掉的用 seed 補找：
#    run({"mode": "scanbody", "inputs": {"scans": [jig]},
#         "params": {"seed": "x,y,z,nx,ny,nz"}})

# 3. 確認過、平台已知的那支做支台齒
fmt = lambda v: ",".join(f"{x:.4f}" for x in v)
for b in res["scanbodies"]:
    if b["platform"] != "library" or b["status"] != "confirmed":
        continue                             # 要人確認，或照舊手動三點
    params = {"fdi": "26", "stump_shape": "library",
              "implant_position": fmt(b["implant_position"]),
              "implant_axis": fmt(b["implant_axis"])}
    # run({"mode": "stump", "inputs": {...}, "params": params}) ……同牙冠設計
```
