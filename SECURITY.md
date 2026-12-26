# Security

**Found a hole? Please don't open a public issue.** Use [Report a vulnerability](https://github.com/unpaiddex/unpaid/security/advisories/new) here on GitHub. Only we can read it.

Write what you did, what happened, and what somebody could do with it. A small example helps more than a long text.

## What matters most

- anything that changes a visitor's transaction or moves funds somewhere else
- a payment that counts without being paid, or twice
- getting into the owner page, or changing a coin's page without its creator's signature
- making the site run or show something a stranger wrote
- making our server call addresses it should not
- finding out who waits for which coin, or sending somebody an alert that is not from us

## Please

- Try it on your own copy (`npm start`), not on the live site.
- Don't touch other people's coins, wallets or data.
- Don't flood the site. We know it is one small server.

There is no paid bounty at the moment. We say thank you by name, if you want that.

## For users

We never ask for a private key or a seed phrase, not on the site, not on X, not in a message. Whoever asks is not us.
