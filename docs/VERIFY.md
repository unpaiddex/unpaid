# Check us yourself

You don't have to believe anything we say. Here is how to check it, and where checking ends.

Get a copy first. You need [Node.js](https://nodejs.org) 22.13 or newer:

```sh
git clone https://github.com/unpaiddex/unpaid.git
cd unpaid
npm ci
```

## 1. Is the website made of this code?

```sh
npm run verify:site
```

Downloads every page, script, style, font and picture from unpaiddex.fun and compares it byte by byte with the files in `site/`. The script is short, [read it](../tools/verify-site.mjs) before you trust it. The site can be one update ahead of this repository for a moment; then the script names the files that are different.

## 2. Are the numbers right?

**On the other chains** we can ask the launchpad's own contracts what is true:

```sh
node tools/chains-test.mjs live https://unpaiddex.fun
```

**On Solana**, compare with two public sources that have nothing to do with us:

```sh
node tools/compare.mjs https://unpaiddex.fun
```

**Or count them yourself.** Run your own copy with `npm start`. It reads the chains directly and never talks to our server. Put both next to each other.

Small differences are normal. A busy coin moves several percent within seconds, and we only count the markets listed in [NUMBERS.md](NUMBERS.md).

## 3. What did the dev do?

```sh
npm run verify:dev
```

Goes through every transaction of the dev wallet with $unpaid, on Solana, and adds up what was bought, burned and locked, and what went anywhere else. It also says when the locks open and whether any of them could be cancelled or moved. It takes a minute or two. `node tools/verify-dev.mjs --list` prints every single burn and lock with its transaction, so you can open each one in an explorer.

- Coin: `JBfA7XS64uQ2dxY2MqMCCFSgsyoAnwBtPkFnSZ8Bpump`
- Dev wallet: `2YssyotmVoXAKtf5EvirUBnUZz1h3QeMEoH3Pb7TbGB1`

It only knows this one wallet. It cannot know about wallets nobody told it about.

## 4. Is a trade really the trade I asked for?

When you buy or sell, our server builds the transaction, but your browser takes it apart again before your wallet opens: only you pay, only you sign, this coin, this amount, at least this much back, only known programs. The check is in [`site/js/trade-check.js`](../site/js/trade-check.js). Your wallet shows the transaction once more before you sign.

## What can not be proven from the outside

- **The server.** You can check the files of the website and the numbers it gives. You cannot see which program runs on a server that belongs to somebody else. That is true for every website. Checking the answers (steps 2 and 3) is the way around it.
- **The future.** All this shows what is and what was, not what somebody will do tomorrow.
- **Whether a coin is a good idea.** No script can tell you that.
