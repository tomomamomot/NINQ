// Trial entry only. The main app and its offline caches keep their existing behavior.
(() => {
  const sync=window.NinqCalendar;
  if(!sync||!window.NinqCalendarEngine||!window.NinqCalendarPlan){
    document.getElementById('cal-progress').textContent='試用版を読み込めませんでした。再読み込みしてください。';
    return;
  }
  const originalSave=saveState,originalActivate=activateAccount,originalRender=renderSyncScreen;
  saveState=function(...args){
    const ok=originalSave(...args);
    if(ok)sync.saved();
    return ok;
  };
  activateAccount=function(user){
    const changed=!accountReady||activeOwner!==(user?.uid||'guest');
    if(changed)sync.reset();
    const result=originalActivate(user);
    if(changed&&accountReady){
      sync.start();
      activeScreen='sync';
      renderAll();
    }
    return result;
  };
  renderSyncScreen=function(){
    originalRender();
    document.getElementById('sync-sub').textContent='Googleカレンダー同期・試用版';
    sync.render();
  };
  exportRangeCalendarIcs=()=>sync.sync();
  // This page uses the same origin as the main app but never installs another worker.
  registerPwa=()=>{};
  window.addEventListener('pageshow',()=>{document.title='NINQ | カレンダー同期の試用版';});
})();
