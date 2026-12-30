const test = require('node:test');
const assert = require('node:assert/strict');
const {inspect,combine}=require('../app/commission-status');
const day='2026-12-29';
const opts={platform:'Shopee',supColumn:42,parseDate:v=>/^2026-12-\d\d$/.test(v) ? v : '',parseMoney:Number};
const shopee=(status,amount,sup='SUP-X',date=day)=>{
  const r=[status];r[3]=date;r[30]=amount;r[42]=sup;
  return r;
};

test('ignore generic status, buyer payment, unrelated labels and exports without a status column',()=>{
  for(const label of ['status','Payment status','สถานะ','Order ID','Estimated commission','Commission status note']) {
    assert.equal(inspect([[label],shopee('approved',5)],opts),null);
  }
  assert.equal(inspect([],opts),null);
});

test('order completion and payment do not prove commission approval',()=>{
  const report=inspect([['สถานะคำสั่งซื้อ'],shopee('สำเร็จ',10),shopee('Completed',5,' sup-X '),
    shopee('Paid',1),shopee('ยกเลิกแล้ว',0),shopee('รอดำเนินการ',3),shopee('Not Completed',2)],opts);
  assert.deepEqual(report.total,{approved:0,completed:15,cancelled:0,pending:3,unknown:3,
    counts:{approved:0,completed:2,cancelled:1,pending:1,unknown:2}});
  assert.deepEqual(report.byDate.get(day).get('sup-x'),report.total);
});

test('Thai commission report includes negative adjustments and zero cancellations, preserving source rows',()=>{
  const rows=[['รายงาน'],['สถานะค่าคอมมิชชัน'],shopee('อนุมัติแล้ว',22.2,''),
    shopee('รอการตรวจสอบ',7,'ABC'),shopee('คืนเงิน',-3,'ABC'),shopee('ยกเลิก',0,'ABC'),
    shopee('อนุมัติ',99,'ABC','invalid'),shopee('ไม่แน่ใจ',2,'ABC','2026-12-28')];
  const before=structuredClone(rows);
  const report=inspect(rows,opts);
  assert.deepEqual(rows,before);
  assert.equal(report.byDate.get(day).get('live สด').approved,22.2);
  assert.equal(report.byDate.get(day).get('abc').counts.cancelled,2);
  assert.equal(report.total.cancelled,-3);
  assert.equal(report.total.unknown,2);
  const saved=JSON.parse(JSON.stringify([...report.byDate.values()].flatMap(m=>[...m.values()])));
  assert.deepEqual(combine([null,...saved]),report.total);
  assert.equal(combine([]).counts.approved,0);
});

test('Lazada maps date B, amount W, old or new Sub ID 1 and missing SUP',()=>{
  for(const col of [44,45]) {
    const header=['Payout_Status'];header[col]='Sub ID 1';
    const a=['Paid',day];a[22]=12;a[col]='Case';
    const b=['Rejected',day];b[22]=0;
    const report=inspect([header,a,b],{...opts,platform:'Lazada',supColumn:undefined});
    assert.equal(report.byDate.get(day).get('case').approved,12);
    assert.equal(report.byDate.get(day).get('ไม่ระบุ sup').counts.cancelled,1);
  }
});

test('two status columns cannot double count a row, conflicts stay unknown',()=>{
  const a=shopee('Completed',1);a[2]='Pending';
  const b=shopee('Completed',2);b[2]='Approved';
  const c=shopee('Cancelled',3);c[2]='Approved';
  const report=inspect([['Order Status','','Commission status'],a,b,c],opts);
  assert.deepEqual(report.total,{approved:2,pending:1,cancelled:0,completed:0,unknown:3,
    counts:{approved:1,pending:1,cancelled:0,completed:0,unknown:1}});
});
