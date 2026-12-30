# HouseBooks

A spending dashboard that runs on your own computer. See where your money goes by category and month, look up any transaction, and let your AI do the bookkeeping.

![The demo's spending summary by category and month](screenshot.png)

## Set it up

You need an AI agent that can work on your computer, such as Claude Code or Codex. Paste this in:

> Help me set up HouseBooks: https://github.com/carstenhood/housebooks

It will follow [the setup guide](SETUP.md) to help you bring in your transactions and build categories that fit your life. After that, open the same folder whenever you want and just talk to it. Ask questions, bring in new transactions, tell it what to change or have it get the latest version.

## Try the demo

[Click around the live demo](https://housebooks.carstenhood.com). The household is fictional.

To run it on your computer, use this in the HouseBooks folder and open [the dashboard](http://127.0.0.1:8765).

```sh
python3 housebooks.py demo
```

## Privacy

Your books are unencrypted files in the `books` folder, so back it up and don't delete it. They stay out of Git, and the dashboard runs offline. Your AI provider sees whatever your agent reads. GitHub issues are public, so use the demo for examples and screenshots.

[MIT license](LICENSE)
