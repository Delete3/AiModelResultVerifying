// Step 6's implant, as the PEEK crown's and the custom abutment's panels name it.

// What the implant axis came from (placeImplant's record.axis_source, chooseImplantAxis's source).
const AXIS_LABEL = {
  job: '支台齒插入方向', occlusal: '咬合方向', view: '目前視角', custom: '指定方向', insertion: '插入方向',
};
// The axis the tilts lean from, as the implant controls name it (「植體軸＝…」).
const BASE_NAME = { ...AXIS_LABEL, view: '設定的視角' };
// Where the platform's depth and offsets came from.
const SOURCE_LABEL = { tunnel: '依隧道估計', margin: 'margin 中心', caller: '手動', default: '預設值' };

export { AXIS_LABEL, BASE_NAME, SOURCE_LABEL };
