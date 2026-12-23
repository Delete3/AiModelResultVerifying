// What went wrong in the AI分牙・排牙 tab, in Chinese, with what to do about it. The services' own words
// (often English, or a code) are kept under it for whoever has to look into it.

/** An error whose message is already meant for the person: shown as it is. */
class OrthoError extends Error {}

/** The person pressed 取消. */
class OrthoCancelled extends Error {}

// tooth_ssm's own codes since 2026-12-23 whose text is Chinese already and says what to do; the script's English
// follows in brackets: 「too_few_teeth: 下顎只分到 3 顆牙（36、37、46），…（align refused: …）」, or from a box asked
// directly 「too_few_teeth（排牙）：…」. Here: what more there is to try in this tab.
const SAID = /\b(no_teeth|too_few_teeth|frame_refused)(?:（[^）]*）)?\s*[:：]\s*(.+?)（(?=[A-Za-z_])/;
const SAID_ADVICE = {
  no_teeth: '檔案沒有放錯的話，換別的分牙方法再試',
  too_few_teeth: '也可以換別的分牙方法再試',
};
const FRAME_ADVICE = '這兩個方向在排牙「進階」的「指定座標系」';

/** What the checks of the steps before had found, at the end of a failure's message. */
const FOUND = /先前的檢查：([^\n]+)/;

// first match wins; tested against the message the API clients made
const REASONS = [
  [/host_failed/, '主機算到一半出錯（已自動換一台重做，還是失敗）', '等一下再按一次；還是一樣就改用別的方法'],
  [/CUDA (error|out of memory)|OutOfMemoryError|exited with (-9|137)\b/, '主機的記憶體不夠，或 GPU 出錯', '等一下再按一次，或換一台主機'],
  // production's tooth_ssm until it has those codes: the English alone
  [/need >=4 teeth|align refused: .*no crowns/, '分到的牙不到 4 顆，排不了', '檢查口掃是不是完整，或換別的分牙方法再試'],
  [/both anterior/, '分到的牙定不出前後方向（要有前牙，也要有後牙）', '檢查分牙，或換別的分牙方法再試'],
  [/negative x side(?! of the frame)/, '左右相反：口掃是鏡像，或牙號左右標反', '檢查口掃和分牙'],
  [/crowns are closed|no crown has an open boundary/, '牙冠是封閉的，看不出咬合面朝哪邊', '把兩顎擺到咬合位置，或勾「指定座標系」填方向'],
  [/align_failed|73_align\.py exited/, '排牙的程式出錯，可能是某顆牙分錯或不完整', '檢查分牙，或換別的分牙方法再排；還是一樣就把下面這行交給管理的人'],
  [/\b403\b/, '這個 viewer 連服務用的憑證失效了', '請告訴管理的人，重試沒有用'],
  [/no_capacity/, '現在沒有主機可以做（兩台都停了，或都在忙）', '等一兩分鐘再按一次'],
  [/input_fetch_failed/, '主機抓不到上傳的檔案（網址過期或網路斷了）', '再按一次，會重新上傳'],
  [/deadline_exceeded/, '超過時限還沒做完', '主機可能很忙，等一下再按一次'],
  [/超過 .*(分鐘|秒).*完成/, '等太久還沒做完', '主機可能很忙，按「檢查服務」看看'],
  [/align refused/, '座標系和牙齒的方向相反，排牙服務拒絕', '檢查「指定座標系」的兩個方向，或不要指定'],
  [/conflicting_params/, '選項互相衝突，服務拒絕', '看下面服務的說明，改了再執行'],
  [/invalid_params|param_not_used/, '有選項的值服務不接受', '看下面服務的說明，改了再執行'],
  [/missing_input|input_not_used|duplicate_input|unknown_input/, '送出的檔案不齊或多給了', '看下面服務的說明；按「全部重做」從頭跑一次'],
  [/invalid_input/, '服務讀不了送出的檔案', '確認口掃打得開、是一顎完整的口掃，再重新匯出'],
  [/step_failed|分不出|no teeth|too few/i, '這份口掃算不出結果', '確認是一顎完整的口掃、上下顎沒有放反，或改用別的分牙方法'],
  [/\b413\b|100 MB/, '檔案太大', '先把口掃減面再送'],
  [/Network Error|ERR_NETWORK|連線失敗|timeout|ECONN/i, '連不上（網路斷了，或服務沒有在跑）', '按「檢查服務」看哪一個沒有回應'],
  [/\b(500|502|503|504)\b|沒有回應/, '服務沒有回應（可能停了或正在重開）', '按「檢查服務」看看；急的話改用別的方法'],
];

/** { title, reason, advice, detail } for the alert. `at`: where it happened, e.g. 「分牙（ToothRoot，嘉義 5090）」. */
const explain = (error, at) => {
  const detail = error?.message || String(error);
  if (error instanceof OrthoError) return { title: at ? `${at}沒有完成` : null, reason: detail, advice: null, detail: null };
  const title = at ? `${at}沒有完成` : '沒有完成';
  const said = detail.match(SAID);
  const found = detail.match(FOUND)?.[1];
  const checks = found ? `先前的檢查：${found}` : null;
  if (said) {
    const more = /occlusal_/.test(said[2]) ? FRAME_ADVICE : SAID_ADVICE[said[1]];
    return { title, reason: said[2], advice: [more, checks].filter(Boolean).join('。') || null, detail };
  }
  const hit = REASONS.find(([pattern]) => pattern.test(detail));
  return {
    title,
    reason: hit?.[1] ?? '發生沒有預期的錯誤',
    advice: [hit?.[2] ?? '再按一次；還是一樣就把下面這行交給管理的人', checks].filter(Boolean).join('。'),
    detail,
  };
};

export { OrthoCancelled, OrthoError, explain };
