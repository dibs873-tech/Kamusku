const { supabaseAdmin, getAuthedUser, requireAuth, getConfigError } = require('../lib/supabase-server');
const { logChange } = require('../lib/changelog');
const { diffScalarFields, diffArrayNote } = require('../lib/diff');

const STATUS_LABEL = { DRAFT: 'Draf', OFFICIAL: 'Resmi', ARCHIVED: 'Diarsipkan', REJECTED: 'Ditolak' };
const ENTRY_SELECT = 'id, word, pronunciation, status, notes, version, created_at, updated_at, meanings(*), derived_words(*), compound_words(*), idioms(*), proverbs(*), entry_categories(category_id)';

function sortByOrder(arr) {
  return (arr || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0));
}
function shapeMeaning(m) { return { id: m.id, order: m.order, partOfSpeech: m.part_of_speech, label: m.label, definition: m.definition, example: m.example, exampleTranslation: m.example_translation }; }
function shapeSubword(w) { return { id: w.id, order: w.order, word: w.word, pronunciation: w.pronunciation, meaning: w.meaning }; }
function shapeIdiom(i) { return { id: i.id, order: i.order, phrase: i.phrase, meaning: i.meaning, example: i.example, exampleTranslation: i.example_translation }; }
function shapeProverb(p) { return { id: p.id, order: p.order, phrase: p.phrase, meaning: p.meaning, literal: p.literal }; }

function shapeEntry(row) {
  return {
    id: row.id,
    word: row.word,
    pronunciation: row.pronunciation,
    status: row.status,
    notes: row.notes,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    categoryIds: (row.entry_categories || []).map((ec) => ec.category_id),
    meanings: sortByOrder((row.meanings || []).map(shapeMeaning)),
    derivedWords: sortByOrder((row.derived_words || []).map(shapeSubword)),
    compoundWords: sortByOrder((row.compound_words || []).map(shapeSubword)),
    idioms: sortByOrder((row.idioms || []).map(shapeIdiom)),
    proverbs: sortByOrder((row.proverbs || []).map(shapeProverb))
  };
}

async function fetchOneShaped(admin, id) {
  const { data, error } = await admin.from('entries').select(ENTRY_SELECT).eq('id', id).single();
  if (error) throw new Error(error.message);
  return shapeEntry(data);
}

function stripIds(items) {
  return (items || []).map((it) => { const c = Object.assign({}, it); delete c.id; return c; });
}

async function insertChildren(admin, entryId, d) {
  const tasks = [];
  if (d.meanings && d.meanings.length) {
    tasks.push(admin.from('meanings').insert(d.meanings.map((m, i) => ({
      id: m.id || undefined, entry_id: entryId, order: m.order != null ? m.order : i,
      part_of_speech: m.partOfSpeech || '', label: m.label || '', definition: m.definition || '',
      example: m.example || '', example_translation: m.exampleTranslation || ''
    }))));
  }
  if (d.derivedWords && d.derivedWords.length) {
    tasks.push(admin.from('derived_words').insert(d.derivedWords.map((w, i) => ({
      id: w.id || undefined, entry_id: entryId, order: w.order != null ? w.order : i,
      word: w.word || '', pronunciation: w.pronunciation || '', meaning: w.meaning || ''
    }))));
  }
  if (d.compoundWords && d.compoundWords.length) {
    tasks.push(admin.from('compound_words').insert(d.compoundWords.map((w, i) => ({
      id: w.id || undefined, entry_id: entryId, order: w.order != null ? w.order : i,
      word: w.word || '', pronunciation: w.pronunciation || '', meaning: w.meaning || ''
    }))));
  }
  if (d.idioms && d.idioms.length) {
    tasks.push(admin.from('idioms').insert(d.idioms.map((x, i) => ({
      id: x.id || undefined, entry_id: entryId, order: x.order != null ? x.order : i,
      phrase: x.phrase || '', meaning: x.meaning || '', example: x.example || '', example_translation: x.exampleTranslation || ''
    }))));
  }
  if (d.proverbs && d.proverbs.length) {
    tasks.push(admin.from('proverbs').insert(d.proverbs.map((x, i) => ({
      id: x.id || undefined, entry_id: entryId, order: x.order != null ? x.order : i,
      phrase: x.phrase || '', meaning: x.meaning || '', literal: x.literal || ''
    }))));
  }
  const results = await Promise.all(tasks);
  for (const r of results) if (r.error) throw new Error(r.error.message);
}

async function replaceCategories(admin, entryId, categoryIds) {
  await admin.from('entry_categories').delete().eq('entry_id', entryId);
  if (categoryIds && categoryIds.length) {
    await admin.from('entry_categories').insert(categoryIds.map((cid) => ({ entry_id: entryId, category_id: cid })));
  }
}

module.exports = async function handler(req, res) {
  const cfgErr = getConfigError();
  if (cfgErr) return res.status(500).json({ ok: false, error: cfgErr });
  const admin = supabaseAdmin();

  try {
    if (req.method === 'GET') {
      const user = await getAuthedUser(req);
      let q = admin.from('entries').select(ENTRY_SELECT).order('word', { ascending: true });
      if (!user) q = q.eq('status', 'OFFICIAL');
      const { data, error } = await q;
      if (error) return res.status(500).json({ ok: false, error: error.message });
      return res.status(200).json({ ok: true, data: data.map(shapeEntry) });
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ ok: false, error: 'Method not allowed' });
    }

    const user = await requireAuth(req, res);
    if (!user) return;

    const body = req.body || {};
    const action = body.action;

    if (action === 'create') {
      const d = body.data || {};
      const { data: created, error } = await admin.from('entries')
        .insert({ word: d.word || '', pronunciation: d.pronunciation || '', status: d.status || 'DRAFT', notes: d.notes || '' })
        .select().single();
      if (error) return res.status(500).json({ ok: false, error: error.message });
      await insertChildren(admin, created.id, d);
      await replaceCategories(admin, created.id, d.categoryIds);
      await logChange(admin, 'entry', created.id, created.word, 'CREATE', 'Membuat Kata baru: "' + created.word + '"');
      return res.status(201).json({ ok: true, data: await fetchOneShaped(admin, created.id) });
    }

    if (action === 'update') {
      const id = body.id;
      const d = body.data || {};
      const original = await fetchOneShaped(admin, id).catch(() => null);
      if (!original) return res.status(404).json({ ok: false, error: 'Kata tidak ditemukan.' });

      const fieldDefs = [{ key: 'word', label: 'Kata' }, { key: 'pronunciation', label: 'Pelafalan' }, { key: 'status', label: 'Status' }, { key: 'notes', label: 'Catatan' }];
      const fieldDiff = diffScalarFields(original, d, fieldDefs);

      const { data: currentRow } = await admin.from('entries').select('version').eq('id', id).single();
      await admin.from('entries').update({
        word: d.word || '', pronunciation: d.pronunciation || '', status: d.status || 'DRAFT', notes: d.notes || '',
        version: (currentRow ? currentRow.version : original.version) + 1, updated_at: new Date().toISOString()
      }).eq('id', id);

      await admin.from('meanings').delete().eq('entry_id', id);
      await admin.from('derived_words').delete().eq('entry_id', id);
      await admin.from('compound_words').delete().eq('entry_id', id);
      await admin.from('idioms').delete().eq('entry_id', id);
      await admin.from('proverbs').delete().eq('entry_id', id);
      await insertChildren(admin, id, d);
      await replaceCategories(admin, id, d.categoryIds);

      const parts = fieldDiff.map((f) => {
        if (f.field === 'status') return 'Status: ' + (STATUS_LABEL[f.oldValue] || f.oldValue || '\u2014') + ' \u2192 ' + (STATUS_LABEL[f.newValue] || f.newValue || '\u2014');
        if (f.field === 'word') return 'Kata: "' + (f.oldValue || '\u2014') + '" \u2192 "' + (f.newValue || '\u2014') + '"';
        return f.label + ' diubah';
      });
      const arrNotes = [
        diffArrayNote(original.meanings, d.meanings, 'Makna'),
        diffArrayNote(original.derivedWords, d.derivedWords, 'Kata turunan'),
        diffArrayNote(original.compoundWords, d.compoundWords, 'Kata majemuk'),
        diffArrayNote(original.idioms, d.idioms, 'Ungkapan'),
        diffArrayNote(original.proverbs, d.proverbs, 'Peribahasa')
      ].filter(Boolean);
      const allParts = parts.concat(arrNotes);
      const finalWord = d.word || original.word;
      const desc = allParts.length ? ('Memperbarui "' + finalWord + '": ' + allParts.join('; ')) : ('Memperbarui "' + finalWord + '"');
      await logChange(admin, 'entry', id, finalWord, 'UPDATE', desc, fieldDiff);

      return res.status(200).json({ ok: true, data: await fetchOneShaped(admin, id) });
    }

    if (action === 'archive' || action === 'restore') {
      const id = body.id;
      const { data: row } = await admin.from('entries').select('id, word, status, previous_status, version').eq('id', id).single();
      if (!row) return res.status(404).json({ ok: false, error: 'Kata tidak ditemukan.' });
      if (action === 'archive') {
        await admin.from('entries').update({ previous_status: row.status, status: 'ARCHIVED', version: row.version + 1, updated_at: new Date().toISOString() }).eq('id', id);
        await logChange(admin, 'entry', id, row.word, 'ARCHIVE', 'Mengarsipkan "' + row.word + '"');
      } else {
        const target = row.previous_status || 'DRAFT';
        await admin.from('entries').update({ status: target, previous_status: null, version: row.version + 1, updated_at: new Date().toISOString() }).eq('id', id);
        await logChange(admin, 'entry', id, row.word, 'RESTORE', 'Memulihkan "' + row.word + '"');
      }
      return res.status(200).json({ ok: true, data: await fetchOneShaped(admin, id) });
    }

    if (action === 'setStatus') {
      const id = body.id;
      const status = body.status;
      const { data: row } = await admin.from('entries').select('id, word, status, version').eq('id', id).single();
      if (!row) return res.status(404).json({ ok: false, error: 'Kata tidak ditemukan.' });
      await admin.from('entries').update({ status: status, version: row.version + 1, updated_at: new Date().toISOString() }).eq('id', id);
      await logChange(admin, 'entry', id, row.word, 'STATUS_CHANGE', 'Status: ' + (STATUS_LABEL[row.status] || row.status) + ' \u2192 ' + (STATUS_LABEL[status] || status),
        [{ field: 'status', label: 'Status', oldValue: row.status, newValue: status }]);
      return res.status(200).json({ ok: true, data: await fetchOneShaped(admin, id) });
    }

    if (action === 'duplicate') {
      const id = body.id;
      const original = await fetchOneShaped(admin, id).catch(() => null);
      if (!original) return res.status(404).json({ ok: false, error: 'Kata tidak ditemukan.' });
      const newWord = original.word + ' (salinan)';
      const { data: created, error } = await admin.from('entries')
        .insert({ word: newWord, pronunciation: original.pronunciation, status: 'DRAFT', notes: original.notes })
        .select().single();
      if (error) return res.status(500).json({ ok: false, error: error.message });
      await insertChildren(admin, created.id, {
        meanings: stripIds(original.meanings), derivedWords: stripIds(original.derivedWords),
        compoundWords: stripIds(original.compoundWords), idioms: stripIds(original.idioms), proverbs: stripIds(original.proverbs)
      });
      await replaceCategories(admin, created.id, original.categoryIds);
      await logChange(admin, 'entry', created.id, newWord, 'DUPLICATE', 'Menduplikasi "' + original.word + '" menjadi "' + newWord + '"');
      return res.status(201).json({ ok: true, data: await fetchOneShaped(admin, created.id) });
    }

    if (action === 'delete') {
      const id = body.id;
      const { data: row } = await admin.from('entries').select('word').eq('id', id).single();
      if (!row) return res.status(404).json({ ok: false, error: 'Kata tidak ditemukan.' });
      await admin.from('entries').delete().eq('id', id);
      await logChange(admin, 'entry', id, row.word, 'DELETE', 'Menghapus "' + row.word + '"');
      return res.status(200).json({ ok: true, data: { id } });
    }

    if (action === 'bulkReplace') {
      const items = body.items || [];
      await admin.from('entries').delete().neq('id', '__none__');
      for (const it of items) {
        const insertRow = { id: it.id || undefined, word: it.word || '', pronunciation: it.pronunciation || '', status: it.status || 'DRAFT', notes: it.notes || '', version: it.version || 1 };
        const { data: created, error } = await admin.from('entries').insert(insertRow).select().single();
        if (error) continue;
        await insertChildren(admin, created.id, it);
        await replaceCategories(admin, created.id, it.categoryIds);
      }
      await logChange(admin, 'entry', null, null, 'UPDATE', 'Impor JSON: mengganti seluruh data Kata (' + items.length + ' kata)');
      return res.status(200).json({ ok: true, data: { count: items.length } });
    }

    return res.status(400).json({ ok: false, error: 'Aksi tidak dikenali: ' + action });
  } catch (e) {
    console.error('api/entries error:', e);
    return res.status(500).json({ ok: false, error: e.message || 'Terjadi kesalahan pada server.' });
  }
};
