import ApiDocs from '../docs/ApiDocs';

// The scan-body API's documents (the AI dispatcher's `mode: scanbody`, production since 2026-12-14)
// for whoever integrates it -- airdental first -- served as static files from public/docs/scanbody/
// the same way as the 牙冠設計 tab's (design/CrownDocs.jsx):
//
//   api.md        the integration guide (parameters, results, what a screen does with each status,
//                 feeding the answer into mode=stump)
//   changelog.md  what changed, newest first
//
// When the API, the model library's version or a class's platform changes, update both.
const DOCS = {
  changelog: { url: '/docs/scanbody/changelog.md', label: '更新內容', file: '掃描桿定位-API-更新內容' },
  api: { url: '/docs/scanbody/api.md', label: 'API 串接文件', file: '掃描桿定位-API-串接說明' },
};

/** The 掃描桿定位 tab's documents: the latest changes, and the change log and guide in a dialog. */
const ScanBodyDocs = () => <ApiDocs title='掃描桿定位 API（mode: scanbody）' docs={DOCS} idPrefix='scanbody'
  entries={3} storageKey='checkingViewer.scanbodyDocsCollapsedAt' />;

export default ScanBodyDocs;
