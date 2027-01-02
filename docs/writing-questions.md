# Writing good questions

Survey Showdown is played by a family on a TV, with Arabic subtitles, by
everyone from ten-year-olds to grandparents. A question earns its place only
if it passes **all** of these checks.

## The checklist

1. **Everyday and universal.** Something anyone, in any country, lives with:
   home, food, school, phones, travel, animals, sport, family life. Nothing
   that needs American (or any single country's) culture: no Thanksgiving,
   baseball, prom, trick-or-treating, school grades like "sophomore".
   Outside the *Islam* topic, not religion-themed, nor "Arab-stereotyped"; the region appears only
   as a light sprinkle in the small *Home & Heritage* topic.
2. **Answerable in five seconds.** A cousin can blurt out three answers
   straight away. No trivia, no niche brands, no "name a 1980s band".
   Ask yourself: *"Are my cousins really going to know that?"*
3. **An obvious top answer.** Answer #1 is what most people would say first
   (18 points or more, usually 25–45). The list holds the things people would
   actually shout, not clever ones.
4. **Believable numbers.** 5–8 answers, points falling steadily with no ties,
   adding up to 85–100 (the rest is "other answers").
5. **Short.** Question at most 72 characters (aim for under 60); answers at
   most 24 characters so they stay big on the board. "A / B" means either
   wording counts.
6. **Fair.** No answer repeats a key word of the question. Nothing silly,
   nothing gross, nothing that embarrasses anyone at the table.
7. **Works in Arabic.** No rhymes, letters or puns that only work in English.
   Every question has an Arabic subtitle and every answer an Arabic
   translation.
8. **Not a repeat.** If a new question would bring up the same answers as an
   existing one, drop it, or give both the same overlap group `g` so they
   never appear in the same game.

## The Islam topic

These have one more rule: **nothing goes in without a source.** Every answer needs a
Qur'an verse, a hadith from Sahih al-Bukhari or Sahih Muslim, or one graded sahih or
hasan. Leave out weak narrations and anything scholars differ on.

Add the reference and a few words of the source text for each answer to
`tools/islamic-sources.json`, then run `node tools/verify-islamic.js --doc`. It looks
every answer up in the real text and rewrites [islamic-sources.md](islamic-sources.md).
Also read the passage yourself: a matching word alone isn't proof. Don't rank things that
shouldn't be ranked or buzzed (for example, the Names of Allah).

## Adding questions

Write a batch file (see the comment at the top of `tools/add-questions.js`),
then:

```
node tools/add-questions.js path/to/batch.js        # check only
node tools/add-questions.js path/to/batch.js --write
node tools/validate-questions.js
node tools/review-questions.js
```

The tool refuses to write a batch with a missing Arabic translation, a
repeated id or question, or broken points, and puts each question at the end
of its topic in `app/js/questions.js`, its Arabic subtitle in
`questions-ar.js` and any new answer translations in `answers-ar.js`.
