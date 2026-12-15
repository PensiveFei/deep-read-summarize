'use strict';

// Compute line-boundary candidates from the actual saved source. A line's
// character count is a cheap workload proxy, not a model tokenizer. One very
// long line remains whole so that the workflow's line citations stay valid.
const fs = require('node:fs');

const { balanceLines } = require('../lib/core/planning');

function balanceText(text, maxGroups) {
  const lines = text.split(/\r\n|\n|\r/);
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return balanceLines(lines, maxGroups);
}

if (require.main === module) {
  try {
    if (process.argv.length !== 4) throw new Error('usage: node chunk-balance.js <source-file> <max-groups>');
    const file = process.argv[2];
    const groups = Number(process.argv[3]);
    process.stdout.write(JSON.stringify(balanceText(fs.readFileSync(file, 'utf8'), groups)) + '\n');
  } catch (error) {
    process.stderr.write('chunk balancing failed: ' + error.message + '\n');
    process.exitCode = 1;
  }
}

module.exports = { balanceText };
