const {test}=require('node:test');
const assert=require('node:assert/strict');
const build=require('../calendar-plan');
const {sync,bounds}=require('../calendar-engine');
const range={first:'2026-12',last:'2027-01'};
const item=(id='a',date='2026-12-20',site='現場A')=>({type:'self',shift:'day',id,date,company:'テスト',site,qty:1});
function calendar(){
  const events=[],ops=[];
  const request=async(url,method,body,etag)=>{
    const id=url.split('/').pop();
    const index=events.findIndex(e=>e.id===id);
    if(method==='GET'){
      assert.equal(new URL(url).searchParams.get('privateExtendedProperty'),'app=NINQ');
      return {items:structuredClone(events)};
    }
    ops.push(method);
    if(method==='POST'){
      assert.ok(!events.some(e=>e.id===body.id));
      events.push({...structuredClone(body),etag:'v1'});return {};
    }
    assert.ok(index>=0);
    assert.equal(etag,events[index].etag);
    if(method==='DELETE')events.splice(index,1);
    else Object.assign(events[index],structuredClone(body),{etag:'v2'});
  };
  const send=(entries,deletedEntryIds={},opts={})=>sync({plan:build({entries,deletedEntryIds},range),uid:'owner',range,request,automatic:true,...opts});
  return {send,ops,events};
}
test('selected period, year boundary, no subcontractor data, no rates',()=>{
  assert.deepEqual(bounds(range.first,range.last),{start:'2026-12-01',until:'2027-02-01'});
  assert.throws(()=>bounds('2027-01','2026-12'));
  assert.throws(()=>bounds('2026-13','2027-01'));
  const {items}=build({entries:[{...item(),unitRate:56000},item('b','2026-12-21'),item('c','2027-02-07'),{...item('d'),type:'sub'}]},range);
  assert.equal(items.length,1);
  assert.equal(items[0].body.end.date,'2026-12-22');
  assert.ok(!JSON.stringify(items).includes('56000'));
});
test('repeated saves are idempotent and a changed site updates its original event',async()=>{
  const {send,ops,events}=calendar();
  await send([item()]);await send([item()]);await send([{...item(),site:'別現場'}]);
  assert.deepEqual(ops,['POST','PATCH']);assert.equal(events.length,1);
  assert.match(events[0].summary,/別現場/);
});
test('deletion requires a recorded removal and ownership; no deletion on partial snapshots',async()=>{
  const {send,ops,events}=calendar();
  await send([item()]);
  events.push({...events[0],id:'google',extendedProperties:{}});
  await send([]);await send([],{a:'removed'},{uid:'other'});
  assert.deepEqual(ops,['POST']);
  await send([],{a:'removed'});
  assert.deepEqual(ops,['POST','DELETE']);
  assert.equal(events[0].id,'google');
});
test('Google-side edits and meetings survive subsequent automatic changes and deletes',async()=>{
  const {send,events,ops}=calendar();
  await send([item(),item('b','2026-12-25')]);
  events[0].summary='別の予定';events[1].attendees=[{}];
  await send([item()]);await send([],{a:1,b:1});
  assert.ok(!ops.includes('PATCH')&&!ops.includes('DELETE'));
  assert.equal(events[0].summary,'別の予定');
});
test('legacy records are reused without creating duplicates; manual deletion can be declined',async()=>{
  const {send,events,ops}=calendar();
  await send([item()]);
  for(const k of ['ninqOwner','ninqStamp','ninqRefs'])delete events[0].extendedProperties.private[k];
  await send([item()]);assert.deepEqual(ops,['POST','PATCH']);
  let asked=false;
  await send([],{a:1},{automatic:false,approveRemoval:()=>{asked=true;return false}});
  assert.ok(asked);assert.equal(events.length,1);
});
test('an interrupted calendar operation does not proceed to stale deletion',async()=>{
  const {send,events}=calendar();await send([item()]);
  const calls=[];
  await assert.rejects(send([item('x','2026-12-30')],{a:1},{request:async(url,method)=>{
    calls.push(method);if(method==='GET')return {items:events};throw Error('expired');
  }}));
  assert.deepEqual(calls,['GET','POST']);
});
