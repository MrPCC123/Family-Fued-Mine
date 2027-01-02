// Checks the Islam topic against its sources: every answer in tools/islamic-sources.json names a
// Qur'an verse or an authentic hadith, and this script downloads that text and makes sure it really says so.
//
//   node tools/verify-islamic.js            check everything (needs internet; texts are cached in the temp folder)
//   node tools/verify-islamic.js --doc      also rewrite docs/islamic-sources.md
//
// Reference forms:  q:5:6 Qur'an · s:112 surah name · b: Sahih al-Bukhari · m: Sahih Muslim
//                   t: Jami' at-Tirmidhi · d: Sunan Abi Dawud · n: Sunan an-Nasa'i · iqa: islamqa.info answer
// Hadith outside Bukhari and Muslim must be graded sahih or hasan by al-Albani in the downloaded edition.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
const CACHE = path.join(os.tmpdir(), 'ss-islamic-sources');
fs.mkdirSync(CACHE, { recursive: true });
const BOOKS = { b: ['bukhari', 'Sahih al-Bukhari'], m: ['muslim', 'Sahih Muslim'], t: ['tirmidhi', "Jami' at-Tirmidhi"], d: ['abudawud', 'Sunan Abi Dawud'], n: ['nasai', "Sunan an-Nasa'i"] };
const memo = {};
function get(name, url) {
  const f = path.join(CACHE, name);
  if (!fs.existsSync(f) || !fs.statSync(f).size) {
    execFileSync('curl', ['-sSfL', '-m', '120', '-o', f + '.part', url], { stdio: ['ignore', 'ignore', 'inherit'] });
    fs.renameSync(f + '.part', f);
  }
  return fs.readFileSync(f, 'utf8');
}
const json = (name, url) => (memo[name] = memo[name] || JSON.parse(get(name, url)));

/** The text behind a reference, with its label, link and (for the sunan books) al-Albani's grading. */
function source(ref) {
  const [k, x, y] = ref.split(':');
  if (k === 'q') {
    const s = json('quran.json', 'https://api.alquran.cloud/v1/quran/en.sahih').data.surahs[x - 1];
    return { text: s.ayahs[y - 1].text, label: `Qur'an ${x}:${y}`, url: `https://quran.com/${x}/${y}` };
  }
  if (k === 's') {
    const c = json('chapters.json', 'https://api.quran.com/api/v4/chapters').chapters[x - 1];
    return { text: c.name_simple + ' ' + c.name_complex + ' ' + c.translated_name.name, label: `Surah ${x}`, url: `https://quran.com/${x}` };
  }
  if (k === 'iqa') {
    const html = get('iqa-' + x + '.html', 'https://islamqa.info/en/answers/' + x);
    return { text: html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' '), label: `IslamQA ${x}`, url: `https://islamqa.info/en/answers/${x}` };
  }
  const [file, name] = BOOKS[k];
  const list = json(file + '.json', `https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions/eng-${file}.json`).hadiths;
  // Muslim is numbered by the standard (Abdul-Baqi) numbers, where 8.01, 8.02 … are versions of hadith 8
  const hits = list.filter(h => (k === 'm' ? Math.floor(h.arabicnumber) === Number(x) : h.hadithnumber === Number(x)));
  const grade = k === 'b' || k === 'm' ? 'Sahih' : (((hits[0] || {}).grades || []).find(g => /Albani/.test(g.name)) || {}).grade || 'none';
  return { text: hits.map(h => h.text).join(' '), label: `${name} ${x}`, url: `https://sunnah.com/${file}:${x}`, grade };
}

const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'app', 'js', 'questions.js'), 'utf8'), ctx);
const questions = ctx.window.SS_QUESTIONS.main.filter(q => q.cat === 'islam');
const SRC = JSON.parse(fs.readFileSync(process.env.SS_ISLAM_SRC || path.join(__dirname, 'islamic-sources.json'), 'utf8'));
const list = process.env.SS_ISLAM_SRC ? Object.keys(SRC).map(id => ({ id, q: id, a: Object.keys(SRC[id]).map(t => [t]) })) : questions;
const bad = [], doc = [];
let n = 0;
list.forEach(q => {
  const src = SRC[q.id];
  if (!src) { bad.push(`${q.id}: no sources`); return; }
  doc.push(`\n**${q.q}**\n`);
  q.a.forEach(([t]) => {
    n++;
    if (!src[t]) { bad.push(`${q.id}: "${t}" has no source`); return; }
    const [ref, says] = src[t];
    let s;
    try { s = source(ref); } catch (e) { bad.push(`${q.id}: "${t}" ${ref} could not be read (${e.message.split('\n')[0]})`); return; }
    if (!new RegExp(says, 'is').test(s.text)) bad.push(`${q.id}: "${t}" not found in ${s.label} (/${says}/): ${s.text.slice(0, 400)}`);
    if (s.grade && !/^(sahih|hasan)/i.test(s.grade)) bad.push(`${q.id}: "${t}" ${s.label} is graded "${s.grade}"`);
    doc.push(`- ${t}: [${s.label}](${s.url})` + (s.grade && !/^[bm]:/.test(ref) ? ` (${s.grade})` : ''));
  });
});
Object.keys(SRC).forEach(id => { if (!list.some(q => q.id === id)) bad.push(`${id}: sources for a question that isn't in the game`); });
console.log(`${list.length} Islamic questions, ${n} answers checked against their sources`);
if (bad.length) { console.log(`\n${bad.length} PROBLEM(S):\n  ` + bad.join('\n  ')); process.exit(1); }
console.log('Every answer is backed by its source ✓');
if (process.argv.includes('--doc')) {
  fs.writeFileSync(path.join(ROOT, 'docs', 'islamic-sources.md'), `# Sources for the Islam questions

Every answer on the board comes from the Qur'an or an authentic hadith. Most hadith are from
Sahih al-Bukhari and Sahih Muslim; the few from other collections are graded sahih or hasan by
al-Albani (the grade is shown). ${SRC && Object.values(SRC).some(o => Object.values(o).some(r => /^iqa/.test(r[0]))) ? 'A few points of practice cite a scholar\'s answer on islamqa.info, which quotes its evidence.' : ''}

**The points are a game estimate of which answer people would say first. They say nothing about
what matters more in Islam.** A list on the board is not always complete either: if someone gives a
correct answer that isn't there, tell them so kindly.

This page is written by \`node tools/verify-islamic.js --doc\`, which also checks every line.
` + doc.join('\n') + '\n');
  console.log('Wrote docs/islamic-sources.md');
}
