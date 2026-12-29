/* eslint-disable react/prop-types -- props are documented at each component; no prop-types dependency here */
import { useState } from 'react';
import { Tag } from 'antd';

// Which groups this viewer keeps open, across jobs, products and visits (browser storage).
const STORAGE_PREFIX = 'checkingViewer.designGroup.';

const readOpen = (id, fallback) => {
  try {
    const stored = window.localStorage.getItem(STORAGE_PREFIX + id);
    return stored == null ? fallback : stored === '1';
  } catch {
    return fallback;
  }
};
const writeOpen = (id, open) => {
  try {
    window.localStorage.setItem(STORAGE_PREFIX + id, open ? '1' : '0');
  } catch {
    // private window or blocked storage: the choice just does not persist
  }
};

/**
 * A part of a step that is folded away until asked for. Its line always says what is inside:
 * `summary`, the values in use, and `changed`, the names of those no longer at their default -- so
 * nothing that shapes a job is out of sight. Folded, the children stay mounted (their own state,
 * the implant pad's step sizes, is kept).
 *
 * Props: id (where open / folded is remembered), title, summary (text or null), changed (names),
 * defaultOpen, children.
 */
export const PanelGroup = ({ id, title, summary = null, changed = [], defaultOpen = false, children }) => {
  const [open, setOpen] = useState(() => readOpen(id, defaultOpen));
  const toggle = () => {
    writeOpen(id, !open);
    setOpen(!open);
  };
  return <div className={`panel-group ${open ? 'open' : ''}`}>
    <button type='button' className='panel-group-head' aria-expanded={open} onClick={toggle}>
      <span className='panel-group-arrow' aria-hidden='true'>›</span>
      <b>{title}</b>
      {summary && <span className='panel-group-summary'>{summary}</span>}
      {changed.length > 0 && <Tag color='orange' bordered={false}>已改：{changed.join('、')}</Tag>}
    </button>
    <div className='panel-group-body' hidden={!open}>{children}</div>
  </div>;
};

/**
 * A heading with its explanation behind 「說明」: the long notes, there when wanted. Folded again on
 * the next visit.
 *
 * Props: step (a step's number: a section's title; without it, a sub-title), title, extra (what
 * sits at the right of the line), children (the explanation; none, no 「說明」).
 */
export const HelpTitle = ({ step = null, title, extra = null, children = null }) => {
  const [open, setOpen] = useState(false);
  return <>
    <div className={step != null ? 'section-title' : 'sub-title help-title'}>
      {step != null && <span className='step'>{step}</span>}
      <span>{title}</span>
      {children && <button type='button' className='help-toggle' aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? '收起說明' : '說明'}
      </button>}
      {extra && <span className='title-extra'>{extra}</span>}
    </div>
    {children && open && <div className='panel-note help-body'>{children}</div>}
  </>;
};

/** One choice on one line: its name once at the left, the options at the right. */
export const OptionLine = ({ label, children }) => <div className='option-line'>
  <span className='option-line-label'>{label}</span>
  <div className='option-line-body'>{children}</div>
</div>;
