// Builds the project quietly, then execs the compiled MCP server so stdout carries only JSON-RPC traffic.
const { execFileSync, spawn } = require('child_process');

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

try {
  execFileSync(npmCmd, ['run', 'build'], { stdio: ['ignore', 'ignore', 'inherit'], shell: true });
} catch (err) {
  console.error('[mcp-agent-start] build failed:', err.message);
  process.exit(1);
}

const child = spawn(process.execPath, ['dist/mcp/agentServer.js'], { stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 0));
