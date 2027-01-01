import assert from 'node:assert/strict';
import {createHash, sign, verify} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const publicKey = readFileSync(new URL('../official.pub', import.meta.url));
export const repository = 'kaisersong/KTeam-Plugins';
export const plugins = {
  brief: {id: 'kteam.brief', name: '简报', menu: 'today', icon: 'newspaper', contract: 'assistant.brief.v1', operation: 'brief_today'},
  nebula: {id: 'kteam.nebula', name: '本体星云', menu: 'explore', icon: 'orbit', contract: 'knowledge.nebula.v1', operation: 'knowledge_nebula'},
  review: {id: 'delivery.changes', name: '版本评审', menu: 'review', icon: 'review'}
};
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const version = /^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}$/;
export function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  }
  assert.ok(value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isSafeInteger(value));
  return JSON.stringify(value);
}
export function newer(next, previous) {
  assert.match(next, version);
  assert.match(previous, version);
  const old = previous.split('.').map(Number);
  for (const [i, part] of next.split('.').map(Number).entries()) {
    if (part !== old[i]) return part > old[i];
  }
  return false;
}
export function nextCatalog(current, entry) {
  const entries = current?.plugins ?? [];
  assert.ok(Object.values(plugins).some(item => item.id === entry.id));
  const previous = entries.find(item => item.id === entry.id);
  if (previous) assert.ok(newer(entry.version, previous.version), 'Already published or older version');
  return {format: 1, revision: (current?.revision ?? 0) + 1,
    plugins: [...entries.filter(item => item.id !== entry.id), entry].sort((a,b) => a.id < b.id ? -1 : 1)};
}
export function seal(registry, privateKey) {
  const signature = sign(null, Buffer.from(canonical(registry)), privateKey).toString('base64');
  return {registry, signature};
}
export function validate(envelope, key = publicKey) {
  const {registry, signature} = envelope;
  assert.ok(verify(null, Buffer.from(canonical(registry)), key, Buffer.from(signature, 'base64')), 'Invalid signature');
  assert.equal(registry.format, 1);
  assert.ok(Number.isSafeInteger(registry.revision) && registry.revision > 0);
  assert.ok(registry.plugins.length > 0 && registry.plugins.length <= Object.keys(plugins).length);
  assert.equal(new Set(registry.plugins.map(item => item.id)).size, registry.plugins.length);
  for (const item of registry.plugins) {
    assert.ok(Object.values(plugins).some(p => p.id === item.id));
    assert.match(item.version, version);
    assert.equal(item.api, 1);
    assert.match(item.sha256, /^[a-f0-9]{64}$/);
    assert.ok(Number.isSafeInteger(item.bytes) && item.bytes > 0 && item.bytes <= 512 * 1024);
    for (const field of ['summary','changes']) {
      assert.ok(typeof item[field] === 'string' && item[field].length <= 200 && item[field].trim());
      assert.doesNotMatch(item[field], /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u);
    }
  }
  return registry;
}
