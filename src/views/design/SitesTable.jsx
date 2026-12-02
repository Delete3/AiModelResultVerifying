/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { Checkbox, Table, Tag, Tooltip } from 'antd';

import { productLabel } from '../../utils/function/ScanAiApi';

const pct = p => (p == null ? '—' : `${(p * 100).toFixed(p >= 0.995 || p < 0.005 ? 1 : 0)}%`);
const byFdi = (a, b) => a - b;

/**
 * The AI's suggested sites (ezai-scan `sites`: fdi, product, p, p_kind), one row each. With
 * `onSelect`, the crown positions can be ticked (only crowns: the dispatcher makes nothing else yet).
 *
 * Props: sites, selected (FDI numbers), onSelect (null: no ticks), disabled.
 */
const SitesTable = ({ sites, selected = [], onSelect = null, disabled = false }) => {
  const columns = [
    ...(onSelect ? [{
      title: '',
      key: 'pick',
      width: 32,
      render: (_, site) => <Checkbox
        checked={selected.includes(Number(site.fdi))}
        disabled={disabled || site.product !== 'crown'}
        onChange={e => onSelect(e.target.checked
          ? [...selected, Number(site.fdi)].sort(byFdi)
          : selected.filter(fdi => fdi !== Number(site.fdi)))}
      />,
    }] : []),
    { title: 'FDI', dataIndex: 'fdi', width: 52 },
    {
      title: '產品',
      dataIndex: 'product',
      render: product => <Tag color={product === 'crown' ? 'orange' : 'default'} bordered={false}>{productLabel(product)}</Tag>,
    },
    { title: <Tooltip title='這個位置要做東西的機率（1 − 不做）'>要做</Tooltip>, dataIndex: 'p', render: pct },
    { title: <Tooltip title='做的是這種產品的機率'>產品</Tooltip>, dataIndex: 'p_kind', render: pct },
  ];
  return <Table
    size='small'
    rowKey='fdi'
    pagination={false}
    columns={columns}
    dataSource={sites ?? []}
    locale={{ emptyText: 'AI 沒有建議任何位置' }}
  />;
};

export default SitesTable;
