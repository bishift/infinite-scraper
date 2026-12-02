// Builds the project quietly, then execs the compiled MCP server so stdout carries only JSON-RPC traffic.
// npm is launched through scripts/npm.js, which finds the npm next to this Node.js and quotes its path
// (C:\Program Files\nodejs\npm.cmd breaks without quotes when run through cmd.exe).
const { spawn } = require('child_process');
const { lancerNpm } = require('./npm.js');

const build = lancerNpm(['run', 'build'], { stdio: ['ignore', 'ignore', 'inherit'] });
if (build.status !== 0) {
  console.error('[mcp-agent-start] build failed:', build.error ? build.error.message : `npm exited with code ${build.status}`);
  process.exit(1);
}

const child = spawn(process.execPath, ['dist/mcp/agentServer.js'], { stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 0));
