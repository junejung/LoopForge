#!/usr/bin/env node
// Merges the istanbul JSON that each sharded webtest job wrote with
// `c8 --reporter=json` and emits the same reports a single `npm run coverage`
// run does, so scripts/check-coverage.mjs gates one number across all shards.
//
//   node scripts/merge-shard-coverage.mjs <dir> [--expect 3] [--reports-dir coverage]
//
// <dir> holds one sub-directory per shard, each with a coverage-final.json
// (the layout actions/download-artifact creates without merge-multiple).
import fs from 'node:fs';
import path from 'node:path';
import libCoverage from 'istanbul-lib-coverage';
import libReport from 'istanbul-lib-report';
import reports from 'istanbul-reports';

const args = { dir: '', expect: 0, reportsDir: 'coverage' };
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a === '--expect') args.expect = Number(process.argv[++i]);
  else if (a === '--reports-dir') args.reportsDir = process.argv[++i];
  else if (a.startsWith('--')) throw new Error(`unknown argument: ${a}`);
  else args.dir = a;
}
if (!args.dir) throw new Error('usage: merge-shard-coverage.mjs <dir> [--expect N] [--reports-dir coverage]');

const inputs = fs.readdirSync(args.dir, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => path.join(args.dir, entry.name, 'coverage-final.json'))
  .filter(file => fs.existsSync(file))
  .sort();
// A missing shard would only lower the total, but name it instead of failing on a number.
if (!inputs.length || (args.expect && inputs.length !== args.expect)) {
  console.error(`Expected ${args.expect || 'at least 1'} shard coverage files under ${args.dir}, found ${inputs.length}`);
  process.exit(1);
}

const map = libCoverage.createCoverageMap({});
for (const file of inputs) map.merge(JSON.parse(fs.readFileSync(file, 'utf8')));
console.log(`Merged ${inputs.length} shard coverage files (${map.files().length} files)`);

fs.mkdirSync(args.reportsDir, { recursive: true });
fs.writeFileSync(path.join(args.reportsDir, 'coverage-final.json'), JSON.stringify(map));
const context = libReport.createContext({ dir: args.reportsDir, coverageMap: map });
for (const name of ['text-summary', 'text', 'json-summary']) reports.create(name).execute(context);
