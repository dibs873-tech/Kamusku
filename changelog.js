function toText(v) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

// Inserts one changelog row. When exactly one scalar field changed, its
// old/new value is stored structurally (previous_value / new_value); for
// multi-field updates those columns stay null and the human-readable
// `description` (built by the caller) carries the full summary instead.
async function logChange(supabaseAdmin, entityType, entityId, entityName, action, description, fieldChanges) {
  const single = fieldChanges && fieldChanges.length === 1 ? fieldChanges[0] : null;
  const row = {
    entity_type: entityType,
    entity_id: entityId || null,
    entity_name: entityName || '',
    action: action,
    field: single ? single.field : null,
    previous_value: single ? toText(single.oldValue) : null,
    new_value: single ? toText(single.newValue) : null,
    description: description || ''
  };
  const { error } = await supabaseAdmin.from('changelog').insert(row);
  if (error) console.error('logChange insert failed:', error.message);
}

module.exports = { logChange };
