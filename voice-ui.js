// The main calendar owns account, persistence, and sync. Dictation creates a draft only.
(() => {
  const mic = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" aria-hidden="true"><rect x="8.5" y="2" width="7" height="13" rx="3.5"/><path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v4m-3 0h6"/></svg>';
  const examples = [
    '今日、田中邸で塗料1万2千円と駐車場800円',
    '今日は軽井沢ホテルで昼1人工、佐藤さんが応援で3万円、高速代往復6,000円、駐車場1,500円、宿泊費8,000円。明日も同じ現場',
    '来週月曜から金曜まで新宿の現場、朝8時から'
  ];
  const launch = document.createElement('button');
  launch.type='button';
  launch.id='voice-open';
  launch.setAttribute('aria-label','音声で予定・経費を入力');
  launch.innerHTML=mic;
  document.getElementById('fab-main').before(launch);
  const dialog=document.createElement('dialog');
  dialog.id='voice-panel';
  dialog.setAttribute('aria-labelledby','voice-title');
  document.body.append(dialog);
  const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
  const esc=x=>escapeHtml(String(x??''));
  const el=key=>dialog.querySelector('#v-'+key);
  const val=key=>el(key)?.value.trim()||'';
  const field=(label,id,value='',spec='')=>`<label>${label}<input id="v-${id}" value="${esc(value)}" ${spec}></label>`;
  const number=(label,id,value,step=1,min=0,max=99999999)=>field(label,id,value,`type="number" inputmode="${step===1?'numeric':'decimal'}" min="${min}" max="${max}" step="${step}" required`);
  const options=(items,sel)=>items.map(([id,name])=>`<option value="${esc(id)}" ${id===sel?'selected':''}>${esc(name)}</option>`).join('');
  let epoch, recognition, draft, text='', revision, items, reviewing=false;
  const today=()=>toYmd(new Date());
  const isCurrent=()=>dialog.open&&accountReady&&epoch===accountEpoch;
  const stop=()=>{
    const prev=recognition; recognition=null;
    if(prev) prev.abort();
  };
  function heading(title) {
    return `<header><h2 id="voice-title">${title}</h2><button type="button" aria-label="閉じる" id="v-close">×</button></header>`;
  }
  function bindClose() { el('close').onclick=()=>dialog.close(); }
  function message(s) { el('status').textContent=s; }
  function compose() {
    reviewing=false;
    dialog.innerHTML=heading('音声入力')+`
      <section class="v-content">
        <button type="button" id="v-mic">${mic}<span>タップして話す</span></button>
        <p id="v-status" role="status"></p>
        <label>話した内容<textarea id="v-text" maxlength="380" rows="4" placeholder="${examples[0]}">${esc(text)}</textarea></label>
        <p class="v-note">キーボードのマイクや手入力も使えます。日付の指定がないときは今日の記録になります。</p>
        <h3>例文を試す</h3>
        ${examples.map((sample,i)=>`<button type="button" class="v-sample" data-example="${i}">${sample}</button>`).join('')}
        <p class="v-note">音声認識にはブラウザのサービスを使います。音声が端末外で処理される場合があります。NINQでは録音を保存しません。</p>
      </section>
      <footer><button id="v-review" class="v-next">内容を確認する</button></footer>`;
    bindClose();
    el('mic').hidden=!Recognition;
    message(Recognition?'話し終えたら、文字を確認してください。':'入力欄をタップし、キーボードのマイクで話してください。');
    const input=el('text');
    function update(){el('review').disabled=!!recognition||!input.value.trim();}
    input.oninput=update;
    dialog.querySelectorAll('[data-example]').forEach(b=>b.onclick=()=>{
      input.value=examples[Number(b.dataset.example)]; update(); input.scrollIntoView({block:'nearest'});
      message('例文を入れました。内容を自由に変更できます。');
    });
    function listening(on) {
      input.readOnly=on;
      el('mic').classList.toggle('v-listening',on);
      el('mic').querySelector('span').textContent=on?'聞き取りを終了':'タップして話す';
      dialog.querySelectorAll('[data-example]').forEach(b=>b.disabled=on);
      update();
    }
    el('mic').onclick=()=>{
      if(recognition){recognition.stop();return;}
      const base=input.value.trim();
      const fallback='キーボードのマイクか手入力をお使いください。';
      let failed=false;
      try {
        const rec=new Recognition();
        recognition=rec; rec.lang='ja-JP'; rec.interimResults=true; rec.continuous=false;
        rec.onresult=e=>{
          if(!isCurrent()||rec!==recognition)return;
          const parts=Array.from(e.results,r=>r[0].transcript);
          input.value=[base,parts.join('')].filter(Boolean).join('、');
        };
        rec.onerror=e=>{
          if(!isCurrent()||rec!==recognition)return;
          failed=true;
          message((e.error==='not-allowed'?'マイクの使用が許可されていません。':'音声を取得できませんでした。')+fallback);
        };
        rec.onend=()=>{
          if(!isCurrent()||rec!==recognition)return;
          recognition=null;listening(false);
          if(!failed)message(input.value.trim()===base?'聞き取れませんでした。'+fallback:'聞き取った内容を修正できます。');
        };
        listening(true); message('聞き取り中…'); rec.start();
      }catch { recognition=null; listening(false); message(fallback); }
    };
    el('review').onclick=()=>{
      if(!isCurrent()||recognition)return;
      text=input.value.trim();
      try {
        if(text.length>380)throw Error('380文字以内で分けて登録してください。');
        draft=NinqVoice.parse(text,today());
        review();
      } catch(err){message(err.message);el('status').scrollIntoView({block:'nearest'});}
    };
    update();
  }
  function review(){
    const d=draft;
    reviewing=true;
    revision=localRevision;
    items=expenseItems();
    const canAppend=d.self&&!d.isSub&&(!d.qty||(!/人工|人区|半日/.test(text)&&d.hours))&&!d.notes&&!d.tomorrow&&(d.costs.length||d.hours);
    const known=[...new Set(state.entries.map(e=>e.site).filter(Boolean))];
    const companyList=companyPresets().map(p=>p.name);
    const places=known.filter(s=>NinqVoice.clean(s)===d.site);
    const site=places.length===1?places[0]:d.site;
    const presets=[...new Set(state.entries.filter(e=>e.site===site&&site).map(e=>e.company).filter(Boolean))];
    const suggestedCompany=presets.length===1?presets[0]:'';
    const shifts=[['day','日勤'],['night','夜勤'],['trip','出張']];
    function choice(cost) {
      const exact=items.find(it=>cost.label===it.label);
      const pattern={'資材代':/材料|資材|工具/,'交通費':/交通|高速/,'駐車場代':/駐車/,'宿泊費':/宿泊/,'ガソリン代':/燃料|ガソリン/}[cost.label];
      return exact?.id||items.find(it=>pattern?.test(it.label))?.id||'';
    }
    dialog.innerHTML=heading('登録内容の確認')+`
      <section class="v-content">
        <p class="v-quote">${esc(text)}</p>
        <div class="v-pair">${field(d.explicit?'日付':'日付（今日を仮設定）','date',d.start,'type="date" required')}
          ${d.start!==d.end?field('終了日','end',d.end,'type="date" required'):`<label>勤務<select id="v-shift">${options(shifts,d.shift)}</select></label>`}</div>
        ${d.start!==d.end?`<label>勤務<select id="v-shift">${options(shifts,d.shift)}</select></label>`:''}
        ${canAppend?'<label>登録先<select id="v-target"></select></label>':''}
        <div id="v-info">
          ${field('現場名','site',site,'list="v-sites" placeholder="現場名を確認" maxlength="90"')}
          <datalist id="v-sites">${options(known.map(x=>[x,x]))}</datalist>
          ${field('取引先','company',suggestedCompany,'list="v-clients" placeholder="未指定" maxlength="90"')}
          <datalist id="v-clients">${options(companyList.map(x=>[x,x]))}</datalist>
          ${d.notes?field('開始時刻（メモに記録）','note',d.notes,'maxlength="100"'):''}
          ${d.self?`<div class="v-pair">${number('本人の人工','qty',d.qty,0.01,0,24)}${number('請求単価（円）','unit',0)}</div>`:''}
        </div>
        ${d.hours?`<div class="v-pair">${number('残業時間','hours',d.hours,0.01,0,24)}${number('残業単価（円）','ot',0)}</div>`:''}
        ${d.costs.length?`<h3>経費 <span id="v-total"></span></h3>`+d.costs.map((cost,i)=>`
          <div class="v-pair"><label>項目<select id="v-exp${i}" required>
          ${options([['','項目を選択'],...items.map(x=>[x.id,x.label])],choice(cost))}
          </select></label>${number('金額（円）','amt'+i,cost.amount,1,1)}</div>`).join(''):''}
        ${d.isSub?`<h3>応援・外注</h3><div class="v-pair">${field('作業者','worker',d.worker,'required maxlength="60"')}${number('支払額（円）','pay',d.pay??'',1,1)}</div>
          <p class="v-note">支払いのみを外注に追加します。元請けへの請求額・人工は０で登録します。</p>`:''}
        ${d.tomorrow?'<label class="v-check"><input type="checkbox" checked id="v-repeat">翌日も同じ現場を予定に追加（人工・金額なし）</label>':''}
        <p class="v-note" id="v-desc"></p>
        ${d.costs.length?'<p class="v-note">取引先の請求書を作るとき、この経費も請求額に含まれます。</p>':''}
        <p class="v-note">元の文と照らし合わせ、日付や金額、聞き漏れがないかをご確認ください。</p>
        <label class="v-check" id="v-duplicate" hidden><input id="v-ack" type="checkbox"><span></span></label>
      </section>
      <footer><p id="v-status" role="alert"></p><div class="v-actions"><button id="v-back">戻る</button><button class="v-next" id="v-save">登録する</button></div></footer>`;
    bindClose();
    el('back').onclick=compose;
    function rates() {
      const preset=companyPresetByName(val('company'));
      if(el('unit'))el('unit').value=preset?rateForPresetShift(preset,val('shift')):0;
      if(el('ot'))el('ot').value=preset?.otRate||0;
    }
    function targetList() {
      if(!canAppend)return;
      el('target').innerHTML=options([['','新しい予定として追加'],...dayEntries(val('date')).filter(e=>e.type==='self'&&e.billingType!=='contract').map(e=>[e.id,'追記 ／ '+[e.company,e.site,shiftLabel(e.shift)].filter(Boolean).join('・')])],'');
    }
    const getTarget=()=>val('target') && state.entries.find(e=>e.id===val('target')&&e.type==='self'&&e.billingType!=='contract'&&e.date===val('date'));
    function update(){
      const target=getTarget();
      el('info').hidden=!!target;
      el('shift').disabled=!!target;
      if(target)el('shift').value=target.shift;
      if(el('total'))el('total').textContent=yen(d.costs.reduce((s,_,i)=>s+Number(val('amt'+i)),0));
      if(target)el('desc').textContent='選んだ予定に加算します。現場・勤務・人工・請求単価は登録済みの内容を維持します。';
      else el('desc').textContent=d.self?(Number(val('qty'))===0?'本人の人工は０です。人工代は発生しません。':'人工代　'+yen(Number(val('qty'))*Number(val('unit')))+' ／ 日'):'';
      el('duplicate').hidden=true; el('ack').checked=false; message('');
    }
    targetList();rates();update();
    dialog.querySelector('.v-content').oninput=e=>{
      if(e.target.id==='v-ack')return;
      if(e.target.id==='v-date')targetList();
      if(['v-target','v-date'].includes(e.target.id)&&!getTarget())el('shift').value=d.shift;
      if(['v-shift','v-company','v-target','v-date'].includes(e.target.id))rates();
      if(e.target.id==='v-target'&&getTarget()&&el('ot')) el('ot').value=getTarget().otRate||0;
      update();
    };
    el('save').onclick=()=>{
      if(!isCurrent()||!reviewing)return;
      if(localRevision!==revision){message('データが更新されました。戻って内容を確認し直してください。');return;}
      for(const field of dialog.querySelectorAll('input,select')){
        if(field.closest('[hidden]')||field.disabled)continue;
        if(!field.reportValidity())return;
      }
      try{
        const target=getTarget();
        if(!target&&!val('site')&&!val('company'))throw Error('現場名か取引先を入力してください。');
        if(d.isSub&&!val('worker'))throw Error('応援の作業者名を確認してください。');
        const start=val('date'), end=val('end')||start;
        if(start>end || end>NinqVoice.add(start,30)||!/^\d{4}-/.test(start))throw Error('開始日から31日以内の期間で指定してください。');
        const dates=dateList(start,end);
        if(!dates.length||dates.length>31)throw Error('日付を確認してください。');
        const costs={};
        for(let i=0;i<d.costs.length;i++){
          const key=val('exp'+i);
          if(!items.some(it=>it.id===key))throw Error('経費の項目を確認してください。');
          costs[key]=(costs[key]||0)+Number(val('amt'+i));
        }
        const now=new Date().toISOString();
        const make=(date,type='self')=>normalizeEntry({date,type,site:val('site'),company:val('company'),shift:val('shift'),qty:0,unitRate:0,createdAt:now,updatedAt:now});
        const additions=[];
        const range=dates.length>1?{rangeGroupId:crypto.randomUUID(),rangeStart:start,rangeEnd:end}:{};
        if(d.self&&!target)for(const date of dates)additions.push({...make(date),...range,
          qty:Number(val('qty')),unitRate:Number(val('unit')),notes:val('note'),expenses:{...costs},otHours:Number(val('hours')),otRate:Number(val('ot'))});
        if(d.isSub)additions.push({...make(start,'sub'),workerName:val('worker'),paymentAmountSet:true,paymentAmount:Number(val('pay'))});
        if(el('repeat')?.checked)additions.push(make(NinqVoice.add(start,1)));
        const next=clone(state);
        if(target){
          const edited=next.entries.find(e=>e.id===target.id);
          for(const key in costs)edited.expenses[key]=num(edited.expenses[key])+costs[key];
          if(d.hours){
            if(edited.otHours && edited.otRate!==Number(val('ot')))throw Error('残業単価が登録済みの単価と異なります。');
            edited.otHours+=Number(val('hours')); edited.otRate=Number(val('ot'));
          }
          edited.updatedAt=now;
        }
        const overlap=additions.some(row=>state.entries.some(e=>e.date===row.date&&e.type===row.type&&
          NinqVoice.clean(e.site)===NinqVoice.clean(row.site)&&e.workerName===row.workerName));
        if((target||overlap)&&(el('duplicate').hidden||!el('ack').checked)){
          el('duplicate').hidden=false;
          el('duplicate').querySelector('span').textContent=target?'登録済みの予定に加算する。二重入力がないことを確認しました。':'同じ日の同じ現場に記録があります。別の予定として追加します。';
          el('duplicate').scrollIntoView({block:'center'});
          message('登録先を確認してチェックしてください。');return;
        }
        next.entries.push(...additions);
        if(!saveState(next))throw Error('端末に保存できません。空き容量と保存権限をご確認ください。');
        state=next;selectedDate=start;cursor=startOfMonth(fromYmd(start));
        reviewing=false; dialog.close();
        renderAll(); scheduleFirebaseAutoSync({reason:'save'});
        showSaveFeedback(target?'予定に追記しました':additions.length+'件を登録しました');
      }catch(error){message(error.message);}
    };
  }
  launch.onclick=()=>{
    if(!accountReady||dialog.open)return;
    stop();
    epoch=accountEpoch;text=''; compose();dialog.showModal();
  };
  dialog.onclose=()=>{if(dialog.open)return;stop();dialog.replaceChildren();draft=null;text='';reviewing=false;};
  window.addEventListener('ninq-firebase-auth',()=>queueMicrotask(()=>{if(dialog.open&&epoch!==accountEpoch)dialog.close();}));
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&recognition)recognition.stop();});
})();
