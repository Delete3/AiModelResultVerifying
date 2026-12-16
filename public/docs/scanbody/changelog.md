# 掃描桿定位 API 更新內容

最新的一版在最上面。每次 API 更新都會在這裡加一節，並同步更新「API 串接文件」。這裡的 API 是掃描桿定位：上傳掃描治具，回傳每支掃描桿的種類、植體位置和軸向。經 AI 分派器（`https://ai.inteware.com.tw`）呼叫，和牙冠設計同一把 Service Token。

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
