# 舊 TSegNet Server 改接新服務：給 AI 的實作說明

文件版本：2026-12-30。讀者：負責改矯正軟體的同事和他的 AI。這份只講「從舊 TSegNet 改接、只做分牙」要做的事。

請把這三份一起給 AI：

| 文件 | 用途 | 在 eztest「AI分牙・排牙」分頁怎麼拿 |
|---|---|---|
| 舊 TSegNet 改接說明 | 這份 | 這個分頁右上角「下載 Markdown」 |
| API v2 串接文件（`api-v2.md`） | 完整的 API 規格 | 「API v2 串接文件」分頁右上角「下載 Markdown」 |
| `trimp_read.cpp` | 讀標記的 C++ 範例，下面會用到裡面的函式 | [下載](/docs/toothssm/trimp_read.cpp) |

## 目標

把「pscp 傳 `.pts` → TCP 8081 → pscp 抓結果」換成 HTTPS API。模型和權重沒變；編號規則和前後處理重寫過，所以結果會和舊的很接近，但不會逐點相同。

| | 舊 | 新 |
|---|---|---|
| 傳送 | pscp＋TCP 8081 | HTTPS：上傳 → 建 job → 查結果 |
| 輸入 | `upper_mod.pts`、`lower_mod.pts`，各 30,000 點 | 原始口掃網格，不減面、不取點、不用先擺正 |
| 輸出 | 30,000 行 `x,y,z,標記`，另有 `.png` | 每個**面**一個標記，順序和上傳的網格相同；不回傳座標 |
| 牙位 | 上顎 0–15、下顎 16–31 | FDI 11–48 |
| 牙齦 | -1 | 0 |
| 其他 | ≥100：重複編號的牙（`% 100` 是牙位） | 254：不屬於任何牙，當牙齦處理。同一個牙位不會再有第二顆 |

舊編號和 FDI 的對照：

| 舊 | FDI | 由 FDI 換回舊編號（d＝個位數） |
|---|---|---|
| 0–7 | 18→11 | 8 − d |
| 8–15 | 21→28 | 7 + d |
| 16–23 | 38→31 | 24 − d |
| 24–31 | 41→48 | 23 + d |

## 連線

| 站 | 網址 | 用途 |
|---|---|---|
| 測試站 | `https://test-ai.inteware.com.tw` | 開發時用 |
| 正式站 | `https://ai.inteware.com.tw` | 上線用 |

每個送到這兩個網址的請求都要帶三個 header：

- `CF-Access-Client-Id`、`CF-Access-Client-Secret`：另外提供，測試站和正式站不一定是同一組。
- `User-Agent`：自訂字串，例如 `EZOrtho/1.0`。用程式庫預設的會被擋（403）。

規則：

- 網址和這兩個值放在**可以替換的設定**，每家客戶會有自己的一組。不要寫死在程式裡，不要進 git，不要寫進 log。
- 上傳用的 `put_url` 是已簽名的 S3 網址：**不要**帶上面兩個 `CF-Access` header，也不要寫進 log。
- 驗證連線用 `GET /v2/status`，拿到 200 才算通。沒帶和帶錯憑證都是 403。

## 流程

### 1. 準備檔案

- 把口掃存成 `.tri` 再 gzip（`.tri.gz`），格式見下面 C++ 的 `tri_gz()`。兩顎合計約 4.5 MB，是 `.stl.gz` 的三到四成。
- `.stl.gz` 也收，只是比較大。不要送沒壓縮的 STL。
- **留著上傳的那一份網格（頂點、面的順序）**，結果要靠它對回去。

### 2. 上傳

- 每顎一次 `POST /v2/uploads`，body `{"filename": "upper.tri.gz"}`，回 `put_url`、`get_url`。再把檔案 `PUT` 到 `put_url`（15 分鐘內）。
- 副檔名決定格式，要寫對。檔名不要含病人姓名。
- PUT 要有 `Content-Length`，不要用 chunked。

### 3. 建 job

`POST /v2/jobs`，回 202：

```json
{"service": "toothssm",
 "job_id": "ezortho-<GUID>",
 "inputs": {"upper.scan": "<上顎的 get_url>", "lower.scan": "<下顎的 get_url>"},
 "params": {"steps": ["segment"], "seg": "tsegnet"}}
```

- `seg` 一定要寫 `tsegnet`；不寫會用另一種分牙（`ssm`）。
- 只有一顎就只給那一顎，另一顎的欄位不要出現。
- 回應的 `id` 和病例存在一起，之後回報問題要用。
- 每一筆新的 job 用新的 `job_id`。只有網路斷線、重送同樣內容時才用同一個，不會重複計算。

### 4. 等結果

- `GET /v2/jobs/{id}?wait=20`，重複到 `status` 是 `succeeded`、`failed` 或 `cancelled`。
- 這個請求最多會停 20 秒才回：HTTP 逾時設 60 秒，放在背景執行緒。

### 5. 讀標記

- `summary.labels.upper`、`summary.labels.lower`，是 base64 的 TRIMP v1。base64 解開 → 32 byte 檔頭 → zlib 解壓 → 每個面 1 byte。
- **不要下載 `result_url` 的 zip**：裡面有整份口掃，實測 9–17 MB。標記在回應裡，只有幾十到兩三百 KB。
- 例外：`summary` 超過 1 MB 時不會放進回應，`warnings` 會說明，這時才下載 zip 讀 `labels/<顎>.trimp`。
- 結果只保留 24 小時，讀到就存起來。

### 6. 顯示提醒

- `summary.issues` 每筆有 `level`、`teeth`、`message`（中文，可以直接顯示）。至少顯示 `error` 和 `warning`。
- `seg.number_unsure`：牙位編號不確定，請使用者確認。
- `input.jaw_mismatch`：上下顎可能放反。服務不會自動對調。

## 最容易做錯的事

- **標記屬於上傳的那一份網格。** 上傳後如果減面、補洞、刪碎片、重新排序或重新存檔，面的順序就對不上。檔頭裡有面數和指紋，讀的時候兩個都要檢查，不對就不要用。
- **指紋用 `float32` 座標算。** 記憶體裡是 `double` 時，先轉成 `float`，再用同一份 `float` 上傳和算指紋。
- 標記是每個**面**一個，不是每個頂點一個。
- `mode: "segment"` 是另一種呼叫方式，輸入和結果的欄位名稱都不同。這份說明不用它，不要混用。

## 錯誤處理

| 情況 | 處理 |
|---|---|
| 403 | 憑證或 `User-Agent` 不對。重送沒用 |
| 400、422 | 請求內容錯，看 `error.message`。重送沒用 |
| 503 | 現在沒有主機能做，照 `Retry-After` 等（30 秒）再送 |
| 連線中斷、逾時 | 用同一個 `job_id`、同樣的內容重送 |
| `status: failed`，`input_fetch_failed` | 網址過期，重新上傳，用新的 `job_id` 再送 |
| `status: failed`，`input_rejected` | 檔案或參數有問題，把 `error.message` 顯示給使用者 |
| `status: failed`，`host_failed` | 服務已經換主機重試過，請使用者稍後再送 |

時間：分牙計算約 2–4 秒，加上準備和傳檔 1.5–3 秒，不含上傳。前面有別的單、或派到剛開機的雲端主機時會更久（分牙要 20–30 秒）。

## 接到 EZOrtho 現有流程（改動最小的做法）

以下檔名和函式名是 2026-09-16 的版本（`d61511bf7`），請以實際程式為準。

### 改哪裡

- 舊結果由 `EZOrtho/AIDefineUpdater.cpp` 的 `LoadCloudPoints…()` 讀進 `AI_PtPond`（`map<int, vector<Point3fd>>`，舊編號 → 點）。後面取邊界、算牙軸都只看 `AI_PtPond`，所以只要**換掉產生 `AI_PtPond` 的部分**，後面的流程都不用動。
- 目前有兩條路：`Execute()`＋`LoadCloudPoints()`（連伺服器）、`Execute_byLocalCPU()`＋`LoadCloudPoints_byLocalCPU()`（跑本機的 `inference_standalone.exe`）。新服務是第三條，做法相同。
- `AICrownDefineModule`：新增一個函式，做上面流程 1–4。原來的減面取點（`PreparePointsData`）、pscp、TCP 不再需要。
- `AIDefineUpdater`：新增一個函式，用下面的 `old_points()` 把標記換成舊編號的點，填進 `AI_PtPond`（上下顎各呼叫一次）。
- 後面的程式把每個點對到最近的網格頂點，所以點數比以前多沒有關係；少於 300 點的牙會被跳過，這點和以前一樣。
- 建議保留舊路徑，用設定切換，比對過結果再拿掉。

### 編譯

- 專案是 v141、`/clr`。`trimp_read.cpp` 只有 `main` 用到 C++17，其他函式 C++14 就能編譯。
- 有 include `windows.h` 又沒定義 `NOMINMAX` 時，`std::min(...)` 要寫成 `(std::min)(...)`。
- zlib 要 1.2 以上的 64 位元版。`ExtLibs/x64/…/iges/zlib.lib` 不能用：它其實是 32 位元的 1.1.3。
- 可以用 `ExtLibs/x64/include/Geogram/geogram/third_party/zlib/` 的原始碼（1.2.8）：把 `adler32`、`compress`、`crc32`、`deflate`、`inffast`、`inflate`、`inftrees`、`trees`、`uncompr`、`zutil` 這 10 個 `.c` 加進專案，這幾個檔關掉 `/clr` 和先行編譯標頭，include 路徑加 `ExtLibs/x64/include/Geogram`；程式裡寫 `#include <geogram/third_party/zlib/zlib.h>`。

### 程式

```cpp
// 從 trimp_read.cpp 複製 get、Mesh、Sha256、fingerprint、read_trimp（不要複製 main）。需要 zlib。
#include <zlib.h>
#include <algorithm>
#include <cstdint>
#include <cstring>
#include <map>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

// 要上傳的 .tri.gz（.tri V1：頂點數、面數、float32 座標、uint32 索引，little-endian）。
// m 就是之後給 read_trimp、old_points 的那一份，不要再改。
static std::vector<uint8_t> tri_gz(const Mesh& m) {
    uint32_t n[2] = {uint32_t(m.v.size() / 3), uint32_t(m.f.size() / 3)};
    std::vector<uint8_t> raw(8 + 4 * (m.v.size() + m.f.size()));
    std::memcpy(raw.data(), n, 8);
    std::memcpy(raw.data() + 8, m.v.data(), 4 * m.v.size());
    std::memcpy(raw.data() + 8 + 4 * m.v.size(), m.f.data(), 4 * m.f.size());

    z_stream z = {};
    if (deflateInit2(&z, 6, Z_DEFLATED, 15 + 16, 8, Z_DEFAULT_STRATEGY) != Z_OK)   // 15 + 16 = gzip
        throw std::runtime_error("deflateInit2 failed");
    std::vector<uint8_t> out(deflateBound(&z, uLong(raw.size())) + 32);
    z.next_in = raw.data();
    z.avail_in = uInt(raw.size());
    z.next_out = out.data();
    z.avail_out = uInt(out.size());
    int r = deflate(&z, Z_FINISH);
    out.resize(z.total_out);
    deflateEnd(&z);
    if (r != Z_STREAM_END) throw std::runtime_error("gzip failed");
    return out;
}

static std::vector<uint8_t> base64_decode(const std::string& s) {
    std::vector<uint8_t> out;
    uint32_t bits = 0;
    int n = 0;
    for (char c : s) {
        int v = c >= 'A' && c <= 'Z' ? c - 'A' : c >= 'a' && c <= 'z' ? c - 'a' + 26
              : c >= '0' && c <= '9' ? c - '0' + 52 : c == '+' ? 62 : c == '/' ? 63 : -1;
        if (v < 0) continue;                                   // '='、換行
        bits = bits << 6 | uint32_t(v);
        if ((n += 6) >= 8) out.push_back(uint8_t(bits >> (n -= 8)));
    }
    return out;
}

// FDI 11–48 -> 舊編號 0–31；其他（牙齦 0、254）-> -1
static int old_index(int fdi) {
    int q = fdi / 10, d = fdi % 10;
    if (d < 1 || d > 8) return -1;
    return q == 1 ? 8 - d : q == 2 ? 7 + d : q == 3 ? 24 - d : q == 4 ? 23 + d : -1;
}

// 每個面的標記 -> 舊編號的點，加進 pond（就是 AI_PtPond；Point 用 Point3fd）。
// 一個頂點的牙位，取它周圍的面最多的那一種。
template <class Point>
static void old_points(const Mesh& scan, const std::vector<uint8_t>& labels, std::map<int, std::vector<Point>>& pond) {
    std::vector<std::pair<uint32_t, int>> at;                  // (頂點, 舊編號)
    at.reserve(scan.f.size());
    for (size_t i = 0; i < scan.f.size(); ++i) at.emplace_back(scan.f[i], old_index(labels[i / 3]));
    std::sort(at.begin(), at.end());
    for (size_t i = 0; i < at.size();) {
        uint32_t v = at[i].first;
        int best = -1;
        size_t most = 0;
        while (i < at.size() && at[i].first == v) {
            size_t j = i;
            while (j < at.size() && at[j] == at[i]) ++j;
            if (j - i > most) { most = j - i; best = at[i].second; }
            i = j;
        }
        if (best >= 0) pond[best].push_back(Point(scan.v[3 * v], scan.v[3 * v + 1], scan.v[3 * v + 2]));
    }
}

// 用法（每顎一次）：
//     Mesh scan = ...;                                        // 由 mesh_upper 轉成 float，照面的順序
//     std::vector<uint8_t> body = tri_gz(scan);               // PUT 到 put_url
//     ...建 job、等到 succeeded...
//     std::vector<uint8_t> labels = read_trimp(base64_decode(summary_labels_upper), scan);   // 面數、指紋不對會丟例外
//     old_points(scan, labels, AI_PtPond);
```

## 可以直接執行的參考（Python 標準函式庫）

行為以這支為準；C++ 接好後，可以拿同一份口掃比對兩邊每個牙位的面數。

```python
"""python tsegnet_client.py upper.tri.gz lower.tri.gz      （.stl.gz、.ply.gz、.obj.gz 也可以；只有一顎時另一個寫 -）

環境變數：AI_BASE（預設測試站）、AI_CF_ID、AI_CF_SECRET
"""
import base64, collections, json, os, struct, sys, time, urllib.error, urllib.request, uuid, zlib

BASE = os.environ.get("AI_BASE", "https://test-ai.inteware.com.tw").rstrip("/")
UA = "EZOrtho-migration-test/1.0"
AUTH = {"CF-Access-Client-Id": os.environ["AI_CF_ID"], "CF-Access-Client-Secret": os.environ["AI_CF_SECRET"],
        "User-Agent": UA, "Content-Type": "application/json"}


def call(method, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    for attempt in range(5):
        try:
            req = urllib.request.Request(BASE + path, data=data, headers=AUTH, method=method)
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.loads(r.read() or b"null")
        except urllib.error.HTTPError as e:
            text = e.read(2000).decode("utf-8", "replace")
            if e.code != 503 or attempt == 4:                      # 其他 HTTP 錯誤重送沒用
                raise SystemExit(f"{method} {path}: HTTP {e.code} {text}")
            time.sleep(int(e.headers.get("Retry-After") or 30))
        except OSError:                                            # 斷線、逾時：同樣的內容再送
            if attempt == 4:
                raise
            time.sleep(2 * (attempt + 1))


def upload(path, jaw):
    name = jaw + "." + os.path.basename(path).split(".", 1)[1]     # 只留副檔名，不把原檔名送出去
    u = call("POST", "/v2/uploads", {"filename": name})
    with open(path, "rb") as fh:
        body = fh.read()
    req = urllib.request.Request(u["put_url"], data=body, method="PUT", headers={"User-Agent": UA})
    urllib.request.urlopen(req, timeout=600).close()               # S3 的網址：不帶 CF-Access
    return u["get_url"]


def decode_trimp(b):
    magic, version, element, jaw, codec, count, fingerprint, size, crc, _ = struct.unpack_from("<4sBBBBI8sIII", b)
    if magic != b"TRMP" or version != 1 or element != 0:
        raise ValueError("not TRIMP v1 face labels")
    labels = b[32:32 + size]
    if codec == 1:
        labels = zlib.decompress(labels)
    if len(labels) != count or zlib.crc32(labels) != crc:
        raise ValueError("the labels are damaged")
    return labels, fingerprint                                     # labels[i] 是第 i 個面


def segment(paths):
    inputs = {f"{jaw}.scan": upload(p, jaw) for jaw, p in paths.items()}
    job = call("POST", "/v2/jobs", {"service": "toothssm", "job_id": f"ezortho-{uuid.uuid4()}", "inputs": inputs,
                                    "params": {"steps": ["segment"], "seg": "tsegnet"}})
    print("job", job["id"])                                        # 和病例存在一起
    while job["status"] not in ("succeeded", "failed", "cancelled"):
        job = call("GET", f"/v2/jobs/{job['id']}?wait=20")
    if job["status"] != "succeeded":
        raise SystemExit(f"{job['status']}: {job.get('error')}")
    return job


if __name__ == "__main__":
    job = segment({jaw: p for jaw, p in zip(("upper", "lower"), sys.argv[1:3]) if p != "-"})
    for issue in job["summary"].get("issues") or []:
        print(issue["level"], issue["code"], issue["message"])
    for jaw, text in job["summary"]["labels"].items():
        labels, _ = decode_trimp(base64.b64decode(text))
        n = collections.Counter(labels)
        print(jaw, len(labels), "faces;", "gum", n.pop(0, 0), "none", n.pop(254, 0), dict(sorted(n.items())))
```

## 驗收

1. `GET /v2/status` 回 200。
2. 上面的 Python 用測試站跑一例，每個牙位都有面數。
3. C++ 和 Python 跑同一份口掃，每個牙位的面數相同。
4. 故意拿另一份口掃配這份標記，程式要拒絕（面數或指紋不對）。
5. 只送一顎、上下顎放反、口掃有缺牙，各試一例：不會當掉，提醒有顯示。
6. log 裡搜尋不到 `CF-Access-Client-Secret` 的值，也沒有 `put_url`。
