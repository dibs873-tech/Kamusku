const { supabaseAdmin, requireAuth, getConfigError } = require('../lib/supabase-server');
const { logChange } = require('../lib/changelog');
const { diffScalarFields } = require('../lib/diff');

function shape(row) {
  return {
    languageName: row.language_name, languageCode: row.language_code, writingSystemName: row.writing_system_name,
    description: row.description, languageVersion: row.language_version,
    partsOfSpeech: row.parts_of_speech || [], usageLabels: row.usage_labels || [], charTypes: row.char_types || []
  };
}

module.exports = async function handler(req, res) {
  const cfgErr = getConfigError();
  if (cfgErr) return res.status(500).json({ ok: false, error: cfgErr });
  const admin = supabaseAdmin();

  try {
    if (req.method === 'GET') {
      // Public: entry forms and the public site need the POS/label lists
      // and language name even for visitors who aren't logged in.
      const { data, error } = await admin.from('settings').select('*').eq('id', 1).single();
      if (error) return res.status(500).json({ ok: false, error: error.message });
      return res.status(200).json({ ok: true, data: shape(data) });
    }

    if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' });

    const user = await requireAuth(req, res);
    if (!user) return;

    const body = req.body || {};
    const d = body.data || {};

    const { data: original } = await admin.from('settings').select('*').eq('id', 1).single();
    const fieldDiff = diffScalarFields(
      { languageName: original.language_name, languageCode: original.language_code, writingSystemName: original.writing_system_name, description: original.description, languageVersion: original.language_version },
      d, [{ key: 'languageName', label: 'Nama Bahasa' }, { key: 'languageCode', label: 'Kode Bahasa' }, { key: 'writingSystemName', label: 'Sistem Tulisan' }, { key: 'description', label: 'Deskripsi' }, { key: 'languageVersion', label: 'Versi Bahasa' }]
    );

    const { data: updated, error } = await admin.from('settings').update({
      language_name: d.languageName || '', language_code: d.languageCode || '', writing_system_name: d.writingSystemName || '',
      description: d.description || '', language_version: d.languageVersion || '',
      parts_of_speech: d.partsOfSpeech || [], usage_labels: d.usageLabels || [], char_types: d.charTypes || []
    }).eq('id', 1).select().single();
    if (error) return res.status(500).json({ ok: false, error: error.message });

    const desc = fieldDiff.length ? ('Memperbarui pengaturan bahasa: ' + fieldDiff.map((f) => f.label).join(', ')) : 'Memperbarui pengaturan bahasa';
    await logChange(admin, 'settings', 'language-settings', updated.language_name, 'UPDATE', desc, fieldDiff);

    return res.status(200).json({ ok: true, data: shape(updated) });
  } catch (e) {
    console.error('api/settings error:', e);
    return res.status(500).json({ ok: false, error: e.message || 'Terjadi kesalahan pada server.' });
  }
};
