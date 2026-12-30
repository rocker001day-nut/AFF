const {test} = require('node:test');
const assert = require('node:assert/strict');
const {create} = require('../app/sup-groups');

test('SUP labels are scoped to the exact owner or guest and independent of returned snapshots', async () => {
  const store = create();
  const saved = await store.update(null, [' SUP1 ', 'sup1', '__proto__', ''], {account:' Store ', team:'A', adCost:999});
  assert.equal(saved.temporary,true);
  assert.equal(saved.groups.size,2);
  assert.deepEqual(saved.groups.get('__proto__'), {account:'Store',team:'A'});
  saved.groups.get('sup1').account = 'edited';
  saved.groups.clear();
  assert.deepEqual((await store.load(null)).groups.get('sup1'), {account:'Store',team:'A'});
  for (const account of ['guest','null','__proto__']) assert.equal((await store.load(account)).groups.size,0);
  await assert.rejects(store.update('', ['sup1'], {account:'unknown'}));
});

test('batch updates preserve unspecified values, clear blank fields and remove emptied SUPs', async () => {
  const store = create({open(){throw Error('storage denied');}});
  const patch = {tag:'P'};
  const [first,second] = await Promise.all([
    store.update('one',['a','b'], {account:'1',team:'NUT'}),
    store.update('one','a',patch)
  ]);
  assert.equal(first.temporary,true);
  assert.deepEqual(second.groups.get('a'), {account:'1',team:'NUT',tag:'P'});
  assert.deepEqual(second.groups.get('b'), {account:'1',team:'NUT'});
  await store.update('one',['a','b'], {account:' ',team:null,tag:undefined});
  assert.deepEqual([...(await store.load('one')).groups], [['a',{tag:'P'}]]);
  assert.equal((await store.update('one','a',{tag:''})).groups.size,0);
});

// The transaction can fail after both the read and the write requests succeed.
function database() {
  const data = new Map();
  const db = {
    close(){},
    transaction() {
      const tx = {};
      let commit;
      tx.objectStore = () => ({
        get(key) {
          const req = {result:structuredClone(data.get(key))};
          queueMicrotask(() => {
            req.onsuccess();
            if (commit && db.full) return tx.onabort();
            commit?.();
            tx.oncomplete();
          });
          return req;
        },
        put(value,key){commit = () => data.set(key,structuredClone(value));},
        delete(key){commit = () => data.delete(key);}
      });
      return tx;
    },
    open() {
      const req = {result:db};
      queueMicrotask(() => req.onsuccess());
      return req;
    }
  };
  return db;
}

test('reopening sees saved labels and failed commits preserve both earlier and new labels in memory', async () => {
  const db = database(), a = create(db), b = create(db);
  assert.equal((await a.update('owner',['a','b'],{team:'A'})).temporary,false);
  await b.update('owner','b',{team:'B'});
  db.full = true;
  const temp = await a.update('owner','a',{account:'Store'});
  assert.equal(temp.temporary,true);
  assert.deepEqual(temp.groups.get('a'),{account:'Store',team:'A'});
  assert.deepEqual(temp.groups.get('b'),{team:'B'});
  assert.deepEqual(await a.load('owner'),temp);
  assert.deepEqual((await b.load('owner')).groups.get('a'),{team:'A'});
  db.full = false;
  assert.equal((await a.update('other','a',{team:'C'})).temporary,false);
  await b.update('owner',['a','b'],{team:''});
  assert.equal((await create(db).load('owner')).groups.size,0);
});
