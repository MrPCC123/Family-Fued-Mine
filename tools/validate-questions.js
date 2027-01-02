// Validates app/js/questions.js — run: node tools/validate-questions.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const file = path.join(__dirname, '..', 'app', 'js', 'questions.js');
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox, { filename: file });
const arFile = path.join(__dirname, '..', 'app', 'js', 'questions-ar.js');
vm.runInNewContext(fs.readFileSync(arFile, 'utf8'), sandbox, { filename: arFile });
const ansArFile = path.join(__dirname, '..', 'app', 'js', 'answers-ar.js');
vm.runInNewContext(fs.readFileSync(ansArFile, 'utf8'), sandbox, { filename: ansArFile });
const bank = sandbox.window.SS_QUESTIONS;
const AR = sandbox.window.SS_QUESTIONS_AR || {};
const ANS_AR = sandbox.window.SS_ANSWERS_AR || {};
const ansAr = sandbox.window.SSAnswerAr;

const CATS = ['world', 'food', 'home', 'kids', 'modern', 'travel', 'nature', 'fun', 'islam', 'arab'];
const errors = [], warnings = [];
const ids = new Set();
const qTexts = new Map();

function check(q, kind) {
  const where = `${kind}:${q.id}`;
  if (!q.id || typeof q.id !== 'string') errors.push(`${where} missing id`);
  if (ids.has(q.id)) errors.push(`${where} duplicate id`);
  ids.add(q.id);
  if (kind === 'main' && !CATS.includes(q.cat)) errors.push(`${where} bad category "${q.cat}"`);
  if (!q.q || q.q.length < 8) errors.push(`${where} question text missing`);
  if (/\?\s*$/.test(q.q)) warnings.push(`${where} question ends with "?" (style: no question mark)`);
  if (q.q.length > 72) warnings.push(`${where} long question (${q.q.length} chars)`);
  const norm = q.q.toLowerCase().replace(/[^a-z ]/g, '');
  if (qTexts.has(norm)) errors.push(`${where} same question text as ${qTexts.get(norm)}`);
  qTexts.set(norm, where);
  const a = q.a;
  if (!Array.isArray(a)) { errors.push(`${where} answers missing`); return; }
  const min = kind === 'main' ? 4 : 4, max = 8;
  if (a.length < min || a.length > max) errors.push(`${where} has ${a.length} answers (want ${min}-${max})`);
  let sum = 0, prev = Infinity;
  const seen = new Set();
  a.forEach(([text, pts], i) => {
    if (typeof text !== 'string' || !text.trim()) errors.push(`${where} answer ${i + 1} empty`);
    if (!Number.isInteger(pts) || pts < 1) errors.push(`${where} answer "${text}" bad points ${pts}`);
    if (pts > prev) errors.push(`${where} answers not sorted: "${text}" (${pts}) after ${prev}`);
    if (pts === prev) warnings.push(`${where} tie at ${pts} points ("${text}")`);
    prev = pts;
    sum += pts;
    const key = text.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (seen.has(key)) errors.push(`${where} duplicate answer "${text}"`);
    seen.add(key);
    if (text.length > 30) warnings.push(`${where} long answer "${text}" (${text.length} chars)`);
  });
  if (sum > 100) errors.push(`${where} points add up to ${sum} (> 100)`);
  if (sum < 80) warnings.push(`${where} points only add up to ${sum}`);
  if (a[0] && a[0][1] < 18) warnings.push(`${where} top answer only ${a[0][1]} points`);
}

bank.main.forEach(q => check(q, 'main'));
bank.lightning.forEach(q => check(q, 'lightning'));
const allIds = new Set(bank.main.concat(bank.lightning).map(q => q.id));
bank.main.concat(bank.lightning).forEach(q => { if (!q.qa) warnings.push(`${q.id} has no Arabic subtitle`); });
Object.keys(AR).forEach(id => { if (!allIds.has(id)) errors.push(`Arabic subtitle for unknown id "${id}"`); });
// answer translations: every answer that contains letters should have an Arabic subtitle
let ansTotal = 0, ansCovered = 0;
const usedTexts = new Set();
bank.main.concat(bank.lightning).forEach(q => q.a.forEach(([t]) => {
  usedTexts.add(t);
  if (!/[a-z]/i.test(t)) return;             // plain numbers need no translation
  ansTotal++;
  if (ansAr(t, q.id)) ansCovered++; else warnings.push(`${q.id}: answer "${t}" has no Arabic translation`);
}));
const unusedAr = Object.keys(ANS_AR).filter(t => !usedTexts.has(t));
if (unusedAr.length) warnings.push(`${unusedAr.length} Arabic answer translation(s) no longer used: ` + unusedAr.slice(0, 8).map(t => `"${t}"`).join(', '));

const byCat = {};
bank.main.forEach(q => { byCat[q.cat] = (byCat[q.cat] || 0) + 1; });
const sizes = {};
bank.main.forEach(q => { sizes[q.a.length] = (sizes[q.a.length] || 0) + 1; });

console.log(`Questions: ${bank.main.length} main, ${bank.lightning.length} lightning`);
console.log('By topic: ' + Object.entries(byCat).map(([k, v]) => `${k} ${v}`).join(' · '));
console.log('Answers per question: ' + Object.entries(sizes).map(([k, v]) => `${k}→${v}`).join(' · '));
console.log(`Arabic answer subtitles: ${ansCovered}/${ansTotal} answers`);
if (warnings.length) console.log(`\n${warnings.length} warning(s):\n  ` + warnings.join('\n  '));
if (errors.length) { console.log(`\n${errors.length} ERROR(S):\n  ` + errors.join('\n  ')); process.exit(1); }
console.log('\nAll questions valid ✓');
