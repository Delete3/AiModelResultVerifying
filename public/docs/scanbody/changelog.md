# 掃描桿定位 API 更新內容

最新的一版在最上面。每次 API 更新都會在這裡加一節，並同步更新「API 串接文件」。這裡的 API 是掃描桿定位：上傳掃描治具，回傳每支掃描桿的種類、植體位置和軸向。經 AI 分派器（`https://ai.inteware.com.tw`）呼叫，和牙冠設計同一把 Service Token。

## 2026-12-28　預設改成 AI 版；Osstem 的位置修正 4 mm；軸向反了會標「要確認」

**呼叫方式沒有變，不用改程式。** 請看一下 Osstem 的部分。

- **預設改成 AI 版**：不送 `method` 時由 AI 找掃描桿，再用同一套比對定出種類、位置和軸向。51 份口掃、63 支：AI 版全對；規則版反了 1 支、漏了 2 支。這些口掃大多是 AI 的訓練資料，新案例如果有問題請告訴我們。
  - 送了 `expected` 而 AI 找到的比較少時，由規則版補找漏掉的（`retried: true`，補到的那支 `source` 是 `rule`）。
  - 每筆多約 1 秒：實驗室 5 份口掃的中位數從 0.9 秒變成 1.7–2.0 秒。
- **模型庫 `ezai-20261228`：Osstem 的位置修正**。`O_R_M` 往植體方向移 4.0 mm、`O_M_M` 移 4.1 mm。形狀、軸向、種類的判斷都沒有變，`01`–`04` 也沒有變。
  - 之前（`library` 是 `ezai-20261216`）定位過的 Osstem 案例，植體位置高了約 4 mm，請重找一次。
  - AIrDesign 疊模型用的檔案要是 2026-12-24 的新檔（GitLab MR !2598），否則畫面會差 4 mm。
  - **只適用 Long（12 mm）的掃描桿**。裝的是 Short（8 mm）時位置會低 4 mm，服務分不出長短，請由工單確認。
- **軸向可能上下顛倒的，一律 `needs_review`**，加警告 `axis_reversed`（`message` 寫是第幾支）。以前有一筆軸向反了卻標成 `confirmed`。

## 2026-12-22　請保管 `job_id`；每筆單會另存一份，只用來查問題

**呼叫方式和速度都沒有變。**

- **請把每筆 job 的 `job_id` 和病例存在一起，建議至少保留半年**，失敗的也要存。之後回報問題時給我們 `job_id`，就找得到當時的口掃、參數和結果，可以重做一次來查原因；沒有的話，常常查不出是哪一筆。細節見「API 串接文件」的「保管 `job_id`」。
- 從 2026-12-22 10:52 起，經分派器的每筆單，輸入、參數與結果我們會另存一份在自己的 AWS（東京），刪單以後、24 小時以後都還在，只用來查你們回報的問題。
- `DELETE /v2/jobs/{id}` 照舊：馬上回 204，結果就不能再下載。
- 要刪掉保存的那一份，也請把 `job_id` 告訴我們。

## 2026-12-16　模型庫 `ezai-20261216`：Osstem TS 也回平台位置

- **`O_M_M`（Osstem TS Mini）、`O_R_M`（Osstem TS Regular）**：改成和 `01`–`04` 一樣，模型原點就是植體平台（`platform: library`），形狀確定時回 `confirmed`，可以直接用。以前一律是 `needs_review`、警告 `platform_unknown`。
- 平台位置之後看實際案例調整：第一批 Osstem 單請特別留意支台齒的高度，有問題請告訴我們。
- **AIrDesign 的掃描桿模型庫**（`AdditionalScanbody`）加入同樣的兩個模型（GitLab MR !2584）。`class`＝xml 的 `Path` 去掉 `.stl`；`transform` 怎麼當 `scanbodyData.matrix` 用，見「API 串接文件」〈結果〉。
- 其他欄位、速度不變；`result.library` 從 `ezai-20261214` 變成 `ezai-20261216`。

## 2026-12-14　正式站開放 `mode: scanbody`

- **新功能**：`POST /v2/jobs` 送 `mode: scanbody`，約 1.6 秒回傳每支掃描桿的 `class`、`status`、`implant_position`、`implant_axis`、`transform`（疊模型用）。答案在 job 的 `result`，沒有 zip。
- **模型庫 `ezai-20261214`**：`01`–`04`（Inteware、TDS、5Axis、5Axis mini）的平台位置已知（`platform: library`），位置就是植體平台中心。`O_M_M`、`O_R_M` 的平台位置還在確認（`platform: unknown`、一律 `needs_review`），請照舊手動三點。
- **接到支台齒**：確認過的那支，位置與軸向寫成 `"x,y,z"` 直接送進 `mode: stump` 的 `implant_position`、`implant_axis`，不用轉座標。
- 請照「API 串接文件」最前面的「改接清單」接。
