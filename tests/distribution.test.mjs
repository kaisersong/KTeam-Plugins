import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {build, sources} from '../scripts/build.mjs';
import {canonical, newer, nextCatalog, plugins, seal, sha256, validate} from '../scripts/catalog.mjs';

test('Bot entry points and workspace composition stay self-contained', () => {
  const {tabs,filters} = sources('brief').manifest.contributes.views[0].workspace;
  assert.deepEqual(tabs.flatMap(t=>t.blocks.map(b=>b.kind)).sort(),['history','next','settings','team','urgent','watches']);
  assert.equal(filters[0].match,'all');
  const {scenes,actions} = sources('nebula').manifest.contributes.views[0].workspace;
  assert.ok(scenes.some(s=>s.mode==='topics') && scenes.some(s=>s.filter==='all'));
  assert.deepEqual([...actions].sort(),['snapshot','sources']);
  const {manifest} = sources('review');
  assert.ok(manifest.provider.notices.includes('MIT License'));
  const view=manifest.contributes.views[0];
  assert.ok(view.compute.onOpen && view.compute.inputs.every(f=>f.id in view.compute.defaults));
  assert.ok(manifest.provider.data.review.every(row=>!row.file.startsWith('/') && !row.file.includes('..')));
  assert.throws(()=>sources('../../secret'));
});

test('independent deterministic builds produce bounded canonical bytes', t => {
  const temp=mkdtempSync(join(tmpdir(),'kteam-artifacts-'));
  t.after(()=>rmSync(temp,{recursive:true,force:true}));
  for(const slug of ['brief','nebula']) {
    const {entry,path}=build(slug,temp);
    const bytes=readFileSync(path);
    assert.equal(bytes.toString(),canonical(sources(slug).manifest));
    assert.equal(bytes.length,entry.bytes);
    assert.equal(sha256(bytes),entry.sha256);
    assert.deepEqual(build(slug,temp).entry,entry);
  }
});

test('signed releases preserve other versions and reject forged or regressed entries', () => {
  const {privateKey,publicKey}=generateKeyPairSync('ed25519');
  let current;
  for(const slug of Object.keys(plugins)) {
    const {manifest:m,release}=sources(slug);
    const entry={id:m.id,version:m.version,api:1,bytes:42,sha256:sha256('test'),...release};
    const signed=seal(nextCatalog(current,entry),privateKey);
    current=validate(signed,publicKey);
    assert.equal(current.plugins.length,current.revision);
    assert.throws(()=>validate(signed));
    assert.throws(()=>nextCatalog(current,entry));
    assert.throws(()=>nextCatalog(current,{...entry,version:'0.0.1'}));
    const altered=structuredClone(signed);
    altered.registry.plugins[0].sha256=sha256('other');
    assert.throws(()=>validate(altered,publicKey));
  }
  const updated=nextCatalog(current,{...current.plugins[1],version:'999999.1.0'});
  assert.equal(updated.revision,4);
  assert.deepEqual(updated.plugins[0],current.plugins[0]);
  assert.deepEqual(updated.plugins[2],current.plugins[2]);
  assert.ok(newer('1.10.0','1.9.8'));
  assert.throws(()=>newer('1.01.0','1.0.0'));
});
