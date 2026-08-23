const { supabaseAdmin, getAuthedUser, requireAuth, getConfigError } = require('../lib/supabase-server');
const { logChange } = require('../lib/changelog');
const { diffScalarFields } = require('../lib/diff');

const STATUS_LABEL = { DRAFT: 'Draf', OFFICIAL: 'Resmi', ARCHIVED: 'Diarsipkan', REJECTED: 'Ditolak' };

function shape(row) {
  return { id: row.id, name: row.name, description: row.description, status: row.status, version: row.version, createdAt: row.created_at, updatedAt: row.updated_at };
}

module.exports = async function handler(req, res) {
  const cfgErr = getConfigError();
  if (cfgErr) return res.status(500).json({ ok: false, error: cfgErr });
  const admin = supabaseAdmin();

  try {
    if (req.method === 'GET') {
      const user = await getAuthedUser(req);
      let q = admin.from('categories').select('*').order('name', { ascending: true });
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
      const { data: created, error } = await admin.from('categories').insert({ name: d.name || '', description: d.description || '', status: d.status || 'DRAFT' }).select().single();
      if (error) return res.status(500).json({ ok: false, error: error.message });
      await logChange(admin, 'category', created.id, created.name, 'CREATE', 'Membuat Kategori baru: "' + created.name + '"');
      return res.status(201).json({ ok: true, data: shape(created) });
    }

    if (action === 'update') {
      const id = body.id;
      const d = body.data || {};
      const { data: original } = await admin.from('categories').select('*').eq('id', id).single();
      if (!original) return res.status(404).json({ ok: false, error: 'Kategori tidak ditemukan.' });
      const fieldDiff = diffScalarFields(
        { name: original.name, description: original.description, status: original.status },
        d, [{ key: 'name', label: 'Nama' }, { key: 'description', label: 'Deskripsi' }, { key: 'status', label: 'Status' }]
      );
      const { data: updated, error } = await admin.from('categories').update({
        name: d.name || '', description: d.description || '', status: d.status || 'DRAFT',
        version: original.version + 1, updated_at: new Date().toISOString()
      }).eq('id', id).select().single();
      if (error) return res.status(500).json({ ok: false, error: error.message });
      const parts = fieldDiff.map((f) => f.field === 'status' ? ('Status: ' + (STATUS_LABEL[f.oldValue] || f.oldValue) + ' \u2192 ' + (STATUS_LABEL[f.newValue] || f.newValue)) : (f.label + ' diubah'));
      const finalName = d.name || original.name;
      await logChange(admin, 'category', id, finalName, 'UPDATE', parts.length ? ('Memperbarui "' + finalName + '": ' + parts.join('; ')) : ('Memperbarui "' + finalName + '"'), fieldDiff);
      return res.status(200).json({ ok: true, data: shape(updated) });
    }

    if (action === 'archive' || action === 'restore') {
      const id = body.id;
      const { data: row } = await admin.from('categories').select('*').eq('id', id).single();
      if (!row) return res.status(404).json({ ok: false, error: 'Kategori tidak ditemukan.' });
      let updated;
      if (action === 'archive') {
        ({ data: updated } = await admin.from('categories').update({ previous_status: row.status, status: 'ARCHIVED', version: row.version + 1, updated_at: new Date().toISOString() }).eq('id', id).select().single());
        await logChange(admin, 'category', id, row.name, 'ARCHIVE', 'Mengarsipkan "' + row.name + '"');
      } else {
        const target = row.previous_status || 'DRAFT';
        ({ data: updated } = await admin.from('categories').update({ status: target, previous_status: null, version: row.version + 1, updated_at: new Date().toISOString() }).eq('id', id).select().single());
        await logChange(admin, 'category', id, row.name, 'RESTORE', 'Memulihkan "' + row.name + '"');
      }
      return res.status(200).json({ ok: true, data: shape(updated) });
    }

    if (action === 'setStatus') {
      const id = body.id;
      const status = body.status;
      const { data: row } = await admin.from('categories').select('*').eq('id', id).single();
      if (!row) return res.status(404).json({ ok: false, error: 'Kategori tidak ditemukan.' });
      const { data: updated, error } = await admin.from('categories').update({ status: status, version: row.version + 1, updated_at: new Date().toISOString() }).eq('id', id).select().single();
      if (error) return res.status(500).json({ ok: false, error: error.message });
      await logChange(admin, 'category', id, row.name, 'STATUS_CHANGE', 'Status: ' + (STATUS_LABEL[row.status] || row.status) + ' \u2192 ' + (STATUS_LABEL[status] || status),
        [{ field: 'status', label: 'Status', oldValue: row.status, newValue: status }]);
      return res.status(200).json({ ok: true, data: shape(updated) });
    }

    if (action === 'duplicate') {
      const id = body.id;
      const { data: original } = await admin.from('categories').select('*').eq('id', id).single();
      if (!original) return res.status(404).json({ ok: false, error: 'Kategori tidak ditemukan.' });
      const newName = original.name + ' (salinan)';
      const { data: created, error } = await admin.from('categories').insert({ name: newName, description: original.description, status: 'DRAFT' }).select().single();
      if (error) return res.status(500).json({ ok: false, error: error.message });
      await logChange(admin, 'category', created.id, newName, 'DUPLICATE', 'Menduplikasi "' + original.name + '" menjadi "' + newName + '"');
      return res.status(201).json({ ok: true, data: shape(created) });
    }

    if (action === 'delete') {
      const id = body.id;
      const { data: row } = await admin.from('categories').select('name').eq('id', id).single();
      if (!row) return res.status(404).json({ ok: false, error: 'Kategori tidak ditemukan.' });
      await admin.from('categories').delete().eq('id', id);
      await logChange(admin, 'category', id, row.name, 'DELETE', 'Menghapus "' + row.name + '"');
      return res.status(200).json({ ok: true, data: { id } });
    }

    if (action === 'bulkReplace') {
      const items = body.items || [];
      await admin.from('categories').delete().neq('id', '__none__');
      if (items.length) {
        const rows = items.map((it) => ({ id: it.id || undefined, name: it.name || '', description: it.description || '', status: it.status || 'DRAFT', version: it.version || 1 }));
        await admin.from('categories').insert(rows);
      }
      await logChange(admin, 'category', null, null, 'UPDATE', 'Impor JSON: mengganti seluruh data Kategori (' + items.length + ')');
      return res.status(200).json({ ok: true, data: { count: items.length } });
    }

    return res.status(400).json({ ok: false, error: 'Aksi tidak dikenali: ' + action });
  } catch (e) {
    console.error('api/categories error:', e);
    return res.status(500).json({ ok: false, error: e.message || 'Terjadi kesalahan pada server.' });
  }
};
