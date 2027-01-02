// Adds batches of new questions to the bank: questions.js, questions-ar.js and answers-ar.js.
//
//   node tools/add-questions.js batch.js [more.js …]           check only (nothing is written)
//   node tools/add-questions.js batch.js [more.js …] --write   check, then write the three files
//
// A batch file is a CommonJS module:
//   module.exports = {
//     cat: 'food',                      // topic for every question below (or give each question a cat)
//     questions: [
//       { id: 'f-picnic', g: 'park', q: 'Name a food people take on a picnic', qa: 'اذكر …',
//         a: [['Sandwiches', 34, 'سندويشات'], ['Fruit', 20], …] },
//     ],
//     regroup: { 'w-picnic': 'park' },  // optional: put existing questions into an overlap group
//   };
// An answer is [English, points, Arabic?, perQuestion?]. The Arabic may be left out when the English
// text already has a translation in answers-ar.js. Pass `true` as the 4th item to add a per-question
// override instead (for words whose meaning depends on the question, e.g. "Orange" colour vs. fruit).
// Tied points are separated automatically (the later answer loses a point).
// What makes a good question: docs/writing-questions.md.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const FILES = {
  q: path.join(ROOT, 'app', 'js', 'questions.js'),
  qa: path.join(ROOT, 'app', 'js', 'questions-ar.js'),
  ans: path.join(ROOT, 'app', 'js', 'answers-ar.js'),
};
const CATS = ['world', 'food', 'home', 'kids', 'modern', 'travel', 'nature', 'fun', 'islam', 'arab'];
const PREFIX = { world: 'w', food: 'f', home: 'h', kids: 'k', modern: 'm', travel: 't', nature: 'n', fun: 's', islam: 'i', arab: 'ar' };
const MAX_Q = 72, MAX_A = 30, SOFT_A = 24;

const args = process.argv.slice(2);
const WRITE = args.includes('--write');
const batchFiles = args.filter(a => !a.startsWith('--'));
if (!batchFiles.length) {
  console.log('Usage: node tools/add-questions.js batch.js [more.js …] [--write]');
  process.exit(2);
}

// ---------- the bank as it is now
const raw = {};
let EOL = '\n';
for (const k of Object.keys(FILES)) {
  const text = fs.readFileSync(FILES[k], 'utf8');
  if (text.includes('\r\n')) EOL = '\r\n';
  raw[k] = text.replace(/\r\n/g, '\n');
}
const ctx = { window: {} };
vm.runInNewContext(raw.q, ctx, { filename: FILES.q });
vm.runInNewContext(raw.qa, ctx, { filename: FILES.qa });
vm.runInNewContext(raw.ans, ctx, { filename: FILES.ans });
const bank = ctx.window.SS_QUESTIONS;
const BY_TEXT = Object.assign({}, ctx.window.SS_ANSWERS_AR);
const byQBlock = raw.ans.match(/ {2}const BY_Q = (\{[\s\S]*?\n {2}\});/);
if (!byQBlock) { console.log('Could not find BY_Q in answers-ar.js'); process.exit(1); }
const BY_Q = JSON.parse(byQBlock[1]);
const all = bank.main.concat(bank.lightning);

// ---------- checks
const errors = [], warnings = [], notes = [];
const normText = s => s.toLowerCase().replace(/[^a-z ]/g, '');
const normAns = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const ids = new Set(all.map(q => q.id));
const texts = new Map(all.map(q => [normText(q.q), q.id]));
const groupOf = new Map(bank.main.map(q => [q.id, q.g || '']));
const knownGroups = new Set(bank.main.map(q => q.g).filter(Boolean));
const newAr = {};       // English answer → Arabic, for answers-ar.js BY_TEXT
const newOverrides = {}; // "id|English" → Arabic, for BY_Q
const fresh = [];
const regroup = {};

batchFiles.forEach(file => {
  const mod = require(path.resolve(file));
  const batch = Array.isArray(mod) ? { questions: mod } : mod;
  (batch.questions || []).forEach((q, i) => addQuestion(q, batch.cat, `${path.basename(file)} #${i + 1}`));
  Object.entries(batch.regroup || {}).forEach(([id, g]) => { regroup[id] = g; });
});

function addQuestion(src, batchCat, label) {
  const id = String(src.id || '');
  const where = id || label;
  const cat = src.cat || batchCat;
  const q = { id, g: src.g || '', cat, q: String(src.q || '').trim(), qa: String(src.qa || '').trim(), a: [] };

  if (!/^[a-z]+(-[a-z0-9]+)+$/.test(id)) errors.push(`${where}: bad id "${id}"`);
  if (ids.has(id)) errors.push(`${where}: id already used`);
  ids.add(id);
  if (!CATS.includes(cat)) errors.push(`${where}: unknown topic "${cat}"`);
  else if (!id.startsWith(PREFIX[cat] + '-')) warnings.push(`${where}: id doesn't start with "${PREFIX[cat]}-" like the rest of ${cat}`);
  if (q.g && !/^[a-z0-9-]+$/.test(q.g)) errors.push(`${where}: bad group "${q.g}"`);
  if (q.g && !knownGroups.has(q.g) && !fresh.some(f => f.g === q.g)) notes.push(`${where}: new group "${q.g}"`);

  if (q.q.length < 8) errors.push(`${where}: question text missing`);
  if (q.q.length > MAX_Q) errors.push(`${where}: question is ${q.q.length} chars (max ${MAX_Q})`);
  if (/\?\s*$/.test(q.q)) errors.push(`${where}: no question mark at the end, please`);
  if (q.q && !/^[A-Z"]/.test(q.q)) warnings.push(`${where}: question should start with a capital letter`);
  const nt = normText(q.q);
  if (texts.has(nt)) errors.push(`${where}: same question as ${texts.get(nt)}`);
  texts.set(nt, id);
  if (!/[؀-ۿ]/.test(q.qa)) errors.push(`${where}: Arabic question (qa) missing`);

  const answers = Array.isArray(src.a) ? src.a : [];
  if (answers.length < 4 || answers.length > 8) errors.push(`${where}: has ${answers.length} answers (want 5-8)`);
  else if (answers.length < 5) warnings.push(`${where}: only ${answers.length} answers (aim for 5-8)`);
  const seen = new Set();
  answers.forEach((ans, i) => {
    const [text, pts, ar, perQuestion] = ans;
    const t = String(text || '').trim();
    if (!t) { errors.push(`${where}: answer ${i + 1} is empty`); return; }
    if (t.length > MAX_A) errors.push(`${where}: answer "${t}" is ${t.length} chars (max ${MAX_A})`);
    else if (t.length > SOFT_A) warnings.push(`${where}: long answer "${t}" (${t.length} chars)`);
    if (!Number.isInteger(pts) || pts < 1) errors.push(`${where}: answer "${t}" has bad points ${pts}`);
    const key = normAns(t);
    if (seen.has(key)) errors.push(`${where}: answer "${t}" twice`);
    seen.add(key);
    q.a.push([t, pts]);
    if (!/[a-z]/i.test(t)) return; // plain numbers need no translation
    const given = ar ? String(ar).trim() : '';
    if (perQuestion === true) {
      if (!given) errors.push(`${where}: answer "${t}" is marked per-question but has no Arabic`);
      else newOverrides[`${id}|${t}`] = given;
      return;
    }
    const have = BY_TEXT[t] || newAr[t];
    if (have) {
      if (given && given !== have) notes.push(`${where}: "${t}" keeps the Arabic "${have}" (batch says "${given}")`);
    } else if (given) newAr[t] = given;
    else errors.push(`${where}: answer "${t}" needs an Arabic translation`);
  });

  // points: falling, no ties (a tie loses a point), sensible total
  const orig = q.a.map(x => x[1]);
  for (let i = 1; i < q.a.length; i++) {
    if (orig[i] > orig[i - 1]) { errors.push(`${where}: "${q.a[i][0]}" (${orig[i]}) is higher than the answer above it`); continue; }
    if (q.a[i][1] >= q.a[i - 1][1]) {
      const was = q.a[i][1];
      q.a[i][1] = q.a[i - 1][1] - 1;
      notes.push(`${where}: "${q.a[i][0]}" ${was} → ${q.a[i][1]} (was tied)`);
      if (q.a[i][1] < 1) errors.push(`${where}: no room to untie "${q.a[i][0]}"`);
    }
  }
  const sum = q.a.reduce((s, x) => s + (x[1] || 0), 0);
  if (sum > 100) errors.push(`${where}: points add up to ${sum} (max 100)`);
  else if (sum < 80) errors.push(`${where}: points only add up to ${sum} (min 80)`);
  else if (sum < 85) warnings.push(`${where}: points only add up to ${sum} (aim for 85-100)`);
  if (q.a[0] && q.a[0][1] < 18) errors.push(`${where}: top answer only ${q.a[0][1]} points (min 18)`);
  fresh.push(q);
}

Object.entries(regroup).forEach(([id, g]) => {
  if (!groupOf.has(id)) errors.push(`regroup: unknown main question "${id}"`);
  else if (!/^[a-z0-9-]+$/.test(g)) errors.push(`regroup: bad group "${g}" for ${id}`);
  else groupOf.set(id, g);
});

// look-alikes (same rule as tools/review-questions.js: two or more shared words, or shared answers) and answers that give themselves away
const STOP = new Set('name a an the something you your youd people that thats with for of in on at to do does would find kids some most when before after get gets their they them its is are be by from into or and who what which about can'.split(' '));
const words = s => new Set(s.toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w)));
const common = (a, b) => { let n = 0; a.forEach(w => { if (b.has(w)) n++; }); return n; };
const pool = bank.main.map(q => ({ id: q.id, g: groupOf.get(q.id), q: q.q, a: q.a }));
fresh.forEach(f => {
  const fw = words(f.q);
  const fa = new Set(f.a.map(x => x[0].toLowerCase()));
  pool.forEach(o => {
    if (f.g && f.g === o.g) return;
    const ow = words(o.q), n = common(fw, ow), s = n / (fw.size + ow.size - n || 1);
    const shared = o.a.filter(x => fa.has(x[0].toLowerCase())).length;
    if ((s >= 0.67 && n >= 2) || (s >= 0.4 && n >= 2 && shared >= 2) || (s >= 0.3 && shared >= 3) || shared >= 4) {
      warnings.push(`${f.id}: looks like ${o.id} "${o.q}" (similarity ${s.toFixed(2)}, ${shared} shared answers) — drop it or share a group`);
    }
  });
  f.a.forEach(([t]) => words(t).forEach(w => { if (w.length > 3 && fw.has(w)) warnings.push(`${f.id}: answer "${t}" repeats "${w}" from the question`); }));
  pool.push({ id: f.id, g: f.g, q: f.q, a: f.a });
});

// ---------- report
const byCat = {};
fresh.forEach(q => { byCat[q.cat] = (byCat[q.cat] || 0) + 1; });
console.log(`${fresh.length} new question(s)` + (fresh.length ? ': ' + Object.entries(byCat).map(([c, n]) => `${c} +${n}`).join(' · ') : ''));
console.log(`${Object.keys(newAr).length} new answer translation(s), ${Object.keys(newOverrides).length} per-question override(s), ${Object.keys(regroup).length} regroup(s)`);
console.log(`Main questions after this: ${bank.main.length + fresh.length}`);
if (notes.length) console.log(`\n${notes.length} note(s):\n  ` + notes.join('\n  '));
if (warnings.length) console.log(`\n${warnings.length} warning(s):\n  ` + warnings.join('\n  '));
if (errors.length) {
  console.log(`\n${errors.length} ERROR(S) — nothing written:\n  ` + errors.join('\n  '));
  process.exit(1);
}
if (!WRITE) { console.log('\nLooks good. Run again with --write to add them.'); process.exit(0); }

// ---------- write
const jsStr = s => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
const qLine = q => `    { id: ${jsStr(q.id)}, ${q.g ? `g: ${jsStr(q.g)}, ` : ''}cat: ${jsStr(q.cat)}, q: ${jsStr(q.q)}, a: [${q.a.map(([t, p]) => `[${jsStr(t)}, ${p}]`).join(', ')}] },`;

// questions.js — each new question goes to the end of its topic
let qLines = raw.q.split('\n');
const lineOfId = id => qLines.findIndex(l => l.startsWith(`    { id: ${jsStr(id)}, `));
const drift = bank.main.filter(q => qLines[lineOfId(q.id)] !== qLine(q)).length;
if (drift) notes.push(`${drift} existing line(s) in questions.js are formatted differently from this tool (fine, just noting)`);
Object.entries(regroup).forEach(([id, g]) => {
  const i = lineOfId(id);
  if (/^ {4}\{ id: '[^']+', g: '[^']*', /.test(qLines[i])) qLines[i] = qLines[i].replace(/^( {4}\{ id: '[^']+', )g: '[^']*', /, `$1g: ${jsStr(g)}, `);
  else qLines[i] = qLines[i].replace(/^( {4}\{ id: '[^']+', )/, `$1g: ${jsStr(g)}, `);
});
CATS.forEach(cat => {
  const add = fresh.filter(q => q.cat === cat);
  if (!add.length) return;
  const re = new RegExp(`^ {4}\\{ id: '(?:[^'\\\\]|\\\\.)+', (?:g: '[^']*', )?cat: '${cat}', `);
  let last = -1;
  qLines.forEach((l, i) => { if (re.test(l)) last = i; });
  if (last < 0) last = qLines.findIndex(l => l.includes(`SECTION ${cat}`)); // a new topic: its heading
  if (last < 0) { console.log(`No ${cat} questions to put the new ones after`); process.exit(1); }
  qLines.splice(last + 1, 0, ...add.map(qLine));
});
const d = new Date();
const today = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
let qOut = qLines.join('\n').replace(/version: '\d{4}\.\d{2}\.\d{2}'/, `version: '${today}'`);

// questions-ar.js — each new subtitle goes after the last subtitle of its topic
const catOf = new Map(bank.main.map(q => [q.id, q.cat]));
const arLines = raw.qa.split('\n');
CATS.forEach(cat => {
  const add = fresh.filter(q => q.cat === cat);
  if (!add.length) return;
  let last = -1;
  arLines.forEach((l, i) => { const m = l.match(/^ {4}'([^']+)':/); if (m && catOf.get(m[1]) === cat) last = i; });
  if (last < 0) last = arLines.findIndex(l => l.includes(`SECTION ${cat}`));
  if (last < 0) { console.log(`No ${cat} subtitles to put the new ones after`); process.exit(1); }
  if (!/[,/]$/.test(arLines[last].trimEnd())) arLines[last] = arLines[last].trimEnd() + ',';
  arLines.splice(last + 1, 0, ...add.map(q => `    ${jsStr(q.id)}: ${jsStr(q.qa)},`));
  add.forEach(q => catOf.set(q.id, cat));
});
const arOut = arLines.join('\n');

// answers-ar.js — BY_TEXT stays sorted; BY_Q keeps its order with new overrides at the end
const mergedText = Object.assign({}, BY_TEXT, newAr);
const textBody = Object.keys(mergedText).sort().map(k => `    ${JSON.stringify(k)}: ${JSON.stringify(mergedText[k])}`).join(',\n');
const mergedQ = Object.assign({}, BY_Q, newOverrides);
const qBody = Object.keys(mergedQ).map(k => `    ${JSON.stringify(k)}: ${JSON.stringify(mergedQ[k])}`).join(',\n');
const ansOut = raw.ans
  .replace(/( {2}const BY_TEXT = \{\n)[\s\S]*?(\n {2}\};)/, (m, a, b) => a + textBody + b)
  .replace(/( {2}const BY_Q = \{\n)[\s\S]*?(\n {2}\};)/, (m, a, b) => a + qBody + b);

const save = (file, text) => fs.writeFileSync(file, EOL === '\n' ? text : text.replace(/\n/g, EOL), 'utf8');
save(FILES.q, qOut);
save(FILES.qa, arOut);
save(FILES.ans, ansOut);
console.log(`\nWritten. questions.js version ${today}.`);
if (notes.length && drift) console.log(notes[notes.length - 1]);

const v = spawnSync(process.execPath, [path.join(__dirname, 'validate-questions.js')], { encoding: 'utf8' });
console.log('\n' + v.stdout.trim());
process.exit(v.status || 0);
