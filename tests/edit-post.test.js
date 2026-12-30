const test = require('node:test');
const assert = require('node:assert/strict');
const { parseRows, validShopee, parseBackup } = require('../app/edit-post.js');
const { replaceAffiliateLink } = require('../server/facebook-core.cjs');

test('reads the AFF three-row post, product and Sub ID layout', () => {
  const records = parseRows([
    ['ลำดับ', 'โพสต์', 'Sub_id', 'สินค้า'],
    ['7', 'https://www.facebook.com/example/posts/12345', 'OLD1', 'https://s.shopee.co.th/1234567890'],
    ['', 'https://s.shopee.co.th/1234567890', 'SUP2'],
    ['', '', 'SUB5'],
    ['8', 'https://www.facebook.com/example/posts/67890', 'OLD2'],
    ['', 'https://shopee.co.th/item/123', 'SUP3']
  ]);
  assert.equal(records.length, 2);
  assert.deepEqual([records[0].sequence, records[0].sub1, records[0].sub2, records[0].sub5], ['7', 'OLD1', 'SUP2', 'SUB5']);
  assert.equal(records[1].oldLink, 'https://shopee.co.th/item/123');
  assert.equal(records[0].facebookChecked, false);
});

test('rejects a file without AFF post URLs and non-Shopee links', () => {
  assert.throws(() => parseRows([['header', 'ordinary text']]), /ไม่พบลิงก์โพสต์/);
  assert.equal(validShopee('https://s.shopee.co.th/1234567890'), true);
  assert.equal(validShopee('http://s.shopee.co.th/1234567890'), false);
  assert.equal(validShopee('https://s.shopee.co.th.evil.test/link'), false);
});

test('restores a queue backup and rejects an unsafe post URL', () => {
  const record = parseRows([['1', 'https://www.facebook.com/page/posts/123', 'S1', 'https://s.shopee.co.th/old']])[0];
  record.newLink = 'https://s.shopee.co.th/new';
  const backup = parseBackup(JSON.stringify({ format: 'aff-edit-post-queue', version: 1, name: 'work', records: [record] }));
  assert.equal(backup.records[0].newLink, record.newLink);
  assert.equal(backup.records[0].commentChecked, false);
  assert.throws(() => parseBackup(JSON.stringify({ format: 'aff-edit-post-queue', version: 1,
    records: [{ ...record, postUrl: 'javascript:alert(1)' }] })), /ลิงก์โพสต์/);
});

test('replaces one exact Shopee link and refuses ambiguous or partial matches', () => {
  const oldLink = 'https://s.shopee.co.th/old';
  const newLink = 'https://s.shopee.co.th/new';
  assert.equal(replaceAffiliateLink('สินค้า ' + oldLink + ' ดี', oldLink, newLink), 'สินค้า ' + newLink + ' ดี');
  assert.throws(() => replaceAffiliateLink(oldLink + ' ' + oldLink, oldLink, newLink), error => error.code === 'MULTIPLE_LINK_MATCHES');
  assert.throws(() => replaceAffiliateLink(oldLink + 'suffix', oldLink, newLink), error => error.code === 'OLD_LINK_PARTIAL');
  assert.throws(() => replaceAffiliateLink('ไม่มีลิงก์', oldLink, newLink), error => error.code === 'OLD_LINK_NOT_FOUND');
});

function queuePage(read, visible = false) {
  const element = () => ({
    value: '', dataset: {}, classList: { toggle() {} }, setAttribute() {}, appendChild() {}, replaceChildren() {},
    addEventListener(type, fn) { this[type] = fn; }
  });
  const fields = {};
  const field = id => fields[id] ||= element();
  field('editPostPage').hidden = !visible;
  const document = { ...element(), getElementById: field, createElement: element, querySelectorAll: () => [] };
  const tasks = [], storage = new Map(), calls = [];
  const client = {
    auth: { onAuthStateChange(fn) { this.change = fn; } },
    from(table) {
      assert.equal(table, 'edit_post_queues');
      return { select() { return this; }, eq(column, user) {
        assert.equal(column, 'user_id');
        return { maybeSingle() { calls.push(user); return read(user); } };
      } };
    }
  };
  const window = { ...element(), postMessage() {}, document, __affSupabaseClient: client };
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../app/edit-post.js'), 'utf8'), {
    document, window, URL, location: { hash: '' }, confirm: () => true,
    setTimeout(fn) { tasks.push(fn); }, clearTimeout() {},
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) }
  });
  return {
    field, storage, calls,
    login: id => client.auth.change('SIGNED_IN', id ? { user: { id } } : null),
    open() { field('editPostPage').hidden = false; return document['aff:edit-post:open'](); },
    flush() { return Promise.all(tasks.splice(0).map(fn => fn())); }
  };
}

const queueRecords = parseRows([['1', 'https://www.facebook.com/example/posts/12345', 'SUP']]);
const cloudQueue = name => ({ data: { records: queueRecords, file_name: name } });

test('Dashboard startup and repeated auth events defer queue reads until Edit Post opens', async () => {
  const h = queuePage(async () => cloudQueue('cloud'));
  h.login('a'); h.login('a'); await h.flush();
  assert.deepEqual(h.calls, []);
  await Promise.all([h.open(), h.open()]);
  h.login('a'); await h.open(); await h.flush();
  assert.deepEqual(h.calls, ['a']);
  assert.equal(h.field('epFileName').textContent, 'cloud');
});

test('an offline local queue wins, with explicit cloud refresh still available', async () => {
  const h = queuePage(async () => cloudQueue('cloud'), true);
  h.storage.set('aff-edit-post-queue-v1:a', JSON.stringify({ name: 'local', records: queueRecords }));
  h.login('a'); await h.flush();
  assert.deepEqual(h.calls, []);
  assert.equal(h.field('epFileName').textContent, 'local');
  await h.field('epCloudLoad').click();
  assert.deepEqual(h.calls, ['a']);
  assert.equal(h.field('epFileName').textContent, 'cloud');
});

test('direct visit retries an offline queue and ignores stale responses after account changes', async () => {
  let release;
  const slow = new Promise(resolve => { release = resolve; });
  const h = queuePage(async id => {
    if (h.calls.length === 1) throw Error('offline');
    return id === 'a' ? slow : cloudQueue('second');
  }, true);
  h.login('a'); await h.flush();
  assert.match(h.field('epCloudStatus').textContent, /offline/);
  const first = h.open();
  h.login('b'); await h.flush();
  release(cloudQueue('first')); await first;
  assert.deepEqual(h.calls, ['a', 'a', 'b']);
  assert.equal(h.field('epFileName').textContent, 'second');
  assert.equal(h.storage.has('aff-edit-post-queue-v1:a'), false);
  h.login(''); await h.open();
  assert.equal(h.field('epCloudLoad').disabled, true);
  assert.equal(h.field('epWorkspace').hidden, true);
});
