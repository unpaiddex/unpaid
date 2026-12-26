# Contributing

Thanks for looking. Small and clear beats big and clever.

1. For anything bigger than a small fix, open an issue first, so nobody works for nothing.
2. `npm ci`, change it, `npm test`, `npm run format`.
3. In the pull request, say what was wrong and how you know it is right now. A test says it best.

## House rules

- **Numbers come from the chain.** No other screener's API. Unknown is `null` in the API and a dash on the page, never 0 and never a guess.
- **Text from strangers is dangerous.** Coin names, links and pictures only go into a page as plain text or after `server/info/text.mjs` and `server/engine/meta.mjs` looked at them.
- **Paid is marked as paid** and never changes a ranking.
- **No word that suggests a coin is good**: not "safe", not "verified", not "trusted".
- **No framework, no build step.** Think twice before adding a package.
- Everything has a limit: memory, disk, questions per visitor. The live site runs on one small server.
- Comments are short and say why, not what.
