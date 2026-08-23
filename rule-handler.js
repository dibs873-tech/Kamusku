const { supabaseAdmin, getAuthedUser, requireAuth, getConfigError } = require('./supabase-server');
const { logChange } = require('./changelog');
const { diffScalarFields, diffArrayNote } = require('./diff');

const STATUS_LABEL = { DRAFT: 'Draf', OFFICIAL: 'Resmi', ARCHIVED: 'Diarsipkan', REJECTED: 'Ditolak' };

function sortByOrder(arr) {
  return (arr || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0));
}

// config: { ruleTable, exampleTable, fkColumn, entityType, entityLabel, hasType }
function makeRuleHandler(config) {
  const RULE_SELECT = '*, ' + config.exampleTable + '(*)';

  function shapeExample(e) { return { id: e.id, order: e.order, lunara: e.lunara, indonesian: e.indonesian }; }

  function shapeRule(row) {
    const out = {
      id: row.id, name: row.name, explanation: row.explanation, exceptions: row.exceptions,
      notes: row.notes, status: row.status, version: row.version, createdAt: row.created_at, updatedAt: row.updated_at,
      examples: sortByOrder((row[config.exampleTable] || []).map(shapeExample))
    };
    if (config.hasType) out.type = row.type;
    return out;
  }

  async function fetchOneShaped(admin, id) {
    const { data, error } = await admin.from(config.ruleTable).select(RULE_SELECT).eq('id', id).single();
    if (error) throw new Error(error.message);
    return shapeRule(data);
  }

  async function insertExamples(admin, ruleId, examples) {
    if (!examples || !examples.length) return;
    const rows = examples.map((ex, i) => ({
      id: ex.id || undefined, [config.fkColumn]: ruleId, order: ex.order != null ? ex.order : i,
      lunara: ex.lunara || '', indonesian: ex.indonesian || ''
    }));
    const { error } = await admin.from(config.exampleTable).insert(rows);
    if (error) throw new Error(error.message);
  }

  function stripIds(items) {
    return (items || []).map((it) => { const c = Object.assign({}, it); delete c.id; return c; });
  }

  return async function handler(req, res) {
    const cfgErr = getConfigError();
    if (cfgErr) return res.status(500).json({ ok: false, error: cfgErr });
    const admin = supabaseAdmin();

    try {
      if (req.method === 'GET') {
        const user = await getAuthedUser(req);
        let q = admin.from(config.ruleTable).select(RULE_SELECT).order('name', { ascending: true });
        if (!user) q = q.eq('status', 'OFFICIAL');
        const { data, error } = await q;
        if (error) return res.status(500).json({ ok: false, error: error.message });
        return res.status(200).json({ ok: true, data: data.map(shapeRule) });
      }

      if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });

      const user = await requireAuth(req, res);
      if (!user) return;

      const body = req.body || {};
      const action = body.action;

      if (action === 'create') {
        const d = body.data || {};
        const insertRow = { name: d.name || '', explanation: d.explanation || '', exceptions: d.exceptions || '', notes: d.notes || '', status: d.status || 'DRAFT' };
        if (config.hasType) insertRow.type = d.type || '';
        const { data: created, error } = await admin.from(config.ruleTable).insert(insertRow).select().single();
        if (error) return res.status(500).json({ ok: false, error: error.message });
        await insertExamples(admin, created.id, d.examples);
        await logChange(admin, config.entityType, created.id, created.name, 'CREATE', 'Membuat ' + config.entityLabel + ' baru: "' + created.name + '"');
        return res.status(201).json({ ok: true, data: await fetchOneShaped(admin, created.id) });
      }

      if (action === 'update') {
        const id = body.id;
        const d = body.data || {};
        const original = await fetchOneShaped(admin, id).catch(() => null);
        if (!original) return res.status(404).json({ ok: false, error: config.entityLabel + ' tidak ditemukan.' });

        const fieldDefs = [{ key: 'name', label: 'Nama' }, { key: 'status', label: 'Status' }, { key: 'explanation', label: 'Penjelasan' }, { key: 'exceptions', label: 'Pengecualian' }, { key: 'notes', label: 'Catatan' }];
        if (config.hasType) fieldDefs.push({ key: 'type', label: 'Jenis' });
        const fieldDiff = diffScalarFields(original, d, fieldDefs);

        const { data: currentRow } = await admin.from(config.ruleTable).select('version').eq('id', id).single();
        const updateRow = {
          name: d.name || '', explanation: d.explanation || '', exceptions: d.exceptions || '', notes: d.notes || '',
          status: d.status || 'DRAFT', version: (currentRow ? currentRow.version : original.version) + 1, updated_at: new Date().toISOString()
        };
        if (config.hasType) updateRow.type = d.type || '';
        await admin.from(config.ruleTable).update(updateRow).eq('id', id);

        await admin.from(config.exampleTable).delete().eq(config.fkColumn, id);
        await insertExamples(admin, id, d.examples);

        const parts = fieldDiff.map((f) => {
          if (f.field === 'status') return 'Status: ' + (STATUS_LABEL[f.oldValue] || f.oldValue || '\u2014') + ' \u2192 ' + (STATUS_LABEL[f.newValue] || f.newValue || '\u2014');
          if (f.field === 'name') return 'Nama: "' + (f.oldValue || '\u2014') + '" \u2192 "' + (f.newValue || '\u2014') + '"';
          return f.label + ' diubah';
        });
        const exNote = diffArrayNote(original.examples, d.examples, 'Contoh');
        if (exNote) parts.push(exNote);
        const finalName = d.name || original.name;
        const desc = parts.length ? ('Memperbarui "' + finalName + '": ' + parts.join('; ')) : ('Memperbarui "' + finalName + '"');
        await logChange(admin, config.entityType, id, finalName, 'UPDATE', desc, fieldDiff);

        return res.status(200).json({ ok: true, data: await fetchOneShaped(admin, id) });
      }

      if (action === 'archive' || action === 'restore') {
        const id = body.id;
        const { data: row } = await admin.from(config.ruleTable).select('id, name, status, previous_status, version').eq('id', id).single();
        if (!row) return res.status(404).json({ ok: false, error: config.entityLabel + ' tidak ditemukan.' });
        if (action === 'archive') {
          await admin.from(config.ruleTable).update({ previous_status: row.status, status: 'ARCHIVED', version: row.version + 1, updated_at: new Date().toISOString() }).eq('id', id);
          await logChange(admin, config.entityType, id, row.name, 'ARCHIVE', 'Mengarsipkan "' + row.name + '"');
        } else {
          const target = row.previous_status || 'DRAFT';
          await admin.from(config.ruleTable).update({ status: target, previous_status: null, version: row.version + 1, updated_at: new Date().toISOString() }).eq('id', id);
          await logChange(admin, config.entityType, id, row.name, 'RESTORE', 'Memulihkan "' + row.name + '"');
        }
        return res.status(200).json({ ok: true, data: await fetchOneShaped(admin, id) });
      }

      if (action === 'setStatus') {
        const id = body.id;
        const status = body.status;
        const { data: row } = await admin.from(config.ruleTable).select('id, name, status, version').eq('id', id).single();
        if (!row) return res.status(404).json({ ok: false, error: config.entityLabel + ' tidak ditemukan.' });
        await admin.from(config.ruleTable).update({ status: status, version: row.version + 1, updated_at: new Date().toISOString() }).eq('id', id);
        await logChange(admin, config.entityType, id, row.name, 'STATUS_CHANGE', 'Status: ' + (STATUS_LABEL[row.status] || row.status) + ' \u2192 ' + (STATUS_LABEL[status] || status),
          [{ field: 'status', label: 'Status', oldValue: row.status, newValue: status }]);
        return res.status(200).json({ ok: true, data: await fetchOneShaped(admin, id) });
      }

      if (action === 'duplicate') {
        const id = body.id;
        const original = await fetchOneShaped(admin, id).catch(() => null);
        if (!original) return res.status(404).json({ ok: false, error: config.entityLabel + ' tidak ditemukan.' });
        const newName = original.name + ' (salinan)';
        const insertRow = { name: newName, explanation: original.explanation, exceptions: original.exceptions, notes: original.notes, status: 'DRAFT' };
        if (config.hasType) insertRow.type = original.type;
        const { data: created, error } = await admin.from(config.ruleTable).insert(insertRow).select().single();
        if (error) return res.status(500).json({ ok: false, error: error.message });
        await insertExamples(admin, created.id, stripIds(original.examples));
        await logChange(admin, config.entityType, created.id, newName, 'DUPLICATE', 'Menduplikasi "' + original.name + '" menjadi "' + newName + '"');
        return res.status(201).json({ ok: true, data: await fetchOneShaped(admin, created.id) });
      }

      if (action === 'delete') {
        const id = body.id;
        const { data: row } = await admin.from(config.ruleTable).select('name').eq('id', id).single();
        if (!row) return res.status(404).json({ ok: false, error: config.entityLabel + ' tidak ditemukan.' });
        await admin.from(config.ruleTable).delete().eq('id', id);
        await logChange(admin, config.entityType, id, row.name, 'DELETE', 'Menghapus "' + row.name + '"');
        return res.status(200).json({ ok: true, data: { id } });
      }

      if (action === 'bulkReplace') {
        const items = body.items || [];
        await admin.from(config.ruleTable).delete().neq('id', '__none__');
        for (const it of items) {
          const insertRow = { id: it.id || undefined, name: it.name || '', explanation: it.explanation || '', exceptions: it.exceptions || '', notes: it.notes || '', status: it.status || 'DRAFT', version: it.version || 1 };
          if (config.hasType) insertRow.type = it.type || '';
          const { data: created, error } = await admin.from(config.ruleTable).insert(insertRow).select().single();
          if (error) continue;
          await insertExamples(admin, created.id, it.examples);
        }
        await logChange(admin, config.entityType, null, null, 'UPDATE', 'Impor JSON: mengganti seluruh data ' + config.entityLabel + ' (' + items.length + ')');
        return res.status(200).json({ ok: true, data: { count: items.length } });
      }

      return res.status(400).json({ ok: false, error: 'Aksi tidak dikenali: ' + action });
    } catch (e) {
      console.error('rule-handler error [' + config.ruleTable + ']:', e);
      return res.status(500).json({ ok: false, error: e.message || 'Terjadi kesalahan pada server.' });
    }
  };
}

module.exports = { makeRuleHandler };
