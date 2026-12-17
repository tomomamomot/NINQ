// Keep the short-lived Google grant in this tab, never in app data or backups.
(() => {
  const $=id=>document.getElementById(id);
  const engine=window.NinqCalendarEngine;
  const scope=GOOGLE_CALENDAR_SCOPE+' openid email';
  const key=()=>scopedKey('ninq-calendar-mode-v1');
  const range=()=>({first:$('google-export-start').value,last:$('google-export-end').value});
  const clientId=()=>$('google-client-id').value.trim()||state.settings.googleClientId;
  let pref={},session=null,epoch=0,busy=false,timer,expiry,dirty=false,last='',cancel=0;
  let notice='',problem=false;
  const online=()=>navigator.onLine!==false;
  const ready=()=>session&&session.client===clientId()&&session.until>Date.now()+60000;
  const auto=()=>!!pref.auto;
  const assertCurrent=n=>{if(n!==epoch||!accountReady)throw Error('ログイン状態が変わりました');};
  function remember(next){
    localStorage.setItem(key(),JSON.stringify(next));pref=next;
  }
  function show(text,error=false){notice=text;problem=error;render();}
  function render(){
    const on=auto();
    $('cal-manual').setAttribute('aria-pressed',String(!on));
    $('cal-auto').setAttribute('aria-pressed',String(on));
    $('cal-manual').disabled=!on;
    $('cal-auto').disabled=busy||on;
    const resume=on&&!ready();
    $('cal-explain').textContent=on
      ?'この端末でアプリを開いている間、保存後に同期します。認証が切れたらカレンダーの「再接続」を押してください。期間の変更は手動で行えます。'
      :'手動は「今すぐ同期」を押したときだけ送信します。自動を選ぶとすぐ同期し、以後は保存時に変更・削除も反映します。';
    for(const id of ['google-export-start','google-export-end'])$(id).disabled=on||busy;
    $('google-export-range-btn').disabled=busy;
    $('google-export-range-btn').textContent=busy?'処理中…':resume?'再接続':'今すぐ同期';
    const msg=$('cal-progress');
    msg.textContent=notice||(resume?'Googleの再接続が必要です。未反映分は再接続後に同期できます。':'');
    msg.dataset.error=problem||resume?'yes':'no';
    $('cal-account').textContent=pref.email||'';
    $('cal-disconnect').hidden=!(pref.sub||on);
    for(const id of ['cal-disconnect','google-client-id','save-google-settings-btn'])$(id).disabled=busy||on&&id!=='cal-disconnect';
    const quick=$('cal-quick');
    quick.hidden=!pref.sub;
    quick.disabled=busy;
    quick.dataset.alert=resume||problem?'yes':'no';
    quick.textContent=busy?'同期中':resume?'再接続':problem?'再試行':on?'自動':'同期';
    quick.title='Googleカレンダー '+(resume?'再接続して同期':'今すぐ同期')+' '+(pref.email||'');
    quick.setAttribute('aria-label',quick.title);
  }
  function reset(){
    epoch++;cancel++;session=null;pref={};last=notice='';busy=dirty=problem=false;
    clearTimeout(timer);clearTimeout(expiry);
    $('google-export-start').value=$('google-export-end').value='';
    render();
  }
  function restoreRange(r){
    if(!r)return;
    engine.bounds(r.first,r.last);
    $('google-export-start').value=r.first;$('google-export-end').value=r.last;
  }
  function start(){
    try{
      const saved=localStorage.getItem(key());
      pref=JSON.parse(saved||'{}')||{};
      // Reuse just the account hint from the trial. Production starts in manual mode.
      if(!saved){
        const trial=JSON.parse(localStorage.getItem(scopedKey('ninq-calendar-preference-v1'))||'{}');
        if(trial?.sub&&trial.client===clientId())remember({sub:trial.sub,email:trial.email,client:trial.client,auto:false});
      }
      if(pref.auto!==true||!pref.sub||!pref.range||pref.client!==clientId())pref.auto=false;
      if(pref.auto)restoreRange(pref.range);
    }catch{pref={};}
    if(pref.sub&&clientId()&&online())loadGoogleIdentity().catch(()=>{});
    render();
  }
  function summary(result){
    return result?'追加 '+result.created+'件 ・ 更新 '+result.updated+'件 ・ 削除 '+result.removed+'件'+(result.kept?' ・ 保留 '+result.kept+'件':''):'';
  }
  function authorize(n){
    const id=clientId();
    if(!id){
      const settings=document.querySelector('.calendar-auth-details');
      if(settings)settings.open=true;
      throw Error('Googleカレンダー接続設定でクライアントIDを保存してください。');
    }
    return loadGoogleIdentity().then(()=>new Promise((resolve,reject)=>{
      assertCurrent(n);
      const fail=e=>reject(Error(googleAuthErrorMessage(e,'Googleカレンダー')));
      const auth=window.google.accounts.oauth2;
      const options={client_id:id,scope,include_granted_scopes:false,
        callback:r=>r.error?fail(r):resolve(r),error_callback:fail};
      const known=pref.client===id&&pref.sub;
      if(known)options.login_hint=pref.sub;
      auth.initTokenClient(options).requestAccessToken({prompt:known?'':'select_account'});
    }));
  }
  async function localToken(n,interactive){
    if(ready())return session.value;
    if(!interactive)throw Error('「再接続」を押して未反映分を同期してください。');
    const id=clientId(),r=await authorize(n);
    assertCurrent(n);
    const resp=await fetch('https://openidconnect.googleapis.com/v1/userinfo',{
      headers:{Authorization:'Bearer '+r.access_token},signal:AbortSignal.timeout(15000)});
    if(!resp.ok)throw Error('Googleアカウントを確認できません。');
    const account=await resp.json();
    assertCurrent(n);
    if(!account.sub||!account.email||!account.email_verified||id!==clientId())throw Error('接続先を確認できません。');
    if(pref.sub&&pref.sub!==account.sub)throw Error('前回と異なるGoogleアカウントです。切り替えるには「接続を解除」を押してください。');
    if(!r.scope?.split(' ').includes(GOOGLE_CALENDAR_SCOPE))throw Error('カレンダーへのアクセスを許可してください。');
    remember({...pref,sub:account.sub,email:account.email,client:id});
    session={value:r.access_token,until:Date.now()+Number(r.expires_in)*1000,client:id};
    clearTimeout(expiry);
    expiry=setTimeout(()=>{session=null;if(auto())show('認証期限が切れました。「再接続」を押してください。',true);},Math.max(1,Number(r.expires_in)*1000-60000));
    return session.value;
  }
  async function execute(action){
    if(!accountReady||busy)return;
    const n=epoch,serial=++cancel;
    const background=action==='background';
    if(background&&!auto())return;
    busy=true;dirty=false;clearTimeout(timer);
    if(!background)show('接続を確認中…');
    try{
      if(action==='disconnect'||action==='manual'){
        assertCurrent(n);
        remember(action==='manual'?{...pref,auto:false}:{});
        if(action==='disconnect'){session=null;clearTimeout(expiry);}
        last='';show(action==='manual'?'手動同期に切り替えました。':'接続を解除しました。Googleの予定は残ります。');
        return true;
      }
      if(!online())throw Error('オフラインです。接続が戻ってから同期してください。');
      const r=range();engine.bounds(r.first,r.last);
      const token=await localToken(n,!background);
      assertCurrent(n);
      if(serial!==cancel)return;
      if(!background){saveGoogleSettings({feedback:false,render:false,touch:false});dirty=false;}
      if(storageFailure||storageBlocked||pendingBackup||pendingCloudReceive||state.pendingRestore)throw Error('端末への保存や復元の完了後に同期してください。');
      if(action==='auto')remember({...pref,auto:true,range:r});
      const plan=window.NinqCalendarPlan(state,r);
      const fingerprint=JSON.stringify([r,plan.items,[...plan.deleted].sort()]);
      if(background&&last===fingerprint)return true;
      show('Googleカレンダーに反映中…');
      const check=()=>{
        assertCurrent(n);
        if(pref.auto&&localStorage.getItem(key())!==JSON.stringify(pref))throw Error('設定が変更されました');
        if(serial!==cancel||!ready()||session.value!==token)throw Error('同期を中断しました。再接続してください。');
      };
      const result=await engine.sync({plan,range:r,uid:activeOwner,automatic:auto(),request:engine.client(token,check),
        approveRemoval:count=>{check();return confirm('NINQで変更・削除された予定が'+count+'件あります。Googleカレンダーからも削除しますか？');}});
      check();last=fingerprint;show('同期完了　'+summary(result));return true;
    }catch(e){
      if(n!==epoch||serial!==cancel)return false;
      if(e.status===401||e.status===403)session=null;
      show(e.status===401?'認証が切れました。再接続してください。':e.message||'同期できませんでした。',true);
      return false;
    }finally{
      if(n===epoch&&serial===cancel){busy=false;render();if(dirty)saved();}
    }
  }
  function saved(){
    if(!accountReady||!pref.auto)return;
    if(busy){dirty=true;return;}
    clearTimeout(timer);
    if(!online()||!ready()){show(online()?'再接続後に同期できます。':'オンライン復帰後に同期します。',true);return;}
    const n=epoch;
    timer=setTimeout(()=>{if(n===epoch&&pref.auto)execute('background');},1800);
  }
  $('cal-manual').onclick=()=>{
    if(busy){cancel++;busy=false;dirty=false;}
    execute('manual');
  };
  $('cal-auto').onclick=()=>execute('auto');
  $('cal-disconnect').onclick=()=>execute('disconnect');
  $('cal-quick').onclick=async()=>{
    const n=epoch;
    const success=await execute('sync');
    if(n!==epoch)return;
    if(!success){activeScreen='sync';renderAll();return;}
    const btn=$('cal-quick');
    btn.textContent='完了';
    setTimeout(render,2200);
  };
  window.addEventListener('online',saved);
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState==='visible'&&accountReady&&pref.auto&&!busy){
      if(!ready())show('「再接続」を押すと未反映分を同期します。',true);
      else saved();
    }
  });
  window.addEventListener('storage',e=>{
    if(e.key===key()&&e.newValue!==JSON.stringify(pref)){reset();renderSyncScreen();start();}
  });
  window.NinqCalendar={start,reset,saved,render,sync:()=>execute('sync')};
})();
