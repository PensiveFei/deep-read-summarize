#!/usr/bin/env node
'use strict';

const { runCli } = require('../lib/composition/cli');

async function main() {
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.on('SIGINT', interrupt);
  // A closed pipe can emit an error as well as failing the write callback.
  process.stdout.on('error', () => {});
  process.stderr.on('error', () => {});
  try {
    process.exitCode = await runCli(process.argv.slice(2), {
      cwd: process.cwd(), signal: controller.signal, stdout: process.stdout, stderr: process.stderr,
      transport: (url, init) => fetch(url, init),
      getApiKey: () => process.env.DEEPSEEK_API_KEY
    });
  } finally {
    process.removeListener('SIGINT', interrupt);
  }
}

main().catch(() => {
  process.stderr.write('[deepread] Could not start the CLI.\n');
  process.exitCode = 1;
});
