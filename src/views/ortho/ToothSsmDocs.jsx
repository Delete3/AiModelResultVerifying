import ApiDocs from '../docs/ApiDocs';

// The AI排牙 API's documents for the orthodontic team, served as static files from
// public/docs/toothssm/ so that one edit there is what the team downloads:
//
//   api-v2.md     API v2's integration guide (2026-11-11: any of segment, generate and align in one
//                 job, through the AI dispatcher)
//   tsegnet-migration.md  from the old TSegNet server (pscp + TCP 8081) to `seg: tsegnet`: written for
//                 the colleague's AI, so it stands alone with api-v2.md and trimp_read.cpp (2026-12-30)
//   changelog.md  what changed, newest first -- its first `## <date>　<title>` is "this version"
//
// API v1's guide (api.md) went with API v1 on 2026-12-24; it is in git before that.
// When the API changes, update the change log and the guide it concerns, and tell the team to
// come back here (user, 2026-10-30).
const DOCS = {
  changelog: { url: '/docs/toothssm/changelog.md', label: '更新內容', file: 'AI排牙-API-更新內容' },
  apiV2: { url: '/docs/toothssm/api-v2.md', label: 'API v2 串接文件', file: 'AI排牙-API-v2-串接說明' },
  tsegnet: { url: '/docs/toothssm/tsegnet-migration.md', label: '舊 TSegNet 改接說明', file: 'TSegNet-改接說明' },
};

/** tooth_ssm's API documents, in the AI分牙・排牙 tab: the latest change, and the change log and guide in a dialog. */
const ToothSsmDocs = () => <ApiDocs title='AI排牙 API' docs={DOCS} idPrefix='ssm' />;

export default ToothSsmDocs;
