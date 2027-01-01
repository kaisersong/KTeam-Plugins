import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createPrivateKey} from 'node:crypto';
import {lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {homedir, tmpdir} from 'node:os';
import {join} from 'node:path';
import {build} from './build.mjs';
import {nextCatalog, plugins, repository, root, seal, sha256, validate} from './catalog.mjs';

// Publish just one component. Never retry an uncertain write or replace a published asset.
const [slug, flag, ...extra] = process.argv.slice(2);
assert.ok(Object.hasOwn(plugins,slug) && flag === '--publish' && !extra.length,
  'Run npm run release -- <brief|nebula|review> --publish from a reviewed main commit');
const gh = (...args) => execFileSync('gh', args, {cwd:root, maxBuffer:4*1024*1024});
const git = (...args) => execFileSync('git', args, {cwd:root, encoding:'utf8'}).trim();
const api = path => JSON.parse(gh('api','repos/'+repository+'/'+path));
const asset = item => gh('api','-H','Accept: application/octet-stream',
  'repos/'+repository+'/releases/assets/'+item.id);
const head = git('rev-parse','HEAD');
function checkSource() {
  assert.equal(git('status','--porcelain'), '', 'Check out a clean release commit');
  assert.equal(head, api('git/ref/heads/main').object.sha, 'Publish the reviewed main commit only');
}
function latest(draftTag) {
  const recent = api('releases?per_page=100');
  assert.ok(!recent.some(r => r.draft && r.tag_name !== draftTag), 'Resolve existing draft first');
  if (!recent.length || (draftTag && recent.length === 1 && recent[0].draft)) return null;
  const release = api('releases/latest');
  const catalog = release.assets.find(a => a.name === 'catalog.json');
  assert.ok(catalog && catalog.size <= 16384);
  return validate(JSON.parse(asset(catalog)));
}
function key() {
  const file = process.env.KTEAM_PLUGIN_SIGNING_KEY ||
    join(homedir(),'.config','kteam-plugin-release','official-ed25519.pem');
  const stat = lstatSync(file);
  assert.ok(stat.isFile() && !(stat.mode & 0o077), 'Use an owner-only signing key');
  return createPrivateKey(readFileSync(file));
}
checkSource();
const temp = mkdtempSync(join(tmpdir(),'kteam-official-'));
try {
  const current = latest();
  const {entry,path} = build(slug,temp);
  const envelope = seal(nextCatalog(current,entry),key());
  validate(envelope);
  const catalog = join(temp,'catalog.json');
  writeFileSync(catalog, JSON.stringify(envelope,null,2)+'\n');
  const tag = slug+'-v'+entry.version;
  const title = plugins[slug].name+' '+entry.version;
  const notes = [entry.summary,entry.changes,
    '在支持官方插件目录的 KTeam 桌面端，打开「设置 → 工具管理 → 插件」，选择「'+plugins[slug].name+'」安装或更新。安装后可在 Bot 顶栏中关联。',
    'SHA-256  \n'+entry.sha256].join('\n\n');
  checkSource();
  assert.deepEqual(latest(),current);
  const repo = ['--repo',repository];
  gh('release','create',tag,...repo,'--draft','--target',head,'--title',title,'--notes',notes,path,catalog);
  const draft = api('releases?per_page=100').find(item => item.tag_name === tag);
  assert.ok(draft?.draft && draft.target_commitish === head);
  assert.equal(draft.assets.length,2);
  for (const [name,file] of [[slug+'.kteam',path],['catalog.json',catalog]]) {
    const remote = draft.assets.find(a => a.name === name);
    assert.ok(remote && remote.size === readFileSync(file).length);
    assert.equal(sha256(asset(remote)),sha256(readFileSync(file)));
  }
  checkSource();
  assert.deepEqual(latest(tag),current);
  gh('release','edit',tag,...repo,'--draft=false','--latest');
  assert.deepEqual(latest(),envelope.registry);
  console.log('Published',api('releases/tags/'+tag).html_url,entry.sha256);
} finally {
  rmSync(temp,{recursive:true,force:true});
}
