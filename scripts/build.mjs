import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {canonical, plugins, root, sha256, version} from './catalog.mjs';

const read = file => JSON.parse(readFileSync(file, 'utf8'));
export function sources(slug) {
  assert.ok(Object.hasOwn(plugins, slug), 'Choose brief, nebula or review');
  const folder = join(root, 'plugins', slug);
  const manifest = read(join(folder, 'manifest.json'));
  const release = read(join(folder, 'release.json'));
  const {id, name, menu, icon, contract, operation} = plugins[slug];
  assert.equal(manifest.id, id);
  assert.equal(manifest.name, name);
  assert.match(manifest.version, version);
  assert.equal(manifest.hostApi, 1);
  assert.equal(manifest.manifestVersion, 2);
  assert.deepEqual(manifest.contributes.menus, [
    {id: menu, title: name, view: menu, slot: 'bot.header', presentation: 'dialog', icon}
  ]);
  const [view] = manifest.contributes.views;
  assert.equal(manifest.contributes.views.length, 1);
  assert.equal(view.id, menu);
  assert.equal(view.title, name);
  if (contract) {
    assert.deepEqual(manifest.provider, {kind:'host', contract});
    assert.deepEqual(manifest.actions, [{id:'read', effect:'read', operation}]);
    assert.equal(view.read, 'read');
    assert.equal(view.workspace.kind, slug === 'brief' ? 'agenda' : 'graph');
  } else {
    assert.equal(manifest.provider.kind, 'wasm');
    assert.equal(manifest.provider.abi, 1);
    assert.ok(!manifest.actions && !view.read && !view.allowImport);
    assert.ok(readFileSync(join(folder, 'package.blood'), 'utf8').includes('version: "' + manifest.version + '"'));
  }
  assert.deepEqual(Object.keys(release).sort(), ['changes','summary']);
  return {manifest, release, folder};
}

function compile(folder, provider) {
  const temp = mkdtempSync(join(tmpdir(), 'kteam-review-'));
  try {
    const wasm = join(temp, 'review.wasm');
    const run = (...args) => execFileSync('blood', ['--frozen', ...args], {
      cwd:folder, stdio:'inherit', env:{...process.env, BLOOD_NO_VERDICT_CACHE:'1'}
    });
    run('check', '--offline');
    run('lint');
    run('test','--offline','--release');
    run('build','review','--offline','--release','--emit','cdylib','--target','wasm32-unknown-unknown','-o',wasm);
    const bytes = readFileSync(wasm);
    assert.ok(bytes.length <= 256 * 1024);
    const module = new WebAssembly.Module(bytes);
    assert.equal(WebAssembly.Module.imports(module).length, 0);
    for (const name of ['blood_alloc','kteam_run_v1','memory']) {
      assert.ok(WebAssembly.Module.exports(module).some(item =>
        item.name === name && item.kind === (name === 'memory' ? 'memory' : 'function')));
    }
    provider.sha256 = sha256(bytes);
    provider.module = bytes.toString('base64');
  } finally {
    rmSync(temp,{recursive:true,force:true});
  }
}

export function build(slug, out = join(root,'dist')) {
  const {manifest,release,folder} = sources(slug);
  if (manifest.provider.kind === 'wasm') compile(folder,manifest.provider);
  const bytes = Buffer.from(canonical(manifest));
  assert.ok(bytes.length <= 512 * 1024);
  const entry = {id:manifest.id,version:manifest.version,api:manifest.hostApi,...release,bytes:bytes.length,sha256:sha256(bytes)};
  mkdirSync(out,{recursive:true});
  const path = join(out,slug + '.kteam');
  writeFileSync(path,bytes);
  return {entry,path};
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const slug of process.argv.length === 2 ? Object.keys(plugins) : process.argv.slice(2)) {
    const {entry} = build(slug);
    console.log(slug,entry.version,entry.bytes,entry.sha256);
  }
}
