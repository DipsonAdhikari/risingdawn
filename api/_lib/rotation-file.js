// The rotations as an online Excel sheet.
// /rotations.xlsx  the file itself
// /excel           the link to share: opens that file in Microsoft's online Excel viewer (view only)
// Like the rotations page, both only work once staff have confirmed the spin. Until then they go to /rotations.
const crypto = require("crypto");
const Rotation = require("../../public/rotation.js");
const { publicSeason } = require("./season");

async function rotationFile(req, res, kind) {
  const s = await publicSeason();
  // Clans where everyone plays every day have no sheet.
  const list = (s.rotations || []).filter((r) => r.players.length > r.size);
  const sheets = (s.clans || []).flatMap((c) => list.filter((r) => r.clan === c.tag).map((r) => ({ clan: c, players: r.players, label: c.label, code: c.code })));
  const go = (url) => { res.setHeader("Location", url); return res.status(302).end(); };
  if (!sheets.length) return go("/rotations");
  if (kind === "view") {
    // The viewer remembers a file by its address, so the address changes whenever the rotations do.
    const v = crypto.createHash("sha256").update(JSON.stringify(sheets.map((x) => [x.clan.name, x.label, x.players]))).digest("hex").slice(0, 10);
    return go(`https://view.officeapps.live.com/op/view.aspx?src=${encodeURIComponent(`https://${req.headers.host}/rotations.xlsx?v=${v}`)}`);
  }
  const file = Buffer.from(await Rotation.writeXlsx(s.id, sheets).arrayBuffer());
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `inline; filename="cwl-rotations-${s.id}.xlsx"`);
  return res.status(200).end(file);
}

module.exports = { rotationFile };
