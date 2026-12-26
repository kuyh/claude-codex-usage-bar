const vscode = require('vscode');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REFRESH_MS = 5 * 60 * 1000;
const TIMEOUT_MS = 30 * 1000;
const WARN_LEFT_PERCENT = 10;
const LOW_LEFT_PERCENT = 30;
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
      { id: 1, method: 'initialize', params: { clientInfo: { name: 'claude-codex-usage-bar', version: '0.2.1' } } },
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

// Time until reset, e.g. "6.8d", "2.8h" or "45m".
function timeLeft(date) {
  const minutes = Math.max(0, Math.ceil((date - Date.now()) / 60000));
  if (minutes >= 24 * 60) return `${(minutes / (24 * 60)).toFixed(1)}d`;
  return minutes >= 60 ? `${(minutes / 60).toFixed(1)}h` : `${minutes}m`;
}

const percentLeft = (w) => Math.max(0, 100 - Math.round(w.percent));

const colored = (color, text) => `<span style="color:var(--vscode-${color});">${text}</span>`;

// One tooltip table row: icon, window, colored bar, percent left, percent used, reset time.
function row(icon, w) {
  const left = percentLeft(w);
  const color = left <= WARN_LEFT_PERCENT ? 'charts-red' : left <= LOW_LEFT_PERCENT ? 'charts-yellow' : 'charts-green';
  const filled = left > 0 ? Math.max(1, Math.round(left / 10)) : 0;
  // Both parts use the same character, so bars line up in any font.
  const bar = colored(color, '█'.repeat(filled)) + colored('disabledForeground', '█'.repeat(10 - filled));
  const resets = w.resets
    ? `${timeLeft(w.resets)} (${w.resets.toLocaleString([], { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })})`
    : '–';
  const used = colored('descriptionForeground', `${Math.round(w.percent)}% used`);
  return `| ${icon} ${w.label} | ${bar} | **${left}%** left | ${used} | ${resets} |\n`;
}

function buildTooltip(parts) {
  // isTrusted stays off, so command links cannot run; VS Code sanitizes the HTML.
  const tooltip = new vscode.MarkdownString('', true);
  tooltip.supportHtml = true;
  const rows = parts.map((p) => p.rows).join('');
  if (rows) tooltip.appendMarkdown(`| | | | | Resets in |\n|:--|:--|--:|--:|:--|\n${rows}\n`);
  for (const p of parts) if (p.error) tooltip.appendText(`${p.error}\n\n`);
  tooltip.appendMarkdown(`\n${colored('descriptionForeground', `Updated ${new Date().toLocaleTimeString()} · Click to refresh`)}`);
  return tooltip;
}

async function describe(name, icon, read) {
  try {
    const windows = await read();
    if (!windows.length) throw new Error('no usage data (are you signed in?)');
    return {
      text: `${icon} ${windows.map((w) => `${percentLeft(w)}%` + (w.resets ? `(${timeLeft(w.resets)})` : '')).join(' / ')}`,
      rows: windows.map((w) => row(icon, w)).join(''),
      warn: windows.some((w) => percentLeft(w) <= WARN_LEFT_PERCENT),
    };
  } catch (e) {
    return { text: `${icon} –`, rows: '', error: `${name}: ${e.message}`, warn: false };
  }
}

function activate(context) {
  const item = vscode.window.createStatusBarItem('usage', vscode.StatusBarAlignment.Right, 100);
  item.name = 'Claude + Codex Usage';
  item.command = 'claudeCodexUsage.refresh';
  item.text = '$(claude) …  $(openai) …';
  item.show();

  let busy = false;
  const refresh = async () => {
    if (busy) return;
    busy = true;
    const parts = await Promise.all([describe('Claude', '$(claude)', claude), describe('Codex', '$(openai)', codex)]);
    busy = false;
    item.text = parts.map((p) => p.text).join('  ');
    item.tooltip = buildTooltip(parts);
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
