# Working on Survey Showdown

## Always keep the web link up to date

The owner has asked for this as a standing rule: **every finished change to the game goes
live without being asked.** After any change inside `app/`:

1. Run the tests (`cd tools && npm install && npm test`). Don't publish if something fails.
2. Make sure your copy includes everything that is already live, so publishing never takes the
   game back to an older version. Compare `app/js/questions.js` and `CHANGELOG.md` with the
   `gh-pages` branch and the other branches if unsure.
3. Commit, push and merge into `main`, then `node tools/publish.js "what changed"`. The owner isn't
   a programmer and has left Git decisions to you (2 January 2027): `main` should always hold the
   newest finished version. Don't ask them about branches or merging.
4. Wait until the new files are served, then run
   `SS_URL=https://mrpcc123.github.io/Family-Fued-Mine/ node tools/test-online.js`.
5. Tell the owner it is live, in a sentence. If publishing is blocked, say so plainly.

`gh-pages` holds only the website. Never push the project itself there.

## Also

- This repository is public: no personal details in files or commit messages.
- New questions: follow `docs/writing-questions.md`. Islam questions need a checked source.
