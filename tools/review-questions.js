// Content review helper (not a pass/fail test): flags likely problems for a human to look at.
//  • near-duplicate questions (two or more shared key words, or several shared answers) not in the same overlap group
//  • answers that repeat a key word of the question (gives the answer away)
//  • long answers that may shrink a lot on the board
// Run: node tools/review-questions.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'questions.js'), 'utf8'), ctx);
const bank = ctx.window.SS_QUESTIONS;

const STOP = new Set('name a an the something you your youd people that thats with for of in on at to do does would find kids some most when before after get gets their they them its is are be by from into or and who what which about can'.split(' '));
const words = q => new Set(q.toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w)));
const common = (a, b) => { let i = 0; a.forEach(w => { if (b.has(w)) i++; }); return i; };

function review(list, label) {
  console.log(`\n== ${label} (${list.length}) ==`);
  const W = list.map(q => words(q.q));
  const sims = [];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    if (list[i].g && list[i].g === list[j].g) continue;
    const n = common(W[i], W[j]), s = n / (W[i].size + W[j].size - n || 1);
    // shared answers make overlap more noticeable
    const ai = new Set(list[i].a.map(a => a[0].toLowerCase()));
    const shared = list[j].a.filter(a => ai.has(a[0].toLowerCase())).length;
    if ((s >= 0.67 && n >= 2) || (s >= 0.4 && n >= 2 && shared >= 2) || (s >= 0.3 && shared >= 3) || shared >= 4) sims.push([s, shared, list[i], list[j]]);
  }
  sims.sort((x, y) => y[0] - x[0]);
  console.log('Similar questions not grouped:', sims.length);
  sims.slice(0, 40).forEach(([s, sh, a, b]) => console.log(`  ${s.toFixed(2)} shared:${sh}  ${a.id} "${a.q}"  <>  ${b.id} "${b.q}"`));
  const giveaways = [];
  list.forEach(q => {
    const qw = words(q.q);
    q.a.forEach(([t]) => { const aw = words(t); aw.forEach(w => { if (qw.has(w) && w.length > 3) giveaways.push(`${q.id}: "${t}" repeats "${w}"`); }); });
  });
  console.log('Answers repeating a question word:', giveaways.length);
  giveaways.slice(0, 40).forEach(g => console.log('  ' + g));
  const long = [];
  list.forEach(q => q.a.forEach(([t]) => { if (t.length > 24) long.push(`${q.id}: "${t}" (${t.length})`); }));
  console.log('Long answers (>24 chars):', long.length);
  long.forEach(l => console.log('  ' + l));
}
review(bank.main, 'MAIN');
review(bank.lightning, 'LIGHTNING');
