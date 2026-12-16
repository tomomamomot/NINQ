// Reconcile only NINQ events in the requested calendar window.
(function(root) {
  const base='https://www.googleapis.com/calendar/v3/calendars/primary/events';
  function bounds(first,last){
    const month=/^(19|20|21)\d\d-(0[1-9]|1[012])$/;
    if(!month.test(first)||!month.test(last)||first>last)throw Error('開始月と終了月を確認してください');
    const [y,m]=last.split('-').map(Number);
    return {start:first+'-01',until:new Date(Date.UTC(y,m,1)).toISOString().slice(0,10)};
  }
  async function digest(s){
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));
    return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
  }
  const props=e=>e.extendedProperties?.private||{};
  const view=e=>JSON.stringify([e.summary,e.description||'',e.start?.date,e.end?.date,e.colorId,props(e).ninqGroup,props(e).ninqKey]);
  async function sync({plan,uid,range,request,automatic,approveRemoval}){
    const {start,until}=bounds(range.first,range.last);
    const owner=(await digest('NINQ/calendar/'+uid)).slice(0,32);
    const query=new URLSearchParams({timeMin:start+'T00:00:00+09:00',timeMax:until+'T00:00:00+09:00',
      maxResults:'2500',privateExtendedProperty:'app=NINQ',
      fields:'nextPageToken,items(id,etag,summary,description,colorId,start,end,extendedProperties,recurrence,attendees,recurringEventId,organizer)'});
    const events=[];
    do{
      const page=await request(base+'?'+query,'GET');
      for(const e of page.items||[]){
        const p=props(e);
        if(!e.id||!e.etag||p.app!=='NINQ'||p.ninqType!=='self'||(p.ninqOwner&&p.ninqOwner!==owner))continue;
        if(e.attendees?.length||e.recurrence||e.recurringEventId||e.organizer?.self===false)e.protected=true;
        if(e.start?.date<until&&e.end?.date>start)events.push(e);
      }
      if(!page.nextPageToken)break;
      query.set('pageToken',page.nextPageToken);
    }while(true);
    const result={created:0,updated:0,removed:0,kept:0};
    const remaining=new Set(events);
    const jobs=plan.items.map(item=>({...item}));
    // Match exact identities before overlaps, even if a multi-day group has split.
    for(const matches of [
      (e,j)=>e.id===j.id||props(e).ninqGroup===props(j.body).ninqGroup&&e.start.date===j.body.start.date,
      (e,j)=>props(e).ninqGroup===props(j.body).ninqGroup,
      (e,j)=>props(e).ninqKey===props(j.body).ninqKey&&e.start.date<j.body.end.date&&e.end.date>j.body.start.date
    ])for(const j of jobs){
      if(j.event)continue;
      const match=[...remaining].find(e=>matches(e,j));
      if(match){j.event=match;remaining.delete(match);}
    }
    for(const {event,body,id,refs} of jobs){
      const p=props(body);
      p.ninqOwner=owner;
      // Only short groups can carry a complete deletion proof within Google's property size limit.
      p.ninqRefs=refs.join(',').length<=1000?refs.join(','):'';
      p.ninqStamp=await digest(view(body));
      if(event){
        const old=props(event);
        if(event.protected||automatic&&((old.ninqStamp&&old.ninqStamp!==await digest(view(event)))||(!old.ninqOwner&&view(event)!==view(body)))){result.kept++;continue;}
        if(view(event)===view(body)&&old.ninqOwner===owner&&old.ninqRefs===p.ninqRefs&&old.ninqStamp===p.ninqStamp)continue;
        await request(base+'/'+encodeURIComponent(event.id),'PATCH',body,event.etag);
        result.updated++;
      }else{
        const unique='ninq'+(await digest(owner+':'+id)).slice(0,40);
        await request(base,'POST',{...body,id:unique});
        result.created++;
      }
    }
    const removals=[];
    const current=new Set(jobs.flatMap(j=>j.refs));
    for(const e of remaining){
      const p=props(e),refs=p.ninqRefs?.split(',')||[];
      const managed=p.ninqOwner===owner&&p.ninqStamp===await digest(view(e));
      const explicit=refs.length&&refs.every(id=>current.has(id)||plan.deleted.has(id));
      if(e.protected||e.start.date<start||e.end.date>until){result.kept++;continue;}
      if(automatic&&(!managed||!explicit)){result.kept++;continue;}
      removals.push(e);
    }
    if(removals.length&&(automatic||await approveRemoval?.(removals.length))){
      for(const e of removals){
        await request(base+'/'+encodeURIComponent(e.id),'DELETE',null,e.etag);
        result.removed++;
      }
    }else result.kept+=removals.length;
    return result;
  }
  function client(token,check=()=>{}){
    return async(url,method,body,etag)=>{
      await check(method);
      const response=await fetch(url,{method,signal:AbortSignal.timeout(25000),
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',...(etag?{'If-Match':etag}:{})},
        body:body?JSON.stringify(body):undefined});
      if(method==='DELETE'&&[404,410].includes(response.status))return {};
      if(!response.ok)throw Object.assign(Error('Googleカレンダーとの同期に失敗しました（'+response.status+'）'),{status:response.status});
      return response.status===204?{}:response.json();
    };
  }
  const api={sync,client,bounds,digest};
  if(typeof module==='object')module.exports=api;else root.NinqCalendarEngine=api;
})(globalThis);
