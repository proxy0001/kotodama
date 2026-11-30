// Build N5 curriculum JSON from open sources in content/sources/.
// Output: content/n5/curriculum.json (bundled into the Worker).
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const src = (f) => new URL(`../content/sources/${f}`, import.meta.url);

// ---------- units ----------
const units = [
  ["U00", "平假名", "あ〜ん、濁音、半濁音"],
  ["U01", "片假名", "ア〜ン、外來語、長音"],
  ["U02", "はじめまして", "AはBです、の、も、か"],
  ["U03", "數字・時間・日期", "〜時〜分、〜から〜まで、價錢"],
  ["U04", "これ・それ・あれ", "こそあど、だれ、なん"],
  ["U05", "動詞ます形", "を・へ・に・で・と、ます／ました"],
  ["U06", "あります・います", "存在句、位置、や"],
  ["U07", "形容詞", "い形・な形、くて、あまり"],
  ["U08", "過去式", "でした、かったです"],
  ["U09", "好き・ほしい・たい", "が（對象）、たい、から"],
  ["U10", "て形", "てください、ています、てから"],
  ["U11", "辞書形・ない形・た形", "ないでください、ことができる"],
  ["U12", "比較・頻度・數量", "より、いちばん、量詞"],
  ["U13", "時間連接", "まえに、あとで、とき、たり"],
  ["U14", "邀約・推測・語氣", "ましょう、でしょう、ね・よ、は vs が"],
].map(([id, title, description], ord) => ({ id, ord, title, description }));

// ---------- kana ----------
const romaji = "a i u e o ka ki ku ke ko sa shi su se so ta chi tsu te to na ni nu ne no ha hi fu he ho ma mi mu me mo ya yu yo ra ri ru re ro wa wo n ga gi gu ge go za ji zu ze zo da ji zu de do ba bi bu be bo pa pi pu pe po".split(" ");
const hira = "あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをんがぎぐげござじずぜぞだぢづでどばびぶべぼぱぴぷぺぽ";
const kata = "アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲンガギグゲゴザジズゼゾダヂヅデドバビブベボパピプペポ";
const kanaItems = [];
[...hira].forEach((ch, i) =>
  kanaItems.push({ id: `k.h.${ch}`, type: "kana", unit: "U00", jp: ch, reading: romaji[i], meaning: romaji[i], ord: i }),
);
[...kata].forEach((ch, i) =>
  kanaItems.push({ id: `k.k.${ch}`, type: "kana", unit: "U01", jp: ch, reading: romaji[i], meaning: romaji[i], ord: i }),
);

// ---------- kanji ----------
const kanjiSrc = JSON.parse(readFileSync(src("kanji-n5.json"), "utf8"));
const kanjiItems = Object.entries(kanjiSrc)
  .sort((a, b) => (a[1].freq ?? 9999) - (b[1].freq ?? 9999))
  .map(([ch, v], i) => ({
    id: `j.${ch}`,
    type: "kanji",
    unit: null,
    jp: ch,
    reading: [...(v.readings_kun ?? []), ...(v.readings_on ?? [])].slice(0, 4).join("、"),
    meaning: (v.meanings ?? []).slice(0, 3).join(", "),
    data: { on: v.readings_on, kun: v.readings_kun, strokes: v.strokes },
    ord: i,
  }));

// ---------- vocab ----------
function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const [header, ...vrows] = parseCsv(readFileSync(src("vocab-n5.csv"), "utf8"));
const col = Object.fromEntries(header.map((h, i) => [h, i]));
const seen = new Set();
const vocabItems = vrows
  .filter((r) => r[col.expression])
  .map((r) => {
    const tags = r[col.tags].split(" ");
    const genki = tags.find((t) => t.startsWith("Genki_Ln."));
    return {
      jp: r[col.expression],
      reading: r[col.reading],
      meaning: r[col.meaning],
      level: genki ? Number(genki.split(".")[1]) : 24,
    };
  })
  .filter((v) => (seen.has(v.jp + v.reading) ? false : (seen.add(v.jp + v.reading), true)))
  .sort((a, b) => a.level - b.level)
  .map((v, i) => ({
    id: `v.${v.jp}.${v.reading}`,
    type: "vocab",
    unit: null,
    jp: v.jp,
    reading: v.reading,
    meaning: v.meaning,
    data: { level: v.level },
    ord: i,
  }));

// ---------- grammar ----------
const grammarSrc = JSON.parse(readFileSync(src("grammar-n5.json"), "utf8"));
const unitOrd = Object.fromEntries(units.map((u) => [u.id, u.ord]));
const grammarItems = grammarSrc
  .map((g, i) => ({
    id: g.id,
    type: "grammar",
    unit: g.unit,
    jp: g.pattern,
    reading: "",
    meaning: g.meaning_zh,
    data: { ex_jp: g.ex_jp, ex_zh: g.ex_zh },
    ord: unitOrd[g.unit] * 100 + i,
  }))
  .sort((a, b) => a.ord - b.ord);

const items = [...kanaItems, ...kanjiItems, ...vocabItems, ...grammarItems];

// ---------- L3 sources + tags ----------
const SOURCE = {
  kana: "標準五十音",
  kanji: "KANJIDIC2 (EDRDG, CC BY-SA 4.0) via kanji-data; JLPT 級數: J. Waller",
  vocab: "JLPT N5 語彙表: J. Waller (tanos.co.uk, CC BY) via open-anki-jlpt-decks",
  grammar: "本專案整理",
};
for (const it of items) {
  it.source = SOURCE[it.type];
  const tags = [`type:${it.type}`];
  if (it.unit) tags.push(`unit:${it.unit}`);
  if (it.type === "vocab") {
    tags.push(`lesson:${it.data.level}`);
    if (/^to /.test(it.meaning)) tags.push("pos:verb");
    if (/[ァ-ヴー]/.test(it.jp)) tags.push("katakana-word");
  }
  if (it.type === "kana") {
    if (/[がぎぐげござじずぜぞだぢづでどばびぶべぼガギグゲゴザジズゼゾダヂヅデドバビブベボ]/.test(it.jp)) tags.push("dakuten");
    if (/[ぱぴぷぺぽパピプペポ]/.test(it.jp)) tags.push("handakuten");
  }
  it.tags = tags;
}

// ---------- L2 edges ----------
const byId = new Map(items.map((i) => [i.id, i]));
const edges = [];
const curated = JSON.parse(readFileSync(src("edges-n5.json"), "utf8")).edges;
let dropped = 0;
for (const [from, rel, to, note] of curated) {
  if (!byId.has(from)) { dropped++; continue; }
  if (!byId.has(to)) {
    // endpoint outside N5 (e.g. 体): keep as a note on the node
    edges.push({ from, rel, to: null, to_text: to.replace(/^[jkv]\.(h\.|k\.)?/, ""), note });
    continue;
  }
  edges.push({ from, rel, to, note });
}
// vocab → kanji it uses
const kanjiSet = new Set(kanjiItems.map((k) => k.jp));
for (const v of vocabItems)
  for (const ch of new Set(v.jp)) if (kanjiSet.has(ch)) edges.push({ from: v.id, rel: "uses", to: `j.${ch}`, note: "" });
// ---------- families: concept groups for extension teaching (三 → 一〜十, docs/07) ----------
const famSrc = JSON.parse(readFileSync(src("families-n5.json"), "utf8")).families;
const unresolved = [];
const families = famSrc.map((f) => {
  const members = [];
  for (const m of f.members) {
    const [jp, kind] = m.split(":");
    let ids = [];
    if (kind !== "v" && [...jp].length === 1 && kanjiSet.has(jp)) ids = [`j.${jp}`];
    if (!ids.length) ids = vocabItems.filter((v) => v.jp === jp).map((v) => v.id);
    if (!ids.length) ids = vocabItems.filter((v) => v.reading === jp).map((v) => v.id);
    if (!ids.length) unresolved.push(`${f.id}:${m}`);
    for (const id of ids) if (!members.includes(id)) members.push(id);
  }
  return { id: f.id, title: f.title, note: f.note, members };
});
if (unresolved.length) console.log(`families: unresolved ${unresolved.join(", ")}`);
// unit chain
for (let i = 1; i < units.length; i++) edges.push({ from: units[i - 1].id, rel: "prereq", to: units[i].id, note: "" });

// ---------- L1 blueprint ----------
const blueprint = JSON.parse(readFileSync(src("blueprint-n5.json"), "utf8"));

mkdirSync(new URL("../content/n5/", import.meta.url), { recursive: true });
writeFileSync(
  new URL("../content/n5/curriculum.json", import.meta.url),
  JSON.stringify({ version: 3, units, items, edges, families, blueprint }),
);
console.log(
  `units=${units.length} kana=${kanaItems.length} kanji=${kanjiItems.length} vocab=${vocabItems.length} grammar=${grammarItems.length} edges=${edges.length} (dropped ${dropped})`,
);
