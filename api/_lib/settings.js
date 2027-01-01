// Small settings staff change in the staff panel, one row each in the site_settings table.
const { db } = require("./db");

// The saved value, or null (nothing saved, table missing, or database down), so callers use their default.
async function readSetting(key) {
  try {
    const [row] = (await db(`site_settings?key=eq.${encodeURIComponent(key)}&select=value`)) || [];
    return row ? row.value : null;
  } catch (e) {
    console.error(`setting ${key}:`, e.message);
    return null;
  }
}

const saveSetting = (key, value) => db("site_settings", {
  method: "POST", body: { key, value, updated_at: new Date().toISOString() }, prefer: "resolution=merge-duplicates,return=minimal",
});

module.exports = { readSetting, saveSetting };
