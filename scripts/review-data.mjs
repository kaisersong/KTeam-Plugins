import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {sources} from './build.mjs';

const repo = process.argv[2];
assert.ok(repo, 'Pass a local checkout of the public KTeam repository with release tags');
const commits = {
  '0.19.2': '9c0585ec1c671642c28e3c1446970ebc2e519568',
  '0.20.1': '9e0ef53898aba7e8d006c4bb367f34fa3c7387f2',
  '0.20.2': '1b71cdfdfe73da23d9f2797af2b84cdb529624c4'
};
const {manifest} = sources('review');
const ranges = manifest.contributes.views[0].compute.inputs.find(item => item.id === 'range').options;
const git = (...args) => execFileSync('git',['-C',repo,...args],{encoding:'utf8'});
const rows = [];
for (const range of ranges) {
  const ids = range.split(' → ').map(version => {
    assert.ok(Object.hasOwn(commits,version));
    assert.equal(git('rev-list','-n','1','v'+version).trim(),commits[version]);
    return commits[version];
  });
  const raw = git('diff','--no-ext-diff','--numstat','-z','--find-renames',...ids).split('\0');
  while (raw.length > 1) {
    const [plus,minus,path] = raw.shift().split('\t');
    if (!path) raw.shift();
    const file = path || raw.shift();
    assert.ok(file && /^\d+$/.test(plus) && /^\d+$/.test(minus));
    rows.push({range,added:Number(plus),removed:Number(minus),file});
  }
}
assert.deepEqual(manifest.provider.data.review, rows);
console.log('Verified', rows.length, 'file changes across', ranges.length, 'public ranges');
