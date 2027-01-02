// CWL rotations: makes them, and reads/writes them as Excel files in the same layout as the clan's Google Sheet.
// Used by the staff panel. No packages needed: an .xlsx file is a zip of small XML files.
const Rotation = (() => {
  /* ---------- making a rotation ---------- */
  // players: strongest first. Every day exactly `size` play. Days off are shared as evenly as possible,
  // starting with the weakest accounts, so nobody sits out twice before everyone has sat out once.
  function make(players, size) {
    const list = players.map(p => ({tag:p.tag, name:p.name, days:Array(7).fill(true)}));
    const off = Math.max(0, list.length - size), count = list.map(() => 0);
    for (const day of [1, 2, 3, 4, 5, 6, 0]) {
      const order = list.map((_, i) => i).sort((a, b) => count[a] - count[b] || b - a);
      for (const i of order.slice(0, off)) { list[i].days[day] = false; count[i]++; }
    }
    return list;
  }
  const perDay = players => Array.from({length:7}, (_, d) => players.filter(p => p.days[d]).length);
  const wars = p => p.days.filter(Boolean).length;

  /* ---------- reading tables ---------- */
  const isIn = v => /^(in|yes|y|x|1|true|✓|✅)$/i.test(String(v ?? "").trim());
  // tabs: [{name, rows:[[cell]]}]. Returns one rotation per tab that has a clan and a "Player Tag / Day 1…7" table.
  function fromTabs(tabs, clans) {
    const found = [], skipped = [];
    for (const t of tabs) {
      const head = t.rows.findIndex(r => r.some(c => /player\s*tag/i.test(c)) && r.some(c => /^\s*day\s*1\s*$/i.test(c)));
      if (head < 0) { skipped.push(`${t.name}: no "Player Tag" and "Day 1" columns`); continue; }
      const above = t.rows.slice(0, head).map(r => r.join(" ")).join("\n");
      const tag = (above.match(/#[0289PYLQGRJCUV]{3,12}/i) || [""])[0].toUpperCase();
      const clan = tag ? clans.find(c => c.tag === tag) : clans.find(c => `${t.name} ${above}`.toLowerCase().includes(c.name.toLowerCase()));
      if (!clan) { skipped.push(`${t.name}: ${tag ? `${tag} isn't in this month's clans` : "no clan tag"}`); continue; }
      const col = re => t.rows[head].findIndex(c => re.test(String(c).trim()));
      const tagCol = col(/player\s*tag/i), nameCol = col(/^(member|name|player)$/i), dayCols = [1,2,3,4,5,6,7].map(d => col(new RegExp(`^day\\s*${d}$`, "i")));
      if (dayCols.includes(-1)) { skipped.push(`${t.name}: needs columns Day 1 to Day 7`); continue; }
      const players = t.rows.slice(head + 1).filter(r => /^\s*#/.test(r[tagCol] || "")).map(r => ({
        tag:String(r[tagCol]).trim().toUpperCase(), name:String(r[nameCol] || r[tagCol]).trim(), days:dayCols.map(c => isIn(r[c])),
      }));
      if (!players.length) { skipped.push(`${t.name}: no players`); continue; }
      found.push({clan:clan.tag, size:Math.max(...perDay(players)) > 15 ? 30 : 15, players});
    }
    return {found, skipped};
  }

  function readCsv(text) {
    const rows = [[]]; let cell = "", quoted = false;
    text = text.replace(/^\uFEFF/, "");
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; }
      else if (c === '"') quoted = true;
      else if (c === ",") { rows.at(-1).push(cell); cell = ""; }
      else if (c === "\n") { rows.at(-1).push(cell.replace(/\r$/, "")); cell = ""; rows.push([]); }
      else cell += c;
    }
    rows.at(-1).push(cell);
    return rows;
  }

  /* ---------- reading .xlsx ---------- */
  async function unzip(buffer) {
    const v = new DataView(buffer), bytes = new Uint8Array(buffer), files = new Map();
    let end = bytes.length - 22;
    while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error("That isn't an Excel file.");
    let p = v.getUint32(end + 16, true);
    for (let n = v.getUint16(end + 10, true); n > 0; n--) {
      const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nameLen = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
      const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
      files.set(name, {method, data:bytes.subarray(start, start + size)});
      p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return async name => {
      const f = files.get(name); if (!f) return null;
      const stream = f.method ? new Blob([f.data]).stream().pipeThrough(new DecompressionStream("deflate-raw")) : new Blob([f.data]).stream();
      return new DOMParser().parseFromString(await new Response(stream).text(), "application/xml");
    };
  }
  const all = (node, name) => [...node.getElementsByTagNameNS("*", name)];
  const textOf = node => all(node, "t").filter(t => t.parentNode.localName !== "rPh").map(t => t.textContent).join("");

  async function readXlsx(buffer) {
    const open = await unzip(buffer), book = await open("xl/workbook.xml"), rels = await open("xl/_rels/workbook.xml.rels");
    if (!book || !rels) throw new Error("That isn't an Excel file.");
    const shared = await open("xl/sharedStrings.xml"), strings = shared ? all(shared, "si").map(textOf) : [];
    const target = new Map(all(rels, "Relationship").map(r => [r.getAttribute("Id"), r.getAttribute("Target")]));
    const tabs = [];
    for (const s of all(book, "sheet")) {
      const path = target.get(s.getAttribute("r:id")) || "", sheet = await open(path.startsWith("/") ? path.slice(1) : "xl/" + path);
      if (!sheet) continue;
      const rows = all(sheet, "row").map(r => {
        const out = [];
        for (const c of all(r, "c")) {
          const letters = (c.getAttribute("r") || "").replace(/\d+/g, ""), type = c.getAttribute("t"), value = all(c, "v")[0]?.textContent ?? "";
          const i = letters ? [...letters].reduce((a, l) => a * 26 + l.charCodeAt(0) - 64, 0) - 1 : out.length;
          out[i] = type === "s" ? strings[+value] ?? "" : type === "inlineStr" ? textOf(c) : value;
        }
        return Array.from(out, x => x ?? "");
      });
      tabs.push({name:s.getAttribute("name"), rows});
    }
    return tabs;
  }

  /* ---------- writing .xlsx ---------- */
  const CRC = Array.from({length:256}, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = b => { let c = ~0; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
  function zip(files) {
    const parts = [], central = []; let at = 0;
    for (const [name, text] of files) {
      const n = new TextEncoder().encode(name), d = new TextEncoder().encode(text);
      const info = new DataView(new ArrayBuffer(26));
      info.setUint16(0, 20, true); info.setUint16(2, 0x800, true); info.setUint16(8, 0x21, true); // version, UTF-8, date 1980-01-01
      info.setUint32(10, crc(d), true); info.setUint32(14, d.length, true); info.setUint32(18, d.length, true); info.setUint16(22, n.length, true);
      const local = [new Uint8Array([0x50,0x4b,3,4]), new Uint8Array(info.buffer), n, d];
      const tail = new DataView(new ArrayBuffer(14)); tail.setUint32(10, at, true);
      central.push(new Uint8Array([0x50,0x4b,1,2,20,0]), new Uint8Array(info.buffer), new Uint8Array(tail.buffer), n);
      parts.push(...local); at += 30 + n.length + d.length;
    }
    const size = central.reduce((a, x) => a + x.length, 0), end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
    return new Blob([...parts, ...central, new Uint8Array(end.buffer)], {type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
  }
  const xml = s => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
  const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', NS = "http://schemas.openxmlformats.org/", MAIN = `xmlns="${NS}spreadsheetml/2006/main"`;

  // Names in the Excel file. "Roster" at the top has the details: "Champions 2 [A] | Normal CWL WW 183k+".
  // The tab at the bottom is short: "Ch2A | Normal CWL | Rising Doom" (Excel allows 31 characters).
  const SHORT = {Champion:"Ch"}; // the others use one letter: M2 = Master 2, C2 = Crystal 2
  function sheetNames({clan, label, code}) {
    const m = /^(\w+) ?(\d?) ?([A-Z]?)$/.exec(code || ""), now = /\(now (.+)\)/.exec(label || ""), plural = s => s.replace(" League", "").replace(/^(Champion|Master)\b/, "$1s");
    const k = n => `${Math.round(n / 100) / 10}k`, lo = clan.minTh || 1, hi = clan.maxTh, normal = clan.lazy === false && "Normal CWL";
    const th = hi && (lo === hi ? `TH${hi}` : lo > 1 ? `TH${lo}-${hi}` : "");
    const ww = clan.minWeight && clan.maxWeight ? `WW ${k(clan.minWeight)}-${k(clan.maxWeight)}` : clan.minWeight ? `WW ${k(clan.minWeight)}+` : clan.maxWeight ? `WW up to ${k(clan.maxWeight)}` : "";
    const league = m && [plural(m[1]), m[2], m[3] && `[${m[3]}]`, now && `(now ${plural(now[1])})`].filter(Boolean).join(" ");
    const roster = [league, [normal || th, ww].filter(Boolean).join(" ")].filter(Boolean).join(" | ");
    const start = m && (SHORT[m[1]] || m[1][0]) + m[2] + m[3], kind = normal || (lo === hi && th);
    const tab = [[start, kind, clan.name], [start, clan.name]].map(x => x.filter(Boolean).join(" | ").replace(/[\[\]:*?/\\]/g, "")).find((x, i) => i || x.length <= 31).slice(0, 31);
    return {roster, tab: tab || clan.tag.slice(1)};
  }

  // rotations: [{clan:{name,tag,…rules}, players, label:"Champion League 2A", code:"Champion 2A"}]
  // The sheets are read-only: changes belong in the staff panel. The password is random, so nobody has it.
  function writeXlsx(season, rotations) {
    const lock = (0xc000 + Math.floor(Math.random() * 0x3fff)).toString(16).toUpperCase();
    const used = new Set();
    const tabs = rotations.map(r => {
      const {roster, tab:base} = sheetNames(r); let name = base;
      for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base.slice(0, 28)} ${i}`;
      used.add(name.toLowerCase());
      const cell = (v, head) => typeof v === "number" ? `<c><v>${v}</v></c>` : `<c t="inlineStr"${v === "OUT" ? ' s="1"' : v === "IN" ? ' s="2"' : head ? ' s="3"' : ""}><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
      const rows = [[`Season: ${season}`], ...(roster ? [[`Roster: ${roster}`]] : []), [`Clan: ${r.clan.name}`], [`Clan Tag: ${r.clan.tag}`], [], ["No.","Member","Player Tag","Total Wars",...[1,2,3,4,5,6,7].map(d => "Day " + d)],
        ...r.players.map((p, i) => [i + 1, p.name, p.tag, wars(p), ...p.days.map(d => d ? "IN" : "OUT")])];
      return {name, xml:`${HEAD}<worksheet ${MAIN}><cols><col min="1" max="1" width="5" customWidth="1"/><col min="2" max="2" width="24" customWidth="1"/><col min="3" max="3" width="14" customWidth="1"/><col min="4" max="4" width="11" customWidth="1"/></cols><sheetData>${rows.map(x => `<row>${x.map(v => cell(v, x[0] === "No.")).join("")}</row>`).join("")}</sheetData><sheetProtection password="${lock}" sheet="1" objects="1" scenarios="1"/></worksheet>`};
    });
    const each = f => tabs.map((t, i) => f(t, i + 1)).join("");
    return zip([
      ["[Content_Types].xml", `${HEAD}<Types xmlns="${NS}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${each((t, i) => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)}</Types>`],
      ["_rels/.rels", `${HEAD}<Relationships xmlns="${NS}package/2006/relationships"><Relationship Id="rId1" Type="${NS}officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ["xl/workbook.xml", `${HEAD}<workbook ${MAIN} xmlns:r="${NS}officeDocument/2006/relationships"><sheets>${each((t, i) => `<sheet name="${xml(t.name)}" sheetId="${i}" r:id="rId${i}"/>`)}</sheets></workbook>`],
      ["xl/_rels/workbook.xml.rels", `${HEAD}<Relationships xmlns="${NS}package/2006/relationships">${each((t, i) => `<Relationship Id="rId${i}" Type="${NS}officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i}.xml"/>`)}<Relationship Id="rId${tabs.length + 1}" Type="${NS}officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
      ["xl/styles.xml", `${HEAD}<styleSheet ${MAIN}><fonts count="2"><font/><font><b/><color rgb="FFFFFFFF"/></font></fonts><fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF8C9C9"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFCDEFD9"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF356854"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf xfId="0"/><xf xfId="0" fillId="2" applyFill="1"/><xf xfId="0" fillId="3" applyFill="1"/><xf xfId="0" fontId="1" fillId="4" applyFont="1" applyFill="1"/></cellXfs></styleSheet>`],
      ...tabs.map((t, i) => [`xl/worksheets/sheet${i + 1}.xml`, t.xml]),
    ]);
  }

  return {make, perDay, wars, fromTabs, readCsv, readXlsx, writeXlsx, sheetNames};
})();
if (typeof module !== "undefined") module.exports = Rotation;
