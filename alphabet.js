const { supabaseAdmin, getAuthedUser, requireAuth, getConfigError } = require('../lib/supabase-server');
const { logChange } = require('../lib/changelog');
const { diffScalarFields } = require('../lib/diff');

const STATUS_LABEL = { DRAFT: 'Draf', OFFICIAL: 'Resmi', ARCHIVED: 'Diarsipkan', REJECTED: 'Ditolak' };

function shape(row) {
  return {
    id: row.id, order: row.order, character: row.character, pronunciation: row.pronunciation, sound: row.sound,
    charType: row.char_type, examples: row.examples, notes: row.notes, status: row.status, version: row.version,
    createdAt: row.created_at, updatedAt: row.updated_at
  };
}

module.exports = async function handler(req, res) {
  const cfgErr = getConfigError();
  if (cfgErr) return res.status(500).json({ ok: false, error: cfgErr });
  const admin = supabaseAdmin();

  try {
    if (req.method === 'GET') {
      const user = await getAuthedUser(req);
      let q = admin.from('alphabet_characters').select('*').order('order', { ascending: true });
      if (!user) q = q.eq('status', 'OFFICIAL');
      const { data, error } = await q;
      if (error) return res.status(500).json({ ok: false, error: error.message });
      return res.status(200).json({ ok: true, data: data.map(shape) });
    }

    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });

    const user = await requireAuth(req, res);
    if (!user) return;

    const body = req.body || {};
    const action = body.action;

    if (action === 'create') {
      const d = body.data || {};
      const { count } = await admin.from('alphabet_characters').select('id', { count: 'exact', head: true });
      const { data: created, error } = await admin.from('alphabet_characters').insert({
        character: d.character || '', pronunciation: d.pronunciation || '', sound: d.sound || '', char_type: d.charType || '',
        examples: d.examples || '', notes: d.notes || '', status: d.status || 'DRAFT', order: count || 0
      }).select().single();
      if (error) return res.status(500).json({ ok: false, error: error.message });
      const label = created.character || '(kosong)';
      await logChange(admin, 'alphabet', created.id, label, 'CREATE', 'Membuat Aksara Saren baru: "' + label + '"');
      return res.status(201).json({ ok: true, data: shape(created) });
    }

    if (action === 'update') {
      const id = body.id;
      const d = body.data || {};
      const { data: original } = await admin.from('alphabet_characters').select('*').eq('id', id).single();
      if (!original) return res.status(404).json({ ok: false, error: 'Aksara tidak ditemukan.' });
      const fieldDiff = diffScalarFields(
        { character: original.character, pronunciation: original.pronunciation, sound: original.sound, charType: original.char_type, status: original.status },
        d, [{ key: 'character', label: 'Karakter' }, { key: 'pronunciation', label: 'Pelafalan' }, { key: 'sound', label: 'Bunyi' }, { key: 'charType', label: 'Jenis' }, { key: 'status', label: 'Status' }]
      );
      const { data: updated, error } = await admin.from('alphabet_characters').update({
        character: d.character || '', pronunciation: d.pronunciation || '', sound: d.sound || '', char_type: d.charType || '',
        examples: d.examples || '', notes: d.notes || '', status: d.status || 'DRAFT', version: original.version + 1, updated_at: new Date().toISOString()
      }).eq('id', id).select().single();
      if (error) return res.status(500).json({ ok: false, error: error.message });
      const parts = fieldDiff.map((f) => f.field === 'status' ? ('Status: ' + (STATUS_LABEL[f.oldValue] || f.oldValue) + ' \u2192 ' + (STATUS_LABEL[f.newValue] || f.newValue)) : (f.label + ' diubah'));
      const label = d.character || original.character || '(kosong)';
      await logChange(admin, 'alphabet', id, label, 'UPDATE', parts.length ? ('Memperbarui aksara "' + label + '": ' + parts.join('; ')) : ('Memperbarui aksara "' + label + '"'), fieldDiff);
      return res.status(200).json({ ok: true, data: shape(updated) });
    }

    if (action === 'archive' || action === 'restore') {
      const id = body.id;
      const { data: row } = await admin.from('alphabet_characters').select('*').eq('id', id).single();
      if (!row) return res.status(404).json({ ok: false, error: 'Aksara tidak ditemukan.' });
      const label = row.character || '(kosong)';
      let updated;
      if (action === 'archive') {
        ({ data: updated } = await admin.from('alphabet_characters').update({ previous_status: row.status, status: 'ARCHIVED', version: row.version + 1, updated_at: new Date().toISOString() }).eq('id', id).select().single());
        await logChange(admin, 'alphabet', id, label, 'ARCHIVE', 'Mengarsipkan aksara "' + label + '"');
      } else {
        const target = row.previous_status || 'DRAFT';
        ({ data: updated } = await admin.from('alphabet_characters').update({ status: target, previous_status: null, version: row.version + 1, updated_at: new Date().toISOString() }).eq('id', id).select().single());
        await logChange(admin, 'alphabet', id, label, 'RESTORE', 'Memulihkan aksara "' + label + '"');
      }
      return res.status(200).json({ ok: true, data: shape(updated) });
    }

    if (action === 'setStatus') {
      const id = body.id;
      const status = body.status;
      const { data: row } = await admin.from('alphabet_characters').select('*').eq('id', id).single();
      if (!row) return res.status(404).json({ ok: false, error: 'Aksara tidak ditemukan.' });
      const { data: updated, error } = await admin.from('alphabet_characters').update({ status: status, version: row.version + 1, updated_at: new Date().toISOString() }).eq('id', id).select().single();
      if (error) return res.status(500).json({ ok: false, error: error.message });
      const label = row.character || '(kosong)';
      await logChange(admin, 'alphabet', id, label, 'STATUS_CHANGE', 'Status: ' + (STATUS_LABEL[row.status] || row.status) + ' \u2192 ' + (STATUS_LABEL[status] || status),
        [{ field: 'status', label: 'Status', oldValue: row.status, newValue: status }]);
      return res.status(200).json({ ok: true, data: shape(updated) });
    }

    if (action === 'delete') {
      const id = body.id;
      const { data: row } = await admin.from('alphabet_characters').select('character').eq('id', id).single();
      if (!row) return res.status(404).json({ ok: false, error: 'Aksara tidak ditemukan.' });
      await admin.from('alphabet_characters').delete().eq('id', id);
      await logChange(admin, 'alphabet', id, row.character || '(kosong)', 'DELETE', 'Menghapus aksara "' + (row.character || '(kosong)') + '"');
      return res.status(200).json({ ok: true, data: { id } });
    }

    if (action === 'reorder') {
      // body.order: array of ids in their new order
      const order = body.order || [];
      for (let i = 0; i < order.length; i++) {
        await admin.from('alphabet_characters').update({ order: i }).eq('id', order[i]);
      }
      const { data, error } = await admin.from('alphabet_characters').select('*').order('order', { ascending: true });
      if (error) return res.status(500).json({ ok: false, error: error.message });
      return res.status(200).json({ ok: true, data: data.map(shape) });
    }

    if (action === 'bulkReplace') {
      const items = body.items || [];
      await admin.from('alphabet_characters').delete().neq('id', '__none__');
      if (items.length) {
        const rows = items.map((it, i) => ({
          id: it.id || undefined, character: it.character || '', pronunciation: it.pronunciation || '', sound: it.sound || '',
          char_type: it.charType || '', examples: it.examples || '', notes: it.notes || '', status: it.status || 'DRAFT',
          version: it.version || 1, order: it.order != null ? it.order : i
        }));
        await admin.from('alphabet_characters').insert(rows);
      }
      await logChange(admin, 'alphabet', null, null, 'UPDATE', 'Impor JSON: mengganti seluruh data Aksara Saren (' + items.length + ')');
      return res.status(200).json({ ok: true, data: { count: items.length } });
    }

    return res.status(400).json({ ok: false, error: 'Aksi tidak dikenali: ' + action });
  } catch (e) {
    console.error('api/alphabet error:', e);
    return res.status(500).json({ ok: false, error: e.message || 'Terjadi kesalahan pada server.' });
  }
};
