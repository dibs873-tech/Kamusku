// Ported from the original client-side diff logic, so changelog
// descriptions read the same way they did before the migration.

function diffScalarFields(oldObj, newObj, fieldDefs) {
  const changes = [];
  fieldDefs.forEach(function (f) {
    const oldVal = oldObj ? oldObj[f.key] : undefined;
    const newVal = newObj ? newObj[f.key] : undefined;
    if ((oldVal || '') !== (newVal || '')) {
      changes.push({ field: f.key, label: f.label, oldValue: oldVal, newValue: newVal });
    }
  });
  return changes;
}

function diffArrayNote(oldArr, newArr, label) {
  oldArr = oldArr || [];
  newArr = newArr || [];
  if (oldArr.length !== newArr.length) return label + ' (' + oldArr.length + '\u2192' + newArr.length + ')';
  if (JSON.stringify(oldArr) !== JSON.stringify(newArr)) return label + ' diperbarui';
  return null;
}

module.exports = { diffScalarFields, diffArrayNote };
