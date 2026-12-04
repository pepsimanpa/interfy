/** Pure helpers for the message-field copy picker. No server changes are required. */

function searchableText(parts) {
  return parts.map(item => String(item ?? '')).join(' ').toLocaleLowerCase();
}

export function filterCopyMessages(messages = [], query = '', destinationMessageId = null) {
  const needle = query.trim().toLocaleLowerCase();
  return messages.filter(message => (
    message.id !== destinationMessageId &&
    (message.definition_type || 'STRUCT').toUpperCase() !== 'ENUM' &&
    (message.fields || []).length > 0 &&
    (!needle || searchableText([message.struct_name, message.name, message.description]).includes(needle))
  ));
}

export function filterCopyFields(fields = [], query = '') {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return fields;
  return fields.filter(field => searchableText([
    field.name, field.variable_name, field.type, field.purpose,
    field.value_range, field.unit, field.note, field.description,
  ]).includes(needle));
}

/** True if adding target -> ref would introduce a reference cycle. */
export function isUncopyableFieldReference(field, destinationMessageId, messages = []) {
  const kind = String(field.type_kind || 'BASIC').toUpperCase();
  if (kind !== 'MESSAGE' && kind !== 'ENUM') return false;
  const referenceId = Number(field.ref_message_id);
  if (!Number.isFinite(referenceId) || !messages.some(m => Number(m.id) === referenceId)) return true;
  if (kind === 'ENUM') return false;
  const destinationId = Number(destinationMessageId);
  if (referenceId === destinationId) return true;
  const messagesById = new Map(messages.map(message => [Number(message.id), message]));
  const visited = new Set();
  function visitsDestination(messageId) {
    if (messageId === destinationId) return true;
    if (visited.has(messageId)) return false;
    visited.add(messageId);
    const message = messagesById.get(messageId);
    if (!message) return false;
    return (message.fields || []).some(candidate => (
      String(candidate.type_kind || 'BASIC').toUpperCase() === 'MESSAGE' &&
      candidate.ref_message_id != null &&
      visitsDestination(Number(candidate.ref_message_id))
    ));
  }
  return visitsDestination(referenceId);
}

export function uniqueCopiedFieldName(name, usedNames) {
  const base = String(name || '').trim();
  if (!base) throw new Error('복사할 필드 이름이 없습니다.');
  if (!usedNames.has(base.toLowerCase())) {
    usedNames.add(base.toLowerCase());
    return base;
  }
  for (let sequence = 1; ; sequence += 1) {
    const suffix = `_${sequence}`;
    const candidate = base.slice(0, 120 - suffix.length) + suffix;
    if (!usedNames.has(candidate.toLowerCase())) {
      usedNames.add(candidate.toLowerCase());
      return candidate;
    }
  }
}

/**
 * Clone selected source fields into a new draft array without sharing database
 * identities. The caller still runs existing draft validation and bulk save.
 */
export function copyFieldsIntoDraft({
  sourceFields = [], currentFields = [], destinationMessageId, messages = [],
  normalizeField, createClientId,
}) {
  const usedNames = new Set(currentFields.map(field => String(field.name || '').toLowerCase()));
  const added = sourceFields.map(source => {
    if (isUncopyableFieldReference(source, destinationMessageId, messages)) {
      throw new Error(`복사할 수 없는 자료형 참조입니다: ${source.name || ''}`);
    }
    const { id, client_id, ...values } = normalizeField(source);
    const name = uniqueCopiedFieldName(values.name, usedNames);
    return {
      ...values,
      name,
      variable_name: name,
      client_id: createClientId(),
      order_index: 0,
    };
  });
  return [...currentFields, ...added].map((field, index) => ({
    ...field, order_index: index + 1,
  }));
}
