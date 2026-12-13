const {test}=require('node:test');
const assert=require('node:assert/strict');
const voice=require('../voice-core.js');
const parse=(s,today='2026-12-14')=>voice.parse(s,today);

test('expense-only dictation splits amounts and never adds labor',()=>{
  for(const s of ['今日、田中邸で塗料1万2千円と駐車場800円','今日 田中邸 塗料１万２千円 駐車場八百円','田中邸で塗料12,000円とパーキング800円']) {
    const d=parse(s);
    assert.equal(d.site,'田中邸');
    assert.equal(d.qty,0);
    assert.equal(d.isSub,false);
    assert.deepEqual(d.costs,[{label:'資材代',amount:12000},{label:'駐車場代',amount:800}]);
  }
});
test('one utterance separates a helper, work, expenses and the next day',()=>{
  const line='今日は軽井沢ホテルで昼1人工、佐藤さんが応援で3万円、高速代往復6,000円、駐車場1,500円、宿泊費8,000円。明日も同じ現場';
  for (const raw of [line,line.replace(/[、。]/g,'')]){
    const d=parse(raw);
    assert.deepEqual([d.site,d.worker,d.pay,d.qty,d.shift,d.tomorrow],['軽井沢ホテル','佐藤',30000,1,'day',true]);
    assert.deepEqual(d.costs.map(x=>x.amount),[6000,1500,8000]);
    assert.deepEqual(d.costs.map(x=>x.label),['交通費','駐車場代','宿泊費']);
  }
});
test('next week uses Monday and supports a change of year',()=>{
  const d=parse('来週月曜から金曜まで軽井沢ホテル','2026-12-27');
  assert.deepEqual([d.start,d.end,d.site,d.qty],['2026-12-28','2027-01-01','軽井沢ホテル',0]);
});
test('single schedule retains start time as a note',()=>{
  const d=parse('明日は新宿の現場、朝8時から');
  assert.deepEqual([d.start,d.site,d.notes,d.qty],['2026-12-15','新宿','朝8時から',0]);
});
test('night shift with overtime may have no site until review',()=>{
  const d=parse('昨日は夜勤で残業2時間');
  assert.deepEqual([d.start,d.shift,d.hours,d.site],['2026-12-13','night',2,'']);
});
test('a standalone helper payment does not add a personal shift',()=>{
  const d=parse('佐藤さんに応援で来てもらった、3万円');
  assert.deepEqual([d.self,d.isSub,d.worker,d.pay,d.costs.length],[false,true,'佐藤',30000,0]);
});
test('ambiguous or malformed input does not silently create a draft',()=>{
  for(const s of ['昨日と今日田中邸','2月30日新宿','来週月曜から金曜まで新宿で高速代500円','駐車場-800円','塗料1,20円','塗料3万','明日の現場はキャンセル','新宿で佐藤さんに1万円と田中さんに3万円','新宿で塗料と高速代4000円'])assert.throws(()=>parse(s),s);
});
test('unrecognized categories need explicit mapping, common numbers normalize',()=>{
  assert.equal(parse('本社でコピー代500円').costs[0].label,'');
  assert.equal(parse('新宿で交通費１．２万円').costs[0].amount,12000);
  assert.equal(parse('新宿で資材代1,234,567円').costs[0].amount,1234567);
  assert.equal(parse('新宿で夜勤半人工、残業二時間半').hours,2.5);
});
