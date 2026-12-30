const {test}=require('node:test'), assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {randomUUID}=require('node:crypto'), data=require('../data-core.js');
const entry=(id,extra={})=>({id,date:'2026-09-06',company:'Test',qty:1,unitRate:20000,updatedAt:'2026-09-06T00:00:00Z',...extra});
test('recovery entry always loads current assets without running the cached old root app',()=>{
 const html=fs.readFileSync('index.html','utf8').replaceAll('\r\n','\n'),recovery=fs.readFileSync('sync-recovery.html','utf8').replaceAll('\r\n','\n');
 assert.equal(recovery.replace('\n<!-- Recovery entry: bypasses cached root navigation without touching user storage. Keep identical to index.html. -->',''),html);
 const sw=fs.readFileSync('sw.js','utf8');assert.ok(sw.includes("![basePath, `${basePath}index.html`].includes(url.pathname)"));
});
test('recovery migration removes only verified copies belonging to the active account',async()=>{
 const {run,memory}=app();run(`prepareBackup({entries:[],settings:{}});window.key=saveRecovery('before');window.archive=new Map();globalThis.NinqRecoveryStore={archive:async(k,raw,owner)=>window.archive.set(k,{raw,owner}),list:async()=>[]};`);
 memory.set('ninq-recovery-other:another','private');memory.set('unrelated','keep');
 await run('migrateRecoveryCopies()');assert.equal(run('window.archive.size'),1);assert.equal(memory.has(run('window.key')),false);
 assert.equal(memory.get('ninq-recovery-other:another'),'private');assert.equal(memory.get('unrelated'),'keep');assert.equal(run('state.entries.length'),1);
 assert.equal(run(`commitBackup('replace',{confirmed:true})`),true);
});
test('failed archive verification preserves the source recovery and all original entries',async()=>{
 const {run,memory}=app();run(`prepareBackup({entries:[],settings:{}});window.key=saveRecovery('before');globalThis.NinqRecoveryStore={archive:async()=>{throw Error('readback mismatch')},list:async()=>[]};`);
 await run('migrateRecoveryCopies()');assert.equal(memory.has(run('window.key')),true);assert.equal(run('state.entries.length'),1);assert.match(run(`document.getElementById('backup-operation-status').textContent`),/完了できません/);
});
test('account switch or concurrent source modification prevents recovery source removal',async()=>{
 for(const action of ["activeOwner='other';accountEpoch++;","localStorage.setItem(window.key,'changed');"]) {
   const {run,memory}=app();run(`prepareBackup({entries:[],settings:{}});window.key=saveRecovery('before');globalThis.NinqRecoveryStore={archive:()=>new Promise(resolve=>window.done=resolve),list:async()=>[]};window.work=migrateRecoveryCopies();${action}window.done();`);
   await run('window.work');assert.equal(memory.has(run('window.key')),true);assert.equal(run('state.entries.length'),1);
 }
});
test('double clicks cannot start concurrent recovery migrations',async()=>{
 const {run}=app();run(`prepareBackup({entries:[],settings:{}});saveRecovery('before');window.calls=0;globalThis.NinqRecoveryStore={archive:()=>{window.calls++;return new Promise(resolve=>window.done=resolve)},list:async()=>[]};window.work=migrateRecoveryCopies();`);
 await run('migrateRecoveryCopies()');assert.equal(run('window.calls'),1);run('window.done()');await run('window.work');
});
test('confirmed replacement restores 580 entries and reports local success separately from sync',()=>{
 const {run}=app();run(`state.entries=Array.from({length:562},(_,i)=>({...state.entries[0],id:'old'+i}));prepareBackup({entries:Array.from({length:580},(_,i)=>({...state.entries[0],id:'phone'+i})),settings:{}});confirm=()=>{throw Error('unexpected native dialog')};`);
 assert.equal(run(`commitBackup('replace',{confirmed:true})`),true);assert.equal(run('state.entries.length'),580);
 assert.match(run(`document.getElementById('backup-operation-status').textContent`),/580予定.*クラウド同期の完了とは別/);
 assert.equal(run('loadSyncPending().pending'),true);
});
test('recovery quota failure preserves original state and leaves a persistent explanation',()=>{
 const {run}=app();run(`prepareBackup({entries:[],settings:{}});localStorage.setItem=()=>{throw Error('quota')};`);
 assert.equal(run(`commitBackup('replace',{confirmed:true})`),false);assert.equal(run('state.entries.length'),1);
 assert.match(run(`document.getElementById('backup-operation-status').textContent`),/復旧用コピー.*保存できません/);
 assert.equal(run(`document.getElementById('backup-operation-status').hidden`),false);
});
test('retry after state write failure reuses verified recovery and preserves original until success',()=>{
 const {run,memory}=app();run(`prepareBackup({entries:[],settings:{}});window.originalSet=localStorage.setItem;localStorage.setItem=(k,v)=>{if(k.startsWith('ninq-v2'))throw Error('quota');window.originalSet(k,v)};`);
 assert.equal(run(`commitBackup('replace',{confirmed:true})`),false);assert.equal(run('state.entries.length'),1);
 assert.equal(run(`commitBackup('replace',{confirmed:true})`),false);
 assert.equal([...memory.keys()].filter(k=>k.startsWith('ninq-recovery-')).length,1);
 run(`localStorage.setItem=window.originalSet;`);assert.equal(run(`commitBackup('replace',{confirmed:true})`),true);
});
test('backup review pauses cloud requests',async()=>{
 const {run}=app();run(`activeOwner='A';firebaseUser={uid:'A'};window.calls=0;window.NinqFirebaseCloud={syncState:()=>{window.calls++;throw Error('unexpected')}};prepareBackup({entries:[],settings:{}});`);
 await run('safeSyncCloud()');assert.equal(run('window.calls'),0);
});
test('in-flight generation conflict cannot undo newly restored local state',async()=>{
 const {run}=app();run(`activeOwner='A';firebaseUser={uid:'A'};window.NinqFirebaseCloud={syncState:()=>new Promise(resolve=>window.finish=resolve)};window.work=safeSyncCloud();prepareBackup({entries:[],settings:{}});commitBackup('replace',{confirmed:true});window.generation=state.restoreGeneration;window.finish({conflict:true,payload:{state:normalizeState({entries:[${JSON.stringify(entry('old'))}],settings:{},restoreGeneration:'remote'})}});`);
 await run('window.work');assert.equal(run('state.entries.length'),0);assert.equal(run('state.restoreGeneration'),run('window.generation'));
});
test('pending restore conflict retains restored data and does not claim sync success',async()=>{
 const {run}=app();run(`activeOwner='A';firebaseUser={uid:'A'};state.pendingRestore={base:'initial'};state.restoreGeneration='local';window.NinqFirebaseCloud={syncState:async()=>({conflict:true,payload:{state:{entries:[],settings:{},restoreGeneration:'remote'}}})};`);
 await run('safeSyncCloud()');assert.equal(run('state.entries.length'),1);assert.equal(run('state.restoreGeneration'),'local');assert.equal(run('loadSyncPending().pending'),true);assert.match(run('cloudIssue'),/自動上書きを停止/);
});
function app(initial=[]){
  const memory=new Map(initial),nodes=new Map();
  const el=()=>({value:'',textContent:'',innerHTML:'',dataset:{},style:{removeProperty(){}},classList:{contains:()=>false,add(){},remove(){},toggle(){}},remove(){},appendChild(){},querySelectorAll:()=>[]});
  const localStorage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k),key:i=>[...memory.keys()][i],get length(){return memory.size;}};
  const context=vm.createContext({console,crypto:{randomUUID},TextEncoder,localStorage,navigator:{onLine:true},
    document:{body:el(),getElementById(id){if(!nodes.has(id))nodes.set(id,el());return nodes.get(id);},querySelector:()=>null,querySelectorAll:()=>[],createElement:el,addEventListener(){}},
    window:{scrollTo(){},clearTimeout(){},setTimeout(){},addEventListener(){}},alert(){},confirm:()=>true,FileReader:class{readAsText(text){this.result=text;this.onload();}}});
  for(const path of ['data-core.js','app.js','safety-ui.js'])vm.runInContext(fs.readFileSync(path,'utf8'),context,{filename:path});
  vm.runInContext('renderAll=()=>{};renderSyncScreen=()=>{};renderSaveStatus=()=>{};showSaveFeedback=()=>{};',context);
  const run=code=>vm.runInContext(code,context);
  const startupCount=run('state.entries.length');
  run(`accountReady=true;state=normalizeState({entries:[${JSON.stringify(entry('a'))}],settings:{}});selectedCompany='Test';cursor=fromYmd('2026-09-01');`);
  return {run,memory,context,nodes,startupCount};
}
test('invalid JSON and versions leave data untouched',()=>{
 const {run}=app();run(`saveState();importBackupJson('{}');`);assert.equal(run('state.entries.length'),1);assert.equal(run('pendingBackup'),null);
 for(const value of [{},{app:'Other',entries:[],settings:{}},{version:99,state:{entries:[],settings:{}}},{entries:[entry('a',{date:'2026-02-30'})],settings:{}},{entries:[entry('a',{unitRate:'bad'})],settings:{}}])assert.throws(()=>data.validateBackup(value));
});
test('startup does not write, legacy data survives quota failures',()=>{
 const {run,memory}=app();const raw=JSON.stringify({entries:[entry('a')],settings:{}});memory.set('ninq-v2',raw);run(`localStorage.setItem=()=>{throw Error('quota')};state=loadState();`);
 assert.equal(run('state.entries.length'),1);assert.equal(memory.get('ninq-v2'),raw);assert.equal(run('saveState()'),false);assert.match(run('storageFailure'),/未保存/);
});
test('corrupt storage cannot be overwritten',()=>{
 const {run,memory}=app();memory.set('ninq-v2:guest','{broken');run('state=loadState()');assert.equal(run('saveState()'),false);assert.equal(memory.get('ninq-v2:guest'),'{broken');
});
test('seventh and archived expenses appear in all totals',()=>{
 const {run}=app();run(`state.settings.expenseItems.push({id:'extra',label:'Rental',archived:true});state.entries[0].expenses={extra:3000};`);
 assert.equal(run('calcEntry(state.entries[0]).expenses'),3000);assert.equal(run('invoiceTotals(state.entries).expenseTotal'),3000);assert.equal(run('desktopSheetTotals(state.entries,desktopSheetExpenseColumns()).expenseTotal'),3000);assert.equal(run('invoiceTotals(state.entries).total'),25000);
});
test('expense rename, reorder and retirement keep IDs and amounts',()=>{
 const {run}=app();run(`state.entries[0].expenses={exp1:3000};state.settings.expenseItems[0].label='Rental';state.settings.expenseItems[0].archived=true;state.settings.expenseItems.reverse();`);
 assert.equal(run(`invoiceTotals(state.entries).expenses.find(c=>c.item.id==='exp1').label`),'Rental');assert.equal(run('invoiceTotals(state.entries).expenseTotal'),3000);assert.equal(run(`expenseItems().some(e=>e.id==='exp1')`),false);
});
test('paper stays six expense columns and includes extra detail',()=>{
 const {run}=app();run(`state.settings.expenseItems=Array.from({length:8},(_,i)=>({id:'e'+i,label:'Expense '+i}));state.entries[0].expenses={e7:3000};`);
 const columns=run('NinqData.paperColumns(invoiceTotals(state.entries).expenses)');assert.equal(columns.length,6);assert.equal(columns[5].label,'追加経費');
 const html=run('buildDemenSheet(state.entries,invoiceTotals(state.entries),false)');assert.match(html,/追加経費 明細/);assert.match(html,/Expense 7/);assert.match(html,/3,000/);
});
test('different overtime rates produce consistent individual lines',()=>{
 const {run}=app();run(`state.entries=[normalizeEntry(${JSON.stringify(entry('a',{otHours:1,otRate:2000}))}),normalizeEntry(${JSON.stringify(entry('b',{otHours:1,otRate:3000}))})];`);
 const html=run('buildInvoiceSheet(state.entries,invoiceTotals(state.entries),false)');
 for(const money of ['2,000','3,000'])assert.ok(html.includes(`<td>1</td><td>h</td><td class="right">${money}</td><td class="right">${money}</td>`));
});
test('issued invoice survives tax, bank and source changes plus backup roundtrip',()=>{
 const {run}=app();run(`state.settings.bank='Old Bank';finalizeInvoice();window.original=JSON.stringify(state.invoices[0]);state.settings.taxRate=8;state.settings.bank='New Bank';state.entries=[];`);
 assert.equal(run('state.invoices[0].totals.total'),22000);assert.equal(run('state.invoices[0].snapshot.settings.bank'),'Old Bank');assert.equal(run('renderInvoiceArchive()'),true);assert.equal(run('JSON.stringify(state.invoices[0])===window.original'),true);
 assert.equal(data.validateBackup(JSON.parse(run(`JSON.stringify({app:'NINQ',version:3,state})`))).invoices.length,1);
});
test('revision saves separately and links to the original',()=>{
 const {run}=app();run(`finalizeInvoice();invoiceRevisionDraft={...clone(state.invoices[0]),revises:state.invoices[0].id};invoiceRevisionDraft.totals.total=24000;selectedInvoiceId='';finalizeInvoice();`);
 assert.equal(run('state.invoices.length'),2);assert.equal(run('state.invoices[0].totals.total'),22000);assert.equal(run('state.invoices[1].revises===state.invoices[0].id'),true);
});
test('cancel or failed recovery copy cannot replace records',()=>{
 const {run}=app();run(`pendingBackup=normalizeState({entries:[],settings:{}});pendingBackupOwner=activeOwner;confirm=()=>false;`);assert.equal(run(`commitBackup('replace')`),false);assert.equal(run('state.entries.length'),1);
 run(`confirm=()=>true;localStorage.setItem=()=>{throw Error('quota')};`);assert.equal(run(`commitBackup('replace')`),false);assert.equal(run('state.entries.length'),1);
});
test('restore adds generation, deletion history and a recovery copy',()=>{
 const {run,memory}=app();run(`pendingBackup=normalizeState({entries:[],settings:{}});pendingBackupOwner=activeOwner;`);assert.equal(run(`commitBackup('replace')`),true);assert.equal(run('state.entries.length'),0);assert.equal(run('state.pendingRestore.base'),'initial');assert.notEqual(run('state.restoreGeneration'),'initial');assert.ok([...memory.keys()].some(k=>k.startsWith('ninq-recovery-')));
});
test('account change isolates local records and metadata',()=>{
 const {run,memory}=app();run(`activeOwner='A';firebaseUser={uid:'A'};saveState();saveSyncMeta({lastSyncedAt:'A-only'});activateAccount({uid:'B'});`);
 assert.equal(run('state.entries.length'),0);assert.equal(run('loadSyncMeta().lastSyncedAt'),'');assert.equal(JSON.parse(memory.get('ninq-v2:A')).entries[0].id,'a');assert.equal(JSON.parse(memory.get('ninq-v2:B')).entries.length,0);
});
test('late response from old account cannot change the new account',async()=>{
 const {run}=app();run(`activeOwner='A';firebaseUser={uid:'A'};window.NinqFirebaseCloud={syncState:()=>new Promise(resolve=>window.finish=resolve)};window.work=safeSyncCloud();activeOwner='B';firebaseUser={uid:'B'};accountEpoch++;state=normalizeState(DEFAULT_STATE);window.finish({conflict:false,payload:{state:normalizeState({entries:[${JSON.stringify(entry('private-A'))}],settings:{}})}});`);
 await run('window.work');assert.equal(run('state.entries.length'),0);
});
test('old restore generation is backed up instead of resurrected',async()=>{
 const {run,memory}=app();run(`activeOwner='A';firebaseUser={uid:'A'};window.NinqFirebaseCloud={syncState:async()=>({conflict:true,payload:{state:{entries:[],settings:{},restoreGeneration:'new'}}})};`);await run('safeSyncCloud()');assert.equal(run('state.entries.length'),0);assert.equal(run('state.restoreGeneration'),'new');assert.ok([...memory.keys()].some(k=>k.startsWith('ninq-recovery-')));
});
test('edit during sync stays pending',async()=>{
 const {run}=app();run(`activeOwner='A';firebaseUser={uid:'A'};window.NinqFirebaseCloud={syncState:()=>new Promise(resolve=>window.finish=resolve)};window.work=safeSyncCloud();state.entries.push(normalizeEntry(${JSON.stringify(entry('new'))}));saveState();window.finish({conflict:false,payload:{state:normalizeState(DEFAULT_STATE)}});`);await run('window.work');assert.equal(run('state.entries.length'),2);assert.equal(run('loadSyncPending().pending'),true);
});
test('offline changes remain pending',async()=>{
 const {run}=app();run(`activeOwner='A';firebaseUser={uid:'A'};navigator.onLine=false;window.NinqFirebaseCloud={};`);await run('safeSyncCloud()');assert.equal(run('loadSyncPending().pending'),true);assert.equal(run('state.entries.length'),1);
});
test('explicit legacy import only imports once and keeps source',()=>{
 const {run,memory}=app();memory.set('ninq-v2',JSON.stringify({entries:[entry('guest')],settings:{}}));run(`activeOwner='A';firebaseUser={uid:'A'};state=normalizeState(DEFAULT_STATE);importGuestData();importGuestData();`);assert.equal(run('state.entries.length'),1);assert.equal(run('state.migrationIds.length'),1);assert.ok(memory.has('ninq-v2'));
});
test('deletion wins over stale edit',()=>{assert.equal(data.mergeItems([entry('a')],[entry('a',{updatedAt:'2026-09-05T00:00:00Z'})],{a:'2026-09-07T00:00:00Z'}).length,0);});
test('closing date and multi-day contract retain one charge',()=>{
 const {run}=app();run(`state.settings.companyRates=[{id:'co',name:'Test',closingDay:20}];cursor=new Date(2026,8,1);`);assert.equal(run('companyBillingRange(selectedCompany).start'),'2026-08-21');assert.equal(run('companyBillingRange(selectedCompany).end'),'2026-09-20');
 run(`state.entries=[normalizeEntry(${JSON.stringify(entry('a',{date:'2026-09-05',billingType:'contract',rangeGroupId:'g',rangeStart:'2026-09-05',rangeEnd:'2026-09-06',contractAmount:100000}))}),normalizeEntry(${JSON.stringify(entry('b',{billingType:'contract',rangeGroupId:'g',rangeStart:'2026-09-05',rangeEnd:'2026-09-06',contractAmount:100000}))})];`);assert.equal(run('invoiceTotals(state.entries).contract'),100000);
});
function cloud(initial=null){
 let saved=new Map(initial?[['users/A/state/main',initial]]:[]),revision=0,retries=0;
 const format=require('../cloud-format.js');
 const context=vm.createContext({TextEncoder,Date,JSON,window:{NinqData:data,NinqCloudFormat:format},currentUser:{uid:'A'},db:{},serverTimestamp:()=>0,doc:(db,...parts)=>parts.join('/'),runTransaction:async(db,fn)=>{
   for(let attempt=0;attempt<5;attempt++){
     const readRevision=revision,read=new Map(saved),writes=new Map();
     const result=await fn({get:async(ref)=>{assert.equal(writes.size,0,'reads precede writes');return {exists:()=>read.has(ref),data:()=>read.get(ref)}},set:(ref,next)=>{writes.set(ref,next);}});
     if(readRevision!==revision){retries++;continue;}
     if(context.denyWrites && writes.size) throw Error('permission-denied');
     if(writes.size){for(const [key,value] of writes)saved.set(key,value);revision++;}return result;
   }
   throw Error('transaction retries exhausted');
 }});
 const source=fs.readFileSync('firebase-sync.js','utf8');vm.runInContext(source.slice(source.indexOf('function stateRef('),source.indexOf('async function signIn('))+source.slice(source.indexOf('async function readState('),source.indexOf('window.NinqFirebaseCloud')),context);
 const get=()=>{const main=saved.get('users/A/state/main');if(!main)return null;if(!main.storageVersion)return main;return {...main,payload:format.unpack(main,Array.from({length:main.partCount||0},(_,i)=>saved.get('users/A/state/part-'+String(i).padStart(4,'0'))))};};
 return {context,write:(payload,expectedGeneration='initial')=>context.syncState(payload,{uid:'A',expectedGeneration,merge:(a,b)=>data.mergeStates(a,b,(a,b)=>({...b,...a}))}),get,retries:()=>retries,documents:()=>saved};
}
test('cloud migrates more than 800 KB atomically and retains the legacy document',async()=>{
 const original={payload:{version:3,state:{entries:[entry('old')],settings:{},restoreGeneration:'initial'}},revision:7};
 const c=cloud(original),notes='日本語😀'.repeat(80000);
 await c.write({version:3,state:{entries:[entry('phone',{notes})],settings:{},restoreGeneration:'initial'}});
 assert.equal(c.get().payload.state.entries.find(e=>e.id==='phone').notes,notes);
 assert.equal(c.documents().get('users/A/state/legacy-before-v4'),original);
 const main=c.documents().get('users/A/state/main');assert.equal(main.storageVersion,1);assert.ok(main.partCount>4);
 assert.throws(()=>data.validateBackup(main.payload),/バージョン/);
 const read=await c.context.readState({uid:'A'});assert.equal(read.state.entries.length,2);
 for(const [key,value] of c.documents())if(key.includes('/part-'))assert.ok(Buffer.byteLength(JSON.stringify(value))<800000);
});
test('permission failure during migration leaves every cloud document untouched',async()=>{
 const original={payload:{version:3,state:{entries:[entry('old')],settings:{}}}},c=cloud(original);
 c.context.denyWrites=true;
 await assert.rejects(c.write({version:3,state:{entries:[entry('phone')],settings:{}}}),/permission-denied/);
 assert.equal(c.documents().size,1);assert.equal(c.get(),original);
});
test('missing, mixed-revision and malformed cloud parts fail without overwriting',async()=>{
 for(const corruption of ['missing','revision','count']) {
   const c=cloud();await c.write({version:3,state:{entries:[entry('phone')],settings:{}}});
   if(corruption==='missing')c.documents().delete('users/A/state/part-0000');
   if(corruption==='revision')c.documents().get('users/A/state/part-0000').revision--;
   if(corruption==='count')c.documents().get('users/A/state/main').partCount=99999;
   const before=JSON.stringify([...c.documents()]);
   await assert.rejects(c.write({version:3,state:{entries:[],settings:{}}}));
   assert.equal(JSON.stringify([...c.documents()]),before);
 }
});
test('two large concurrent writers retain both changes and stale parts are ignored after restore',async()=>{
 const c=cloud();await Promise.all(['phone','pc'].map(id=>c.write({version:3,state:{entries:[entry(id,{notes:'日本語😀'.repeat(70000)})],settings:{},restoreGeneration:'initial'}})));
 assert.deepEqual(c.get().payload.state.entries.map(e=>e.id).sort(),['pc','phone']);assert.ok(c.retries()>0);
 const count=c.documents().get('users/A/state/main').partCount;
 await c.write({version:3,state:{entries:[entry('restored')],settings:{},restoreGeneration:'new',pendingRestore:{base:'initial',baseRevision:c.get().payload.revision}}});
 assert.ok(count>c.documents().get('users/A/state/main').partCount);
 assert.deepEqual(c.get().payload.state.entries.map(e=>e.id),['restored']);
 const stale=await c.write({version:3,state:{entries:[entry('stale')],settings:{},restoreGeneration:'initial'}});
 assert.equal(stale.conflict,true);assert.deepEqual(c.get().payload.state.entries.map(e=>e.id),['restored']);
});
test('phone latest 580 entries reach the stale 562-entry PC through the real sync path',async()=>{
 const phone=app(),pc=app(),c=cloud();
 for(const client of [phone,pc]) {
   client.run(`activeOwner='A';firebaseUser={uid:'A'};state.settings.googleSyncEnabled=true;`);
   client.context.window.NinqFirebaseCloud={syncState:(payload,options)=>c.context.syncState(payload,options)};
 }
 pc.run(`state.entries=Array.from({length:562},(_,i)=>({...state.entries[0],id:'entry'+i,notes:'old'}));`);
 await pc.run('safeSyncCloud()');
 phone.run(`state.entries=Array.from({length:580},(_,i)=>({...state.entries[0],id:'entry'+i,date:'2026-10-22',notes:'最新の架空データ'.repeat(100),updatedAt:'2026-10-22T10:00:00Z'}));saveState();`);
 await phone.run('safeSyncCloud()');await pc.run('safeSyncCloud()');
 assert.equal(pc.run('state.entries.length'),580);assert.equal(pc.run('state.entries.every(e=>e.date===\'2026-10-22\')'),true);
 assert.equal(pc.run('loadSyncPending().pending'),false);assert.ok(pc.run('loadSyncMeta().lastSyncedAt'));
 assert.equal(c.get().payload.state.entries.length,580);
 assert.equal(pc.run(`JSON.parse(localStorage.getItem(scopedKey(STORE_KEY))).entries.length`),580);
});
test('sync automatically archives recovery copies when local capacity blocks saving',async()=>{
 const a=app(),c=cloud();a.run(`activeOwner='A';firebaseUser={uid:'A'};saveRecovery('before');window.originalSet=localStorage.setItem;localStorage.setItem=(k,v)=>{if(k.startsWith('ninq-v2')&&Array.from({length:localStorage.length},(_,i)=>localStorage.key(i)).some(k=>k.startsWith('ninq-recovery-')))throw Error('quota');window.originalSet(k,v)};saveState();window.archived=[];globalThis.NinqRecoveryStore={archive:async(k,raw)=>window.archived.push(raw)};`);
 a.context.window.NinqFirebaseCloud={syncState:(payload,options)=>c.context.syncState(payload,options)};
 await a.run('safeSyncCloud()');assert.equal(a.run('window.archived.length'),1);assert.equal(a.run('storageFailure'),'');assert.equal(a.run('loadSyncPending().pending'),false);assert.equal(c.get().payload.state.entries.length,1);
});
test('failed local archive never sends an unsaved local state to cloud',async()=>{
 const a=app();a.run(`activeOwner='A';firebaseUser={uid:'A'};saveRecovery('before');storageFailure='quota';window.calls=0;window.NinqFirebaseCloud={syncState:async()=>{window.calls++}};globalThis.NinqRecoveryStore={archive:async()=>{throw Error('quota')}};`);
 await a.run('safeSyncCloud()');assert.equal(a.run('window.calls'),0);assert.equal(a.run('state.entries.length'),1);assert.equal(a.run('storageFailure'),'quota');
});
test('two cloud writers preserve independent records',async()=>{
 const c=cloud();await Promise.all(['a','b'].map(id=>c.write({version:3,state:{entries:[entry(id)],settings:{},restoreGeneration:'initial'}})));assert.deepEqual(c.get().payload.state.entries.map(e=>e.id).sort(),['a','b']);assert.ok(c.retries()>0);
});
test('cloud restore rejects older generation without writing',async()=>{
 const c=cloud();await c.write({version:3,state:{entries:[entry('a')],settings:{},restoreGeneration:'initial'}});await c.write({version:3,state:{entries:[],settings:{},restoreGeneration:'new',pendingRestore:{base:'initial',baseRevision:c.get().payload.revision}}});const result=await c.write({version:3,state:{entries:[entry('a')],settings:{},restoreGeneration:'initial'}});assert.equal(result.conflict,true);assert.equal(c.get().payload.state.entries.length,0);
});
test('queued PC replacement cannot overwrite newer phone edits in the same generation',async()=>{
 const c=cloud();await c.write({version:3,state:{entries:[entry('old')],settings:{},restoreGeneration:'initial'}});
 const baseRevision=c.get().payload.revision;
 await c.write({version:3,state:{entries:[entry('phone-new')],settings:{},restoreGeneration:'initial'}});
 for(const pendingRestore of [{base:'initial'},{base:'initial',baseRevision}]) {
   const before=JSON.stringify([...c.documents()]);
   const result=await c.write({version:3,state:{entries:[entry('old')],settings:{},restoreGeneration:'pc-restore',pendingRestore}});
   assert.equal(result.restoreConflict,true);assert.equal(JSON.stringify([...c.documents()]),before);
 }
});
test('PC explicitly receives latest cloud without sending its queued restore',async()=>{
 const a=app(),c=cloud();await c.write({version:3,state:{entries:[entry('phone-new')],settings:{},restoreGeneration:'initial'}});
 a.run(`activeOwner='A';firebaseUser={uid:'A'};state.pendingRestore={base:'initial'};state.restoreGeneration='old-pc-restore';`);
 a.context.window.NinqFirebaseCloud={readState:options=>c.context.readState(options)};
 const before=JSON.stringify([...c.documents()]);
 await a.run('previewCloudReceive()');assert.equal(a.run('state.entries[0].id'),'a');
 assert.equal(await a.run('confirmCloudReceive()'),true);assert.equal(a.run('state.entries[0].id'),'phone-new');assert.equal(a.run('state.pendingRestore'),null);
 assert.equal(JSON.stringify([...c.documents()]),before);assert.ok([...a.memory.keys()].some(k=>k.startsWith('ninq-recovery-')));
 assert.equal(a.run('loadSyncMeta().cloudRevision'),c.get().payload.revision);
});
test('cloud receive refuses stale confirmation after local or cloud edits',async()=>{
 for(const changed of ['local','cloud']) {
   const a=app(),c=cloud();await c.write({version:3,state:{entries:[entry('phone')],settings:{}}});
   a.run(`activeOwner='A';firebaseUser={uid:'A'};`);a.context.window.NinqFirebaseCloud={readState:options=>c.context.readState(options)};
   await a.run('previewCloudReceive()');
   if(changed==='local')a.run('state.entries[0].qty=2;saveState();');
   else await c.write({version:3,state:{entries:[entry('new')],settings:{}}});
   assert.equal(await a.run('confirmCloudReceive()'),false);assert.equal(a.run('state.entries[0].id'),'a');
 }
});
test('cloud receive preserves original state if recovery and database storage both fail',async()=>{
 const a=app(),c=cloud();await c.write({version:3,state:{entries:[entry('phone')],settings:{}}});
 a.run(`activeOwner='A';firebaseUser={uid:'A'};`);a.context.window.NinqFirebaseCloud={readState:options=>c.context.readState(options)};
 await a.run('previewCloudReceive()');a.run(`localStorage.setItem=()=>{throw Error('quota')};globalThis.NinqRecoveryStore={archive:async()=>{throw Error('quota')}};`);
 assert.equal(await a.run('confirmCloudReceive()'),false);assert.equal(a.run('state.entries[0].id'),'a');
});
test('cloud rejects oversized payload and mismatched account',async()=>{
 const c=cloud();await assert.rejects(c.write({state:{entries:[],settings:{text:'x'.repeat(6500000)}}}),/上限/);assert.equal(c.get(),null);c.context.currentUser={uid:'B'};await assert.rejects(c.write({state:{entries:[],settings:{}}}),/ログイン/);
});
test('backup add preserves current records and requires confirmation only for replacement',()=>{
 const {run}=app();run(`pendingBackup=normalizeState({entries:[${JSON.stringify(entry('b'))}],settings:{}});pendingBackupOwner=activeOwner;`);assert.equal(run(`commitBackup('add')`),true);assert.equal(run('state.entries.length'),2);assert.equal(run('state.restoreGeneration'),'initial');
});
test('restore started during an in-flight save is not overwritten by its response',async()=>{
 const {run}=app();run(`activeOwner='A';firebaseUser={uid:'A'};window.NinqFirebaseCloud={syncState:()=>new Promise(resolve=>window.finish=resolve)};window.work=safeSyncCloud();state.restoreGeneration='restored-now';state.pendingRestore={base:'initial'};state.entries=[];saveState();window.finish({conflict:false,payload:{state:normalizeState({entries:[${JSON.stringify(entry('a'))}],settings:{}})}});`);await run('window.work');assert.equal(run('state.restoreGeneration'),'restored-now');assert.equal(run('state.entries.length'),0);assert.ok(run('state.pendingRestore'));
});
test('new expense editor creates stable IDs without altering existing IDs',()=>{
 const {run,nodes}=app();run('renderExpenseEditor()');run(`document.getElementById('st-expense-new').value='Rental';addExpenseItem();`);assert.equal(run('state.settings.expenseItems.length'),7);assert.equal(run('state.settings.expenseItems[0].id'),'exp1');assert.notEqual(run('state.settings.expenseItems[6].id'),'exp7');
});
test('CSV exports preserve issued amounts and unknown expense columns',()=>{
 const {run}=app();run(`state.entries[0].expenses={unknown:1000};finalizeInvoice();state.settings.taxRate=8;downloadCsv=(name,rows)=>{window.csv=rows};exportInvoiceCsv();`);assert.equal(run(`window.csv.find(row=>row[0]==='合計')[1]`),23000);run('exportDemenCsv()');assert.equal(run(`window.csv[0].includes('名称未設定の経費')`),true);assert.equal(run('window.csv[1].at(-1)'),21000);
});
test('reusable previous entry clears variable charges and keeps the chosen date',()=>{
 const {run}=app();run(`document.getElementById('f-date').value='2026-10-01';document.getElementById('f-ot-hours').value='2';document.getElementById('f-notes').value='old';reusePreviousEntry();`);assert.equal(run(`document.getElementById('f-date').value`),'2026-10-01');assert.equal(run(`document.getElementById('f-ot-hours').value`),'');assert.equal(run(`document.getElementById('f-notes').value`),'');assert.equal(run(`document.getElementById('f-rate').value`),20000);
});
test('HTML IDs are unique and all local app assets are precached',()=>{
 const html=fs.readFileSync('index.html','utf8'),sw=fs.readFileSync('sw.js','utf8');const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);assert.equal(ids.length,new Set(ids).size);
 for(const match of html.matchAll(/(?:src|href)="([^"#]+\.js\?[^"#]+|styles\.css\?[^"#]+)"/g))assert.ok(sw.includes(match[1]),match[1]);
 assert.ok(!sw.slice(sw.indexOf("'install'"),sw.indexOf("'activate'")).includes('skipWaiting'));
});
test('generate long-name multipage print layout fixtures',()=>{
 const {run}=app();run(`state.settings.name='検証用の長い氏名';state.settings.companyName='株式会社検証用建設設備工事サービス';state.settings.expenseItems=Array.from({length:8},(_,i)=>({id:'e'+i,label:'経費項目'+(i+1)}));state.entries=Array.from({length:36},(_,i)=>normalizeEntry({id:'entry'+i,date:'2026-09-'+String(i%28+1).padStart(2,'0'),company:'長い名称を持つ取引先建設設備工事株式会社',site:'長い名称を持つ現場の改修工事その'+i,billingType:'contract',contractAmount:10000+i,expenses:{e7:3000},updatedAt:'2026-09-06T00:00:00Z'}));selectedCompany=state.entries[0].company;cursor=new Date(2026,8,1);`);
 const sheets=run('buildInvoiceSheet(state.entries,invoiceTotals(state.entries),false)+buildDemenSheet(state.entries,invoiceTotals(state.entries),false)');assert.match(sheets,/追加経費 明細/);assert.match(sheets,/経費項目8/);
 const css=fs.readFileSync('styles.css','utf8').replaceAll('@media print','@media screen');fs.mkdirSync('review/print-qa',{recursive:true});
 for(const kind of ['invoice','demen'])fs.writeFileSync(`review/print-qa/${kind}.html`,`<!doctype html><html lang="ja"><meta charset="utf-8"><title>印刷レイアウト検証 ${kind}</title><style>${css}</style><body><div id="sc-inv" class="screen print-active printing-${kind}">${sheets}</div></body></html>`);
});


test('diagnostics identify date, field and negative value without accusatory wording',()=>{
 const p={entries:[entry('bad',{date:'2026-09-08',otRate:-3,otHours:0})],settings:{}};
 assert.throws(()=>data.validateBackup(p),error=>/2026-09-08/.test(error.message)&&/残業単価 = -3/.test(error.message)&&/可能性/.test(error.message)&&!error.message.includes('不正'));
 assert.equal(p.entries[0].otRate,-3);
});
test('diagnostics distinguish text numbers, empty values and expense names',()=>{
 assert.throws(()=>data.validateBackup({entries:[entry('a',{qty:'1',otRate:null,expenses:{x:-2}})],settings:{expenseItems:[{id:'x',label:'交通費'}]}}),error=>/文字形式/.test(error.message)&&/値が空/.test(error.message)&&/交通費/.test(error.message));
});
const oldInvalidCloud=()=>({payload:{version:1,state:{entries:[entry('bad',{date:'2026-09-08',otRate:-3})],settings:{},restoreGeneration:'initial'}}});
test('deleting an invalid legacy cloud entry succeeds before value validation',async()=>{
 const original=oldInvalidCloud(),c=cloud(original);
 await c.write({version:3,state:{entries:[],settings:{},restoreGeneration:'initial',deletedEntryIds:{bad:'2026-09-18T00:00:00Z'}}});
 assert.equal(c.get().payload.state.entries.length,0);assert.equal(original.payload.state.entries[0].otRate,-3);
});
test('correcting invalid cloud data succeeds but stale deletion cannot hide newer data',async()=>{
 const c=cloud(oldInvalidCloud());await c.write({version:3,state:{entries:[entry('bad',{date:'2026-09-08',otRate:0,updatedAt:'2026-09-18T00:00:00Z'})],settings:{},restoreGeneration:'initial'}});assert.equal(c.get().payload.state.entries[0].otRate,0);
 const stale=cloud(oldInvalidCloud());await assert.rejects(stale.write({version:3,state:{entries:[],settings:{},deletedEntryIds:{bad:'2026-09-01T00:00:00Z'},restoreGeneration:'initial'}}),/残業単価 = -3/);
});
test('unresolved cloud error and a different generation cannot be bypassed',async()=>{
 const original=oldInvalidCloud(),c=cloud(original);
 await assert.rejects(c.write({version:3,state:{entries:[],settings:{},restoreGeneration:'initial'}}),/2026-09-08/);assert.equal(c.get(),original);
 original.payload.state.restoreGeneration='elsewhere';
 await assert.rejects(c.write({version:3,state:{entries:[],settings:{},restoreGeneration:'initial',deletedEntryIds:{bad:'2026-09-18T00:00:00Z'}}}),/残業単価/);assert.equal(c.get(),original);
});


test('startup does not load guest records before identity is resolved',()=>{
 const saved=JSON.stringify({entries:[entry('old-guest')],settings:{}});
 const a=app([['ninq-v2',saved]]);assert.equal(a.startupCount,0);
 a.run(`accountReady=false;state=clone(DEFAULT_STATE);`);assert.equal(a.run('saveState()'),false);assert.equal(a.memory.get('ninq-v2'),saved);
 a.memory.set('ninq-v2:A',JSON.stringify({entries:[entry('account')],settings:{}}));
 a.run(`activateAccount({uid:'A'});`);assert.equal(a.run('state.entries[0].id'),'account');assert.equal(a.run('accountReady'),true);assert.equal(a.nodes.get('account-startup').hidden,true);
});
test('confirmed signed-out user loads guest data and dismisses startup gate',()=>{
 const a=app([['ninq-v2',JSON.stringify({entries:[entry('guest')],settings:{}})]]);
 a.run(`accountReady=false;state=clone(DEFAULT_STATE);activateAccount(null);`);
 assert.equal(a.run('state.entries[0].id'),'guest');assert.equal(a.run('accountReady'),true);assert.equal(a.nodes.get('account-startup').hidden,true);
});
test('auth confirmation completed before listeners is replayed including signed-out state',()=>{
 const a=app([['ninq-v2',JSON.stringify({entries:[entry('guest')],settings:{}})]]);
 a.run(`accountReady=false;state=clone(DEFAULT_STATE);window.NinqFirebaseCloud={currentUser:()=>null,authResolved:()=>true};initFirebaseCloudHooks();`);
 assert.equal(a.run('accountReady'),true);assert.equal(a.run('state.entries[0].id'),'guest');
});
test('unknown identity and startup timeout never reveal or overwrite guest data',()=>{
 const a=app();a.run(`accountReady=false;state=clone(DEFAULT_STATE);window.NinqFirebaseCloud={currentUser:()=>null,authResolved:()=>false};initFirebaseCloudHooks();showAccountStartupError();`);
 assert.equal(a.run('accountReady'),false);assert.equal(a.run('state.entries.length'),0);assert.equal(a.memory.size,0);assert.equal(a.nodes.get('account-startup-retry').hidden,false);
 assert.match(a.nodes.get('account-startup-message').textContent,/再読み込み/);
 a.run(`accountReady=true;document.getElementById('account-startup-message').textContent='unchanged';showAccountStartupError();`);assert.equal(a.nodes.get('account-startup-message').textContent,'unchanged');
});

test('zero unknown expenses disappear but individual nonzero amounts never cancel out of columns',()=>{
 assert.equal(data.expenseColumns([],[entry('a',{expenses:{overtime:0}})]).length,0);
 const cols=data.expenseColumns([],[entry('a',{expenses:{unknown:100}}),entry('b',{expenses:{unknown:-100}})]);
 assert.equal(cols.length,1);assert.equal(cols[0].item.id,'unknown');assert.equal(cols[0].label,'名称未設定の経費');
 const {run}=app();run(`state.entries[0].expenses={old:1200,overtime:0};`);assert.equal(run(`nameUnknownExpense('old','駐車場')`),true);
 assert.equal(run('state.entries[0].expenses.old'),1200);assert.equal(run(`state.settings.expenseItems.find(x=>x.id==='old').label`),'駐車場');
});
test('negative archived value is a contextual warning, new invalid copies are blocked',()=>{
 const {run}=app();run(`finalizeInvoice();state.invoices[0].snapshot.entries[0].otRate=-3;`);
 const saved=JSON.parse(run('JSON.stringify(state)'));assert.doesNotThrow(()=>data.validateBackup(saved));
 const issues=data.diagnostics(saved);assert.equal(issues.length,1);assert.equal(issues[0].kind,'invoice');assert.equal(issues[0].id,saved.invoices[0].id);
 assert.match(issues[0].message,/保存/);assert.equal(saved.invoices[0].snapshot.entries[0].otRate,-3);
 saved.invoices[0].snapshot.entries[0].otRate='bad';assert.throws(()=>data.validateBackup(saved),/保存した請求書の控え/);
 run(`state.entries[0].otRate=-3;selectedInvoiceId='';finalizeInvoice();`);assert.equal(run('state.invoices.length'),1);
});
test('archived negative values no longer block cloud synchronization',async()=>{
 const {run}=app();run(`finalizeInvoice();state.invoices[0].snapshot.entries[0].otRate=-3;`);
 const s=JSON.parse(run('JSON.stringify(state)')),c=cloud({payload:{version:3,state:s}});
 await c.write({version:3,state:{...s,entries:[entry('a',{otRate:0,updatedAt:'2026-09-29T00:00:00Z'})]}});
 assert.equal(c.get().payload.state.entries[0].otRate,0);assert.equal(c.get().payload.state.invoices[0].snapshot.entries[0].otRate,-3);
});
test('duplicate clicks reuse the saved copy, changed revision stays distinct',()=>{
 const {run}=app();run(`finalizeInvoice();selectedInvoiceId='';finalizeInvoice();`);assert.equal(run('state.invoices.length'),1);
 run(`state.entries[0].qty=2;finalizeInvoice();`);assert.equal(run('state.invoices.length'),2);
});
test('copy deletion cancellation, recovery failure and write failure preserve copies and entries',()=>{
 const {run,memory}=app();run(`finalizeInvoice();window.id=state.invoices[0].id;confirm=()=>false;`);assert.equal(run('deleteInvoice(window.id)'),false);
 run(`confirm=()=>true;window.originalSet=localStorage.setItem;localStorage.setItem=()=>{throw Error('quota')};`);assert.equal(run('deleteInvoice(window.id)'),false);assert.equal(run('state.invoices.length'),1);
 run(`localStorage.setItem=(k,v)=>{if(k.startsWith('ninq-v2'))throw Error('quota');window.originalSet(k,v)};`);assert.equal(run('deleteInvoice(window.id)'),false);assert.equal(run('state.invoices.length'),1);
 run(`localStorage.setItem=window.originalSet;`);assert.equal(run('deleteInvoice(window.id)'),true);assert.equal(run('state.invoices.length'),0);assert.equal(run('state.entries.length'),1);assert.ok(run('state.deletedInvoiceIds[window.id]'));assert.ok([...memory.keys()].some(k=>k.startsWith('ninq-recovery-')));
});
test('deleted copies stay deleted across concurrent cloud writers and normal backup add',async()=>{
 const {run}=app();run(`finalizeInvoice();window.before=clone(state);window.id=state.invoices[0].id;deleteInvoice(window.id);`);
 const before=JSON.parse(run('JSON.stringify(window.before)')),after=JSON.parse(run('JSON.stringify(state)')),c=cloud({payload:{version:3,state:before}});
 await Promise.all([c.write({version:3,state:after}),c.write({version:3,state:before})]);assert.equal(c.get().payload.state.invoices.length,0);assert.ok(c.get().payload.state.deletedInvoiceIds[before.invoices[0].id]);
 run(`pendingBackup=window.before;pendingBackupOwner=activeOwner;commitBackup('add');`);assert.equal(run('state.invoices.length'),0);
 run(`pendingBackup=window.before;pendingBackupOwner=activeOwner;commitBackup('replace');`);assert.equal(run('state.invoices.length'),1);assert.equal(run('state.deletedInvoiceIds[window.id]'),undefined);
 assert.equal(data.validateBackup(JSON.parse(run('JSON.stringify(state)'))).invoices.length,1);
});
test('deleting original leaves revision and replacement restores delete absent copies',()=>{
 const {run}=app();run(`finalizeInvoice();window.id=state.invoices[0].id;invoiceRevisionDraft={...clone(state.invoices[0]),revises:window.id};invoiceRevisionDraft.totals.total=24000;finalizeInvoice();deleteInvoice(window.id);`);
 assert.equal(run('state.invoices.length'),1);assert.equal(run('state.invoices[0].revises'),run('window.id'));
 run(`selectedInvoiceId=state.invoices[0].id;renderInvoiceArchive();`);assert.match(run(`document.getElementById('inv-body').innerHTML`),/元の控えは削除/);
 run(`window.revision=state.invoices[0].id;pendingBackup=normalizeState({entries:[],settings:{}});pendingBackupOwner=activeOwner;commitBackup('replace');`);assert.ok(run('state.deletedInvoiceIds[window.revision]'));
});
test('local diagnostics clear after correction without claiming a successful sync',()=>{
 const a=app();vm.runInContext(fs.readFileSync('safety-ui.js','utf8').match(/function renderSaveStatus\(\) \{[\s\S]*?\n\}/)[0],a.context);
 a.run(`state.entries[0].otRate=-3;cloudIssue='古い入力エラー';cloudIssueWasLocal=true;saveSyncPending(true,'retry');renderSaveStatus();`);
 assert.match(a.nodes.get('data-diagnostics').innerHTML,/予定を開く/);
 a.run(`state.entries[0].otRate=0;renderSaveStatus();`);assert.equal(a.nodes.get('data-diagnostics').innerHTML,'');assert.match(a.nodes.get('home-storage-status').textContent,/未送信/);
});
test('chosen invoice date drives preview, saved copy and CSV without changing billing period',()=>{
 const {run}=app();run(`renderInvoiceScreen=()=>{};`);
 assert.equal(run(`setInvoiceDate('2026-10-05')`),true);
 assert.match(run(`buildInvoiceSheet(state.entries,invoiceTotals(state.entries),false)`),/2026年10月5日/);
 run(`finalizeInvoice();window.original=JSON.stringify(state.invoices[0]);`);
 assert.equal(run('state.invoices[0].invoiceDate'),'2026-10-05');assert.equal(run('state.invoices[0].period.end'),'2026-09-30');
 run(`downloadCsv=(name,rows)=>window.csv=rows;exportInvoiceCsv();`);assert.equal(run(`window.csv.find(row=>row[0]==='請求書の日付')[1]`),'2026-10-05');
 assert.equal(run(`setInvoiceDate('2026-10-06')`),false);assert.equal(run('JSON.stringify(state.invoices[0])===window.original'),true);
 const restored=data.validateBackup(JSON.parse(run('JSON.stringify(state)')));assert.equal(restored.invoices[0].invoiceDate,'2026-10-05');
});
test('invoice dates are isolated by company and period; invalid input leaves chosen date intact',()=>{
 const {run}=app();run(`renderInvoiceScreen=()=>{};setInvoiceDate('2026-10-05');`);
 assert.equal(run(`setInvoiceDate('2026-02-30')`),false);assert.equal(run(`setInvoiceDate('')`),false);assert.equal(run('invoiceDateValue()'),'2026-10-05');
 run(`selectedCompany='Other';`);assert.equal(run('invoiceDateValue()'),'2026-09-30');
 run(`selectedCompany='Test';cursor=fromYmd('2026-10-01');`);assert.equal(run('invoiceDateValue()'),'2026-10-31');
 run(`cursor=fromYmd('2026-09-01');`);assert.equal(run('invoiceDateValue()'),'2026-10-05');
});
test('legacy copies retain their former displayed date and revisions preserve date until changed',()=>{
 const {run}=app();run(`renderInvoiceScreen=()=>{};finalizeInvoice();delete state.invoices[0].invoiceDate;state.invoices[0].issuedAt='2026-10-05T00:00:00Z';window.original=clone(state.invoices[0]);`);
 assert.equal(run('withInvoice(state.invoices[0],()=>invoiceDateValue())'),'2026-10-05');
 run(`invoiceRevisionDraft={...clone(window.original),invoiceDate:invoiceDateValue(window.original),id:'',issuedAt:'',revises:window.original.id};selectedInvoiceId='';setInvoiceDate('2026-10-10');finalizeInvoice();`);
 assert.equal(run('state.invoices[1].invoiceDate'),'2026-10-10');assert.equal(run('state.invoices[0].invoiceDate'),undefined);
 const s=JSON.parse(run('JSON.stringify(state)'));s.invoices[1].invoiceDate='2026-02-30';assert.throws(()=>data.validateBackup(s),/請求書の日付/);
});
test('distinct invoice dates are not deduplicated and survive cloud merge',async()=>{
 const {run}=app();run(`renderInvoiceScreen=()=>{};setInvoiceDate('2026-10-05');finalizeInvoice();selectedInvoiceId='';setInvoiceDate('2026-10-06');finalizeInvoice();`);
 assert.equal(run('state.invoices.length'),2);
 const s=JSON.parse(run('JSON.stringify(state)')),c=cloud();await c.write({version:3,state:s});
 const result=await c.write({version:3,state:{entries:[],settings:{},invoices:[]}});
 assert.deepEqual(Array.from(result.payload.state.invoices,i=>i.invoiceDate).sort(),['2026-10-05','2026-10-06']);
});

test('PDF filenames use company and target month with safe characters',()=>{
 const {run}=app();
 run("selectedCompany='稲野辺木工所';cursor=new Date(2026,6,1);selectedInvoiceId='';invoiceRevisionDraft=null;");
 assert.equal(run("reportFileBase('請求書')"),'稲野辺木工所2026年7月請求書');
 assert.equal(run("reportFileBase('出面表')"),'稲野辺木工所2026年7月出面表');
 run("selectedCompany='A/B:社'");
 assert.equal(run("reportFileBase('請求書')"),'A_B_社2026年7月請求書');
});

test('saving with an old Calendar auto-sync preference never requests Google Calendar authorization',()=>{
 const {run}=app();
 run(`state.settings.googleCalendarAutoSync=true;window.calendarAuthCalls=0;getCalendarToken=async()=>{window.calendarAuthCalls++;return 'mock-token';};
 window.timers=[];window.setTimeout=(callback)=>window.timers.push(callback);`);
 assert.equal(run('saveState()'),true);
 assert.equal(run(`state.entries[0].updatedAt='2026-09-07T00:00:00Z';saveState()`),true);
 run('for (const callback of window.timers) callback()');
 assert.equal(run('window.calendarAuthCalls'),0);
 assert.doesNotMatch(fs.readFileSync('index.html','utf8'),/id="google-calendar-auto-sync"/);
});

test('calendar button dispatches only on request and does not silently use legacy authorization',async()=>{
 const {run}=app();
 run('window.calls=0;window.NinqCalendar={sync(){window.calls++;return true;}};');
 assert.equal(run('window.calls'),0);
 assert.equal(await run('exportRangeCalendarIcs()'),true);
 assert.equal(run('window.calls'),1);
 assert.match(fs.readFileSync('app.js','utf8'),/getElementById\('google-export-range-btn'\)\?\.addEventListener\('click', exportRangeCalendarIcs\)/);
});

test('calendar shows company alias and site even in a single cell',()=>{
  const {run,context}=app();
  vm.runInContext(fs.readFileSync('calendar-connections.js','utf8'),context);
  const html=run(`
    const grid=document.getElementById('cal-grid');
    grid.parentElement={};grid.children=Array.from({length:50},()=>({classList:{add(){}}}));
    renderSummary=()=>{};
    state.settings.companyRates=[{name:'有',sheetName:'有明建設',officialName:'株式会社有明建設'}];
    state.entries=['01','02','04','05','06','07'].map(day=>normalizeEntry({
      date:'2026-09-'+day,company:'有明建設',site:day==='01'?'田中邸':day==='02'?'A & B':day==='04'?'':'新宿',
      billingType:day==='02'?'contract':'labor'
    }));
    window.renderCalendar();grid.innerHTML;
  `);
  assert.match(html,/class="cal-company">有<\/span><span class="cal-slash">\/<\/span><span class="cal-site">田中邸<\/span>/);
  assert.match(html,/class="cal-contract">請<\/b>.*class="cal-site">A &amp; B<\/span>/);
  assert.match(html,/title="有" aria-label="有"[^>]*><span>有<\/span>/);
  assert.match(html,/--span:2;--bridge:1"><span>有 \/ 新宿<\/span>/);
  assert.match(html,/data-date="2026-09-07".*?class="cal-site">新宿<\/span>/);
});
test('worker, payment and difference are one section before overtime',()=>{
  const {run}=app();
  const html=run(`
    renderRangeExclusions=()=>{};
    openModal('sub');
    document.getElementById('modal-body').innerHTML;
  `);
  const section=html.match(/<section [^>]*id="sub-pay-wrap"[\s\S]*?<\/section>/);
  assert.ok(section && section.index<html.indexOf('<summary>残業</summary>'));
  assert.match(section[0],/外注職人への支払い[\s\S]+id="f-worker"[\s\S]+id="f-payment-amount"[\s\S]+id="sub-diff-preview"/);
  assert.doesNotMatch(section[0],/f-ot-hours|f-ot-rate/);
  assert.equal(run(`
    document.querySelector=sel=>sel.includes('data-entry-type')?{dataset:{entryType:'sub'}}:null;
    document.getElementById('f-qty').value='1';document.getElementById('f-rate').value='35000';
    document.getElementById('f-payment-amount').value='27000';updateSubcontractDiff();
    document.getElementById('sub-diff-preview').value;
  `),'¥8,000');
});

test('entry backdrop clicks and drag releases keep add/edit open until explicit cancellation',()=>{
  const {run,context}=app();
  const doc=context.document, get=doc.getElementById.bind(doc);
  const listeners=new Map();
  doc.getElementById=id=>{
    const element=get(id);
    element.addEventListener=(type,fn)=>{ if(type==='click')listeners.set(id,fn); };
    return element;
  };
  doc.addEventListener=(type,fn)=>{ if(type==='click')listeners.set('document',fn); };
  let open=false;
  get('modal-bg').classList={add(){open=true},remove(){open=false}};
  run('renderRangeExclusions=()=>{};bindEvents()');
  const click=id=>{
    const target={id,closest:()=>null,matches:sel=>sel==='#'+id};
    listeners.get(id)?.({target});
    listeners.get('document')({target});
  };
  for(const id of [null,'a']){
    run("openModal('self',"+JSON.stringify(id)+")");
    get('f-site').value='コピー中の現場名';
    click('modal-bg');
    assert.equal(open,true);
    assert.equal(run('editingId'),id);
    assert.equal(get('f-site').value,'コピー中の現場名');
    click('cancel-entry-btn');
    assert.equal(open,false);
  }
});

test('overlay backgrounds keep dialogs open and explicit controls still dismiss them',()=>{
  const {run,context}=app();
  const doc=context.document, get=doc.getElementById.bind(doc);
  const listeners=[];
  doc.getElementById=id=>Object.assign(get(id),{addEventListener(){}});
  doc.addEventListener=(type,fn)=>{if(type==='click') listeners.push(fn);};
  run('bindEvents()');
  vm.runInContext(fs.readFileSync('navigation-controls.js','utf8'),context);
  for(const [id,button] of [
    ['day-modal-bg','[data-close-day-modal]'],
    ['expense-quick-edit-bg','[data-expense-quick-cancel]'],
    ['date-picker-bg','[data-date-picker-cancel]'],
    ['ninq-menu-scrim','[data-ninq-menu-close]']
  ]){
    let open=true;
    get(id).classList.remove=name=>{if(name==='open') open=false;};
    const click=(targetId,selector)=>{
      const target={id:targetId,closest:s=>s===selector?target:null,matches:s=>s===selector};
      for(const fn of listeners) fn({target,preventDefault(){},stopPropagation(){}});
    };
    click(id,null);
    assert.equal(open,true,id);
    click('',button);
    assert.equal(open,false,button);
  }
});


test('invoice confirmation button clearly describes saving and retains its original action',()=>{
 const {run}=app();run('renderInvoiceScreen()');
 const markup=run("document.getElementById('inv-body').innerHTML");
 assert.match(markup,/data-finalize-invoice>請求書を確定・保存<\/button>/);
});


test('invoice quota failure retries the same invoice after verified recovery archival',async()=>{
 const {run,memory}=app();
 run(`window.key=saveRecovery('before');window.originalSet=localStorage.setItem;window.archived=new Map();globalThis.NinqRecoveryStore={archive:async(k,raw,owner)=>window.archived.set(k,{raw,owner})};localStorage.setItem=(k,v)=>{if(k.startsWith('ninq-v2')&&localStorage.getItem(window.key))throw Error('quota');window.originalSet(k,v)};`);
 const raw=memory.get(run('window.key'));
 await run('finalizeInvoice()');
 assert.equal(run('state.invoices.length'),1);
 assert.equal(run('state.invoices[0].totals.total'),22000);
 assert.equal(run('window.archived.get(window.key).raw'),raw);
 assert.equal(memory.has(run('window.key')),false);
 assert.equal(run('storageFailure'),'');
 assert.equal(JSON.parse(memory.get(run('scopedKey(STORE_KEY)'))).invoices.length,1);
 await run('finalizeInvoice()');assert.equal(run('state.invoices.length'),1);
});
test('invoice archival failure preserves original records and clearly reports unsaved invoice',async()=>{
 const {run,memory}=app();
 run(`window.key=saveRecovery('before');globalThis.NinqRecoveryStore={archive:async()=>{throw Error('archive verification failed')}};localStorage.setItem=()=>{throw Error('quota')};window.messages=[];alert=m=>window.messages.push(m);`);
 const raw=memory.get(run('window.key'));
 await run('finalizeInvoice()');assert.equal(run('state.invoices.length'),0);assert.equal(run('state.entries.length'),1);assert.equal(memory.get(run('window.key')),raw);assert.match(run('window.messages[0]'),/まだ保存されていません/);
});
test('invoice storage retry aborts safely when account or current entries change while archiving',async()=>{
 for(const change of ["activeOwner='other';accountEpoch++;","state.entries[0].qty=2;","localRevision++;","pendingBackup=normalizeState({entries:[],settings:{}});"]){
 const {run}=app();run(`window.key=saveRecovery('before');window.originalSet=localStorage.setItem;globalThis.NinqRecoveryStore={archive:()=>new Promise(r=>window.done=r)};localStorage.setItem=(k,v)=>{if(k.startsWith('ninq-v2')&&localStorage.getItem(window.key))throw Error('quota');window.originalSet(k,v)};window.work=finalizeInvoice();`);
 run(change);run('window.done()');await run('window.work');assert.equal(run('state.invoices.length'),0);
 }
});
test('invoice retry still reports failure if no storage can be freed',async()=>{
 const {run}=app();run(`globalThis.NinqRecoveryStore={archive:async()=>{}};localStorage.setItem=()=>{throw Error('quota')};window.messages=[];alert=m=>window.messages.push(m);`);
 await run('finalizeInvoice()');assert.equal(run('state.invoices.length'),0);assert.equal(run('state.entries.length'),1);assert.match(run('window.messages[0]'),/まだ保存されていません/);
});
test('duplicate clicks during asynchronous invoice retry cannot issue two copies',async()=>{
 const {run}=app();run(`window.key=saveRecovery('before');window.originalSet=localStorage.setItem;window.calls=0;globalThis.NinqRecoveryStore={archive:()=>{window.calls++;return new Promise(r=>window.done=r)}};localStorage.setItem=(k,v)=>{if(k.startsWith('ninq-v2')&&localStorage.getItem(window.key))throw Error('quota');window.originalSet(k,v)};window.work=finalizeInvoice();`);
 await run('finalizeInvoice()');assert.equal(run('window.calls'),1);run('window.done()');await run('window.work');assert.equal(run('state.invoices.length'),1);
});
