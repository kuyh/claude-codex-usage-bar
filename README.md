# Claude + Codex Usage Bar

Shows your Claude Code and Codex usage limits together in the VS Code status bar:

```
(Claude icon) 56%(2.8h) / 94%(5.7d)  (OpenAI icon) 94%(1.4h) / 99%(6.8d)
```

Each number is the percentage **left**, with the time until it resets in parentheses: normally the 5-hour window, then the weekly window. Hover for colored bars and reset times, and click to refresh. It updates every 5 minutes, and the background changes color when 10% or less is left.

## Requirements

Install and sign in to the official extensions. If you use only one of them, the other shows `–`.

- [Claude Code](https://marketplace.visualstudio.com/items?itemName=anthropic.claude-code) with a Claude subscription
- [Codex](https://marketplace.visualstudio.com/items?itemName=openai.chatgpt) signed in with ChatGPT

## Security

- It never reads your tokens or credential files. It asks the CLIs bundled with the official extensions, which handle sign-in themselves.
- The extension makes no network requests of its own and has no telemetry. The CLIs contact their own services.
- It sends no prompt to a model, so checking does not use up your limits.
- It has no runtime dependencies. All the code is in [extension.js](https://github.com/kuyh/claude-codex-usage-bar/blob/main/extension.js).

## Limitations

The CLI interfaces it uses are not guaranteed to be stable, so an update to either official extension may break the display until this one is updated.

This is an unofficial project, not affiliated with Anthropic or OpenAI.
