# Claude + Codex Usage Bar

Shows your Claude Code and Codex usage limits together in the VS Code status bar:

```
Claude 40%/6% | Codex 6%/1%
```

The numbers are the percentage **used**, normally in the 5-hour window and then the weekly window. Hover for reset times and click to refresh. It updates every 5 minutes, and the background changes color at 90%.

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
