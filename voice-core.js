// Japanese work log dictation. No DOM, persistence or network calls.
const NinqVoice = (() => {
  const digits = '〇一二三四五六七八九';
  const units = {十:10,百:100,千:1000};
  const moneyPattern = /(?:[¥￥]\s*)?([0-9一二三四五六七八九〇零十百千万.]+)円/g;
  const categories = [
    [/駐車|パーキング/, '駐車場代'],
    [/宿泊|ホテル代|宿代|旅館代/, '宿泊費'],
    [/高速|交通|電車|タクシー|新幹線|バス代|ETC/i, '交通費'],
    [/ガソリン|燃料|給油|軽油/, 'ガソリン代'],
    [/材料|資材|塗料|建材|部材|金物|工具|木材|ペンキ|ビス/, '資材代']
  ];
  function amount(s) {
    s = s.replace(/零/g,'0').replace(/[〇一二三四五六七八九]/g,c=>digits.indexOf(c));
    if (/^\d+\.\d+万$/.test(s)) return Math.round(Number(s.slice(0,-1))*10000);
    if (!s || s.includes('.') || s.split('万').length>2) return NaN;
    function group(t) {
      let total=0, value='', prev=10000;
      for (const ch of t) {
        if (/\d/.test(ch)) { value+=ch; continue; }
        if (!units[ch] || units[ch]>=prev) return NaN;
        prev=units[ch]; total+=(value===''?1:Number(value))*prev; value='';
      }
      return Number(value)<prev || prev===10000 ? total+Number(value) : NaN;
    }
    const [a,b]=s.split('万');
    if (b===undefined) return group(a);
    return a && group(b)<10000 ? group(a)*10000+group(b) : NaN;
  }
  const clean = s => s.normalize('NFKC').replace(/\s+/g,'').replace(/(\d),(?=\d{3}(?:\D|$))/g,'$1').replace(/[,。]/g,'、');
  const ymd = d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  function add(date,n) {
    const d = new Date(date+'T12:00:00');
    d.setDate(d.getDate()+n);
    return ymd(d);
  }
  function dates(s,today) {
    let start=today,end=today,explicit=false;
    const range = s.match(/(再来週|来週|今週|先週)の?([月火水木金土日])曜(?:日)?(?:から(?:同じ週の?)?([月火水木金土日])曜(?:日)?まで)?/);
    const exact = s.match(/(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日/);
    if (range) {
      const day=c=>'月火水木金土日'.indexOf(c);
      const monday=add(today,({再来週:14,来週:7,今週:0,先週:-7})[range[1]]-(new Date(today+'T12:00:00').getDay()+6)%7);
      start=add(monday,day(range[2]));
      end=range[3]?add(monday,day(range[3])):start;
      if (end<start) end=add(end,7);
      explicit=true;
    } else if (exact) {
      start=end=[exact[1]||today.slice(0,4),exact[2].padStart(2,'0'),exact[3].padStart(2,'0')].join('-');
      if (add(start,0)!==start) throw Error('日付を確認してください。');
      explicit=true;
    } else {
      const relative=s.match(/一昨日|昨日|きのう|今日|きょう|明後日|あさって|明日|あした/);
      if (relative) {
        start=end=add(today,({一昨日:-2,昨日:-1,きのう:-1,今日:0,きょう:0,明後日:2,あさって:2,明日:1,あした:1})[relative[0]]);
        explicit=true;
      }
    }
    return {start,end,explicit,body:s.replace(range?.[0]||exact?.[0]||/一昨日|昨日|きのう|今日|きょう|明後日|あさって|明日|あした/,'').replace(/^[はも、の]+/,'')};
  }
  function parse(raw,today) {
    const repeat=/(?:、)?(?:明日|あした)も(?:同じ現場|同じ場所)(?:です|でお願いします)?、?$/;
    const input=clean(raw);
    const tomorrow=repeat.test(input);
    const {start,end,explicit,body}=dates(input.replace(repeat,''),today);
    if (/昨日|明日|明後日|今日|きょう|あした|きのう|あさって|来週|曜|[0-9]日(?!勤)|[0-9]月/.test(body) || (tomorrow && (start!==today||end!==today))) {
      throw Error('日付は一度に１つ、または「来週月曜から金曜まで」の形で入力してください。');
    }
    if (/取り消|キャンセル|やめ|行かない|休み|削除|変更|訂正|じゃなく|ではなく|不要|いらない|なしにして/.test(body)) throw Error('新しく登録する内容だけを入力してください。');
    const compactSite=body.match(/^([^、]{0,36}?(?:邸|ホテル|工事|工場|ビル|店舗))(?=塗料|駐車|高速|宿泊|材料|資材|ガソリン|昼|夜|残業|[0-9])/);
    const siteMatch=compactSite||body.match(/^([^、]{1,42}?)(?:の現場|(?:で|にて)(?!す)|[、]|に(?:行く|入る)|(?:の)?(?:日勤|夜勤|昼勤|出張|朝\d)|$)/);
    let site=siteMatch?.[1]||'';
    if (/円|応援|外注|人工|人区|残業|さん|予定|日勤|夜勤|出張|^\d|同じ現場|[朝昼夜午前後]\d|^現場$/.test(site)||categories.some(([re])=>re.test(site))) site='';
    const work=site?body.slice(site.length):body;
    if (/\d、\d|[0-9一二三四五六七八九〇零十百千万]億|[0-9一二三四五六七八九〇零十百千]万(?![0-9一二三四五六七八九〇零十百千]*円)/.test(work)) throw Error('金額は「12,000円」のように、円まで入力してください。');
    const worker=work.match(/(?:応援(?:は|の)?|外注(?:は|の)?|^|、|で|と|人工|円)(?!(?:応援|外注))([^、でと\d]{1,10}?)(?:さん|くん|君|氏)(?:に|は|が|を|へ)?/);
    const isSub=/応援|外注|手間賃/.test(work)||!!worker;
    let pay=null, last=0;
    const costs=[];
    for(const m of work.matchAll(moneyPattern)) {
      const prefix=work.slice(last,m.index);
      const n=amount(m[1]);
      if(!Number.isSafeInteger(n)||n<=0||n>99999999||/(?:[−ー-]|マイナス)$/.test(prefix)) throw Error('金額は正の整数で入力してください。');
      const matches=categories.filter(([re])=>re.test(prefix));
      if (matches.length>1) throw Error('それぞれの経費に金額と「円」を付けてください。');
      const cat=matches[0];
      if(!cat && /応援|外注|手間賃|さん|くん|君/.test(prefix)) {
        if(pay!==null) throw Error('応援の支払いは１人ずつ登録してください。');
        pay=n;
      } else {
        costs.push({label:cat?.[1]||'',amount:n});
      }
      last=m.index+m[0].length;
    }
    if ((work.match(/円/g)||[]).length!==costs.length+Number(pay!==null)) throw Error('金額は「1,200円」のように入力してください。');
    if ((work.match(/(?:さん|くん|君)/g)||[]).length>1) throw Error('応援の支払いは１人ずつ登録してください。');
    const qty=work.match(/(半|[0-9.一二三四五六七八九]+)(?:人工|人区|にんく)/);
    const ot=work.match(/残業(?:が|を|は)?([0-9.一二三四五六七八九十]+)時間(半)?/);
    const time=work.match(/(?:朝|午前|午後|夜)?\d{1,2}(?:時(?!間)(?:半|\d+分)?|:\d\d)(?:から)?/);
    const shift=/夜勤|夜間|夜(?:の)?[0-9一半]人工/.test(work)?'night':/出張/.test(work)?'trip':'day';
    const labor=qty? (qty[1]==='半'?0.5:Number(qty[1])||amount(qty[1])) : (/半日/.test(work)?0.5:0);
    const hours=ot?(Number(ot[1])||amount(ot[1]))+(ot[2]?0.5:0):0;
    if (qty && !(labor>0 && labor<=24) || ot && !(hours>0 && hours<=24)) throw Error('人工または残業時間を確認してください。');
    if (!site&&!isSub&&!costs.length&&!labor&&!hours&&!time&&!/夜勤|日勤|出張/.test(work)) throw Error('現場名や「駐車場800円」のような内容を入れてください。');
    if (!explicit && /^(?:あさって|あす|明後日|今度|今月|来月|来年|週末|[月火水木金土日]曜)/.test(body)) throw Error('日付を「明日」や「12月20日」で指定してください。');
    if(start!==end && (costs.length||isSub||hours)) throw Error('期間指定では予定のみ登録できます。経費・応援・残業は日ごとに入力してください。');
    if(tomorrow&&isSub&&!labor&&!costs.length&&!hours) throw Error('応援の支払いと翌日の予定を別々に入力してください。');
    const self=!!(labor||hours||time||costs.length||tomorrow||!isSub||/日勤|夜勤|出張/.test(work));
    return {start,end,site,shift,qty:labor||(/夜勤|昼勤|日勤|出張/.test(work)?1:0),hours,notes:time?.[0]||'',self,
      tomorrow,worker:worker?.[1]||'',isSub,pay,costs,explicit};
  }
  return {parse,amount,add,clean};
})();
if(typeof module!=='undefined') module.exports=NinqVoice;
