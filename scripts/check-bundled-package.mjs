import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const manifest = JSON.parse(fs.readFileSync(new URL('../catalog/bundled-skills.json', import.meta.url), 'utf8'));
if (!process.env.npm_execpath) throw new Error('Run via npm run package:check-bundled');
const output = execFileSync(process.execPath, [process.env.npm_execpath, 'pack', '--dry-run', '--ignore-scripts', '--json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const parsed = JSON.parse(output);
const pkg = Array.isArray(parsed) ? parsed[0] : Object.values(parsed)[0];
const files = new Set(pkg.files.map(file => file.path));
assert.ok(files.has('catalog/bundled-skills.json'));
for (const skill of manifest.skills) {
  for (const file of skill.files) assert.ok(files.has('skills/' + skill.id + '/' + file.path), 'Missing packed resource: ' + skill.id + '/' + file.path);
}
console.log('Verified npm pack layout for ' + manifest.skills.length + ' bundled skills.');
