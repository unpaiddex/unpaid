# Architecture

One Node.js program, one SQLite file, no framework, no build step. The files in `site/` are sent as they are.

```mermaid
flowchart LR
  subgraph Chains
    S[Solana<br>pump.fun, PumpSwap]
    E[BNB, Base, Robinhood,<br>X Layer, Monad<br>Flap]
  end
  S -- log stream --> SE[server/engine]
  E -- events --> CE[server/chains<br>one engine per chain]
  SE --> SW[switchboard<br>server/chains/index.mjs]
  CE --> SW
  SE --> DB[(SQLite)]
  CE --> DB
  SW --> API[server/server.mjs<br>pages, API, live stream]
  M[modules<br>info, money, trade, launch,<br>card, locks, vault,<br>push, widget] --> API
  API -- server-sent events --> B[browser<br>site/]
  B -- signs --> W[your wallet]
```

## The parts

| Folder            | What it does                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| `server/engine`   | Listens to pump.fun and PumpSwap on Solana, keeps coins, candles, trades, and says when a coin bonds |
| `server/chains`   | The same for the other chains, and the switchboard that makes all engines look like one              |
| `server/info`     | Creators edit their coin's page (signed with their wallet), reports, the owner page, pictures        |
| `server/money`    | "Dex paid" and ads: orders, and the check that a payment really happened                             |
| `server/trade`    | Builds a buy or sell and tries it out on Solana. The visitor's wallet signs                          |
| `server/launch`   | Builds the launch of a coin on pump.fun. The visitor's wallet signs                                  |
| `server/locks`    | What is burned and locked of a coin                                                                  |
| `server/vault`    | The page of locked supply: which coins have locks, drawn over time                                   |
| `server/push`     | Alerts: standard Web Push, written out by hand, no outside service in between                        |
| `server/card`     | The picture that is shown when a dex is shared                                                       |
| `server/widget`   | The live chart for other websites, the only page that may be framed                                  |
| `server/http.mjs` | Small web server: routes, limits per visitor, strict headers, static files                           |
| `site/`           | The pages: plain HTML, CSS and JavaScript modules                                                    |
| `tools/`          | Tests, and scripts to check our numbers                                                              |

A module exports `create(ctx)` and gives back its routes, and if it wants a `decorate(coin)` that adds something to every coin that leaves the server. A module that fails to load does not stop the others.

## Decisions

- **The chain is the only source.** It costs a lot of traffic, but nobody can switch us off or feed us wrong numbers.
- **One stream at a time.** Solana's log stream is about 100 to 160 trades a second. A second source stands ready and takes over when the first goes silent or falls behind.
- **Everything has a limit.** Coins in memory, rows on disk, open streams, questions per visitor. The live site runs with 640 MB.
- **We never hold a visitor's key.** The server builds a transaction, the page takes it apart and checks it, the wallet signs.
- **Two sources for a payment.** A payment only counts when two independent Solana servers tell the same story.
- **An alert knows nothing about you.** We keep the push address your browser made up and the coins you wait for. Both go when the alert is off or the message is out, and after seven days at the latest.
- **Strangers' text and pictures are poison.** Text goes into a page only as text. Pictures are checked, drawn anew and served by us.
