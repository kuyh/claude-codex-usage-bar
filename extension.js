const vscode = require('vscode');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REFRESH_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 30 * 1000;
const WARN_PERCENT = 90;
const EXE = process.platform === 'win32' ? '.exe' : '';

const running = new Set();

// Start a CLI, send JSON lines, and resolve with the first message `pick` accepts.
function ask(file, args, messages, pick) {
  return new Promise((resolve, reject) => {
    // No shell, and never the workspace as cwd, so an opened project cannot influence the CLI.
    const child = spawn(file, args, { cwd: os.homedir(), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    running.add(child);
    const finish = (settle, value) => {
      clearTimeout(timer);
      running.delete(child);
      child.kill();
      settle(value);
    };
    const timer = setTimeout(() => finish(reject, new Error('timed out')), TIMEOUT_MS);
    child.on('error', (e) => finish(reject, e));
    child.on('close', () => finish(reject, new Error('CLI exited without an answer')));
    child.stdin.on('error', () => {}); // the CLI may exit early; 'close' reports it

    let buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      const lines = (buffer + chunk).split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        try {
          const result = pick(JSON.parse(line));
          if (result) return finish(resolve, result);
        } catch { /* not a message we understand */ }
      }
    });
    for (const m of messages) child.stdin.write(JSON.stringify(m) + '\n');
  });
}

// Only use the CLI bundled with the official extension; never search PATH.
function bundled(extensionId, ...parts) {
  const extension = vscode.extensions.getExtension(extensionId);
  if (!extension) throw new Error('official extension not installed');
  return path.join(extension.extensionPath, ...parts);
}

async function claude() {
  // A control request only: no prompt is sent, so no model is called.
  const limits = await ask(
    bundled('anthropic.claude-code', 'resources', 'native-binary', 'claude' + EXE),
    ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--no-session-persistence', '--strict-mcp-config', '--setting-sources', ''],
    [{ type: 'control_request', request_id: '1', request: { subtype: 'get_usage', skip_behaviors: true } }],
    (m) => m.type === 'control_response' && (m.response.response?.rate_limits ?? {})
  );
  return [['5h', limits.five_hour], ['7d', limits.seven_day]]
    .filter(([, w]) => w)
    .map(([label, w]) => ({ label, percent: w.utilization, resets: w.resets_at && new Date(w.resets_at) }));
}

async function codex() {
  const bin = bundled('openai.chatgpt', 'bin');
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  const dir = fs.readdirSync(bin).find((d) => d.endsWith(arch));
  if (!dir) throw new Error('CLI not found');
  const limits = await ask(
    path.join(bin, dir, 'codex' + EXE),
    ['app-server'],
    [
      { id: 1, method: 'initialize', params: { clientInfo: { name: 'claude-codex-usage-bar', version: '0.1.0' } } },
      { method: 'initialized' },
      { id: 2, method: 'account/rateLimits/read' },
    ],
    (m) => m.id === 2 && (m.result?.rateLimits ?? {})
  );
  return [limits.primary, limits.secondary].filter(Boolean).map((w) => {
    const hours = Math.round((w.windowDurationMins ?? 0) / 60);
    const label = hours >= 24 ? `${Math.round(hours / 24)}d` : `${hours}h`;
    return { label, percent: w.usedPercent, resets: w.resetsAt && new Date(w.resetsAt * 1000) };
  });
}

async function describe(name, read) {
  try {
    const windows = await read();
    if (!windows.length) throw new Error('no usage data (are you signed in?)');
    return {
      text: `${name} ${windows.map((w) => `${Math.round(w.percent)}%`).join('/')}`,
      detail: windows.map((w) =>
        `${name} ${w.label}: ${Math.round(w.percent)}% used` +
        (w.resets ? `, resets ${w.resets.toLocaleString()}` : '')).join('\n'),
      warn: windows.some((w) => w.percent >= WARN_PERCENT),
    };
  } catch (e) {
    return { text: `${name} –`, detail: `${name}: ${e.message}`, warn: false };
  }
}

function activate(context) {
  const item = vscode.window.createStatusBarItem('usage', vscode.StatusBarAlignment.Right, 100);
  item.name = 'Claude + Codex Usage';
  item.command = 'claudeCodexUsage.refresh';
  item.text = 'Claude … | Codex …';
  item.show();

  let busy = false;
  const refresh = async () => {
    if (busy) return;
    busy = true;
    const parts = await Promise.all([describe('Claude', claude), describe('Codex', codex)]);
    busy = false;
    item.text = parts.map((p) => p.text).join(' | ');
    item.tooltip = [...parts.map((p) => p.detail), `Updated ${new Date().toLocaleTimeString()}. Click to refresh.`].join('\n\n');
    item.backgroundColor = parts.some((p) => p.warn)
      ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
  };

  const timer = setInterval(refresh, REFRESH_MS);
  context.subscriptions.push(item, vscode.commands.registerCommand('claudeCodexUsage.refresh', refresh),
    { dispose: () => clearInterval(timer) });
  refresh();
}

function deactivate() {
  for (const child of running) child.kill();
}

module.exports = { activate, deactivate };
