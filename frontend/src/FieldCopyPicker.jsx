import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, Search, X } from 'lucide-react';
import { filterCopyMessages, filterCopyFields, isUncopyableFieldReference } from './fieldCopy.js';
import './fieldCopy.css';

const labelOf = message => {
  const struct = message.struct_name || message.name;
  return message.name && message.name !== struct ? `${struct} · ${message.name}` : struct;
};
const keyOf = (field, index) => String(field.id ?? `row-${index}`);

export default function FieldCopyPicker({ anchorRef, destinationMessageId, messages, onCopy, onClose }) {
  const [messageQuery, setMessageQuery] = useState('');
  const [fieldQuery, setFieldQuery] = useState('');
  const [sourceId, setSourceId] = useState(null);
  const [selectedKeys, setSelectedKeys] = useState([]);
  const [position, setPosition] = useState({ top: 12, left: 12 });
  const popoverRef = useRef(null);
  const searchInputRef = useRef(null);

  const sourceMessages = useMemo(
    () => filterCopyMessages(messages, messageQuery, destinationMessageId),
    [messages, messageQuery, destinationMessageId]
  );
  const source = messages.find(item => String(item.id) === String(sourceId)) || null;
  const indexedFields = useMemo(() => (source?.fields || [])
    .slice().sort((a, b) => (a.order_index || 0) - (b.order_index || 0))
    .map((field, index) => ({ field, key: keyOf(field, index) })), [source]);
  const visibleFields = useMemo(() => {
    const matching = new Set(filterCopyFields(indexedFields.map(row => row.field), fieldQuery));
    return indexedFields.filter(row => matching.has(row.field));
  }, [indexedFields, fieldQuery]);
  const isDisabled = field => isUncopyableFieldReference(field, destinationMessageId, messages);
  const availableVisible = visibleFields.filter(row => !isDisabled(row.field));
  const allVisibleSelected = availableVisible.length > 0 &&
    availableVisible.every(row => selectedKeys.includes(row.key));

  useLayoutEffect(() => {
    function place() {
      const rect = anchorRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = Math.min(440, window.innerWidth - 24);
      const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
      const spaceBelow = window.innerHeight - rect.bottom;
      const estimatedHeight = Math.min(530, window.innerHeight * .78);
      const top = spaceBelow >= estimatedHeight / 2
        ? Math.max(12, rect.bottom + 8)
        : Math.max(12, rect.top - estimatedHeight - 8);
      setPosition({ top: Math.min(top, window.innerHeight - 90), left });
    }
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchorRef]);

  useEffect(() => {
    searchInputRef.current?.focus();
    function onPointerDown(event) {
      if (popoverRef.current?.contains(event.target) || anchorRef.current?.contains(event.target)) return;
      onClose();
    }
    function onKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        anchorRef.current?.focus();
      }
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [anchorRef, onClose]);

  function chooseSource(message) {
    setSourceId(message.id);
    setSelectedKeys([]);
    setFieldQuery('');
  }

  function toggleAllVisible() {
    const visibleKeys = availableVisible.map(row => row.key);
    setSelectedKeys(current => allVisibleSelected
      ? current.filter(key => !visibleKeys.includes(key))
      : [...new Set([...current, ...visibleKeys])]);
  }

  function copySelected() {
    const sourceFields = indexedFields.filter(row => selectedKeys.includes(row.key) && !isDisabled(row.field))
      .map(row => row.field);
    if (sourceFields.length === 0) return;
    if (onCopy(sourceFields) !== false) {
      onClose();
      anchorRef.current?.focus();
    }
  }

  return createPortal(
    <section className="field-copy-popover" role="dialog" aria-label="다른 메시지의 필드 복사"
      ref={popoverRef} style={position}>
      <div className="field-copy-head">
        <div><strong><Copy size={15}/> 다른 메시지에서 필드 복사</strong>
          <small>필드를 선택해 현재 메시지의 마지막에 추가합니다.</small></div>
        <button type="button" className="field-copy-icon-button" aria-label="닫기" onClick={onClose}><X size={17}/></button>
      </div>
      <label className="field-copy-search">
        <Search size={15}/>
        <input ref={searchInputRef} aria-label="원본 메시지 검색" value={messageQuery}
          onChange={event => setMessageQuery(event.target.value)}
          placeholder="메시지명·용도로 검색"/>
      </label>
      <div className="field-copy-message-list" role="listbox" aria-label="원본 메시지">
        {sourceMessages.map(message => (
          <button type="button" key={message.id} role="option"
            aria-selected={sourceId === message.id}
            className={sourceId === message.id ? 'field-copy-message selected' : 'field-copy-message'}
            onClick={() => chooseSource(message)}>
            <span><strong>{labelOf(message)}</strong><small>{(message.fields || []).length}개 필드</small></span>
            {sourceId === message.id && <Check size={15}/>}
          </button>
        ))}
        {sourceMessages.length === 0 && <p className="field-copy-empty">검색 결과가 없습니다.</p>}
      </div>
      {source ? <>
        <div className="field-copy-divider"/>
        <div className="field-copy-section-title"><strong>복사할 필드</strong><small>{selectedKeys.length}개 선택</small></div>
        <label className="field-copy-search">
          <Search size={15}/>
          <input aria-label="원본 필드 검색" value={fieldQuery} onChange={event => setFieldQuery(event.target.value)}
            placeholder="필드명·자료형·용도·허용값 검색"/>
        </label>
        <div className="field-copy-select-all">
          <label><input type="checkbox" checked={allVisibleSelected}
            disabled={!availableVisible.length} onChange={toggleAllVisible}/>
            검색 결과 전체 선택 ({availableVisible.length}개)</label>
        </div>
        <div className="field-copy-field-list">
          {visibleFields.map(row => {
            const disabled = isDisabled(row.field);
            return <label key={row.key} className={disabled ? 'field-copy-field disabled' : 'field-copy-field'}
              title={disabled ? '선택한 메시지의 자기 참조 또는 순환 참조를 생성할 수 없습니다.' : undefined}>
              <input type="checkbox" disabled={disabled} checked={selectedKeys.includes(row.key)}
                onChange={event => setSelectedKeys(current => event.target.checked
                  ? [...new Set([...current, row.key])]
                  : current.filter(key => key !== row.key))}/>
              <span><strong>{row.field.name}</strong><small>{row.field.type || '자료형 없음'} · {row.field.purpose || '용도 없음'}</small></span>
            </label>;
          })}
          {visibleFields.length === 0 && <p className="field-copy-empty">검색 결과가 없습니다.</p>}
        </div>
        <p className="field-copy-hint">필드명 중복 시 _1, _2를 붙입니다. 변경사항 저장 전에는 서버에 반영되지 않습니다.</p>
      </> : <p className="field-copy-hint">복사할 필드가 있는 원본 메시지를 선택하세요.</p>}
      <div className="field-copy-actions">
        <button type="button" className="field-copy-cancel" onClick={onClose}>취소</button>
        <button type="button" className="field-copy-confirm" disabled={!selectedKeys.length} onClick={copySelected}>
          선택한 {selectedKeys.length}개 필드 복사
        </button>
      </div>
    </section>,
    document.body
  );
}
