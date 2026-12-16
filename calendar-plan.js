// Build all-day events from normalized NINQ records on both the client and server.
(function(root){
function build(state,range){
  const {start,until}=(typeof module==='object'?require('./calendar-engine'):root.NinqCalendarEngine).bounds(range.first,range.last);
  const end=new Date(Date.parse(until)-86400000).toISOString().slice(0,10);
  const normalizeCompanyInputName=value=>String(value||'').trim();
  const companyCalendarName=normalizeCompanyInputName;
  const calcEntry=e=>({qty:e.billingType==='contract'?0:qtyValue(e.qty)});
function num(value) { const n = Number(value); return Number.isFinite(n) ? n : 0; }
function qtyValue(value, fallback = 1) { return value === '' || value === null || value === undefined ? fallback : num(value); }
function toYmd(date) { const d = new Date(date); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function fromYmd(ymd) { const [y, m, d] = String(ymd).split('-').map(Number); return new Date(y, m - 1, d); }
function shiftLabel(shift) { return { day: '日勤', night: '夜勤', trip: '出張' }[shift] || '日勤'; }
function typeLabel(type) { return type === 'sub' ? '外注' : '自分'; }
function billingTypeLabel(entry) { return entry?.billingType === 'contract' ? '請負' : '人工'; }
function adjacentYmd(ymd, offset) { const d = fromYmd(ymd); d.setDate(d.getDate() + offset); return toYmd(d); }
function companyEventTitle(entry) {
  const title = [companyCalendarName(entry.company), entry.site].filter(Boolean).join(' / ') || '現場予定';
  return entry.billingType === 'contract' ? `請 / ${title}` : title;
}
function calendarDescription(entry) {
  const calc = calcEntry(entry);
  const lines = [`区分: ${typeLabel(entry.type)} / ${shiftLabel(entry.shift)} / ${billingTypeLabel(entry)}`];
  if (entry.workerName) lines.push(`職人名: ${entry.workerName}`);
  if (entry.company) lines.push(`会社名: ${entry.company}`);
  if (entry.site) lines.push(`現場名: ${entry.site}`);
  if (calc.qty) lines.push(`人工: ${calc.qty}`);
  if (entry.notes) lines.push(`メモ: ${entry.notes}`);
  return lines.join('\n');
}
function calendarExportKey(entry) {
  const company = normalizeCompanyInputName(entry.company);
  const site = String(entry.site || '').trim();
  if (company && site) return [entry.type || 'self', entry.shift || 'day', entry.billingType || 'labor', company, site, entry.workerName || ''].join('\u001f');
  if (entry.rangeGroupId) return `range:${entry.rangeGroupId}`;
  return `single:${entry.id}`;
}
function calendarExportGroups(entries) {
  const byKey = new Map();
  entries.filter((entry) => entry.type === 'self').forEach((entry) => {
    const key = calendarExportKey(entry);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(entry);
  });
  const groups = [];
  byKey.forEach((items) => {
    const sorted = [...items].sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
    let current = null;
    sorted.forEach((entry) => {
      if (!current || adjacentYmd(current.end, 1) !== entry.date) {
        current = { start: entry.date, end: entry.date, entries: [entry] };
        groups.push(current);
        return;
      }
      current.end = entry.date;
      current.entries.push(entry);
    });
  });
  return groups.sort((a, b) => a.start.localeCompare(b.start) || companyEventTitle(a.entries[0]).localeCompare(companyEventTitle(b.entries[0]), 'ja'));
}
function calendarGroupOverlapsRange(group, start, end) {
  return !!group && !!start && !!end && group.start <= end && group.end >= start;
}
function calendarGroupExportSignature(group) {
  return [group.start, group.end, calendarExportKey(group.entries[0]), calendarGroupDescription(group)].join('\u001f');
}
function calendarRangeGroups(start, end) {
  if (!start || !end || end < start) return [];
  const seen = new Set();
  return calendarExportGroups(state.entries).filter((group) => {
    if (!calendarGroupOverlapsRange(group, start, end)) return false;
    const signature = calendarGroupExportSignature(group);
    if (seen.has(signature)) return false;
    seen.add(signature);
    return true;
  });
}
function calendarGroupDescription(group) {
  const base = calendarDescription(group.entries[0]);
  return group.entries.length > 1 ? `${base}\n期間: ${group.start}〜${group.end}` : base;
}
function calendarExportTitle(group) {
  const entry = group.entries[0];
  const title = companyEventTitle(entry);
  return entry.shift === 'night' ? `🌙 ${title}` : title;
}
function calendarExportColor(group) {
  return group.entries[0]?.shift === 'night' ? '#5B4BC4' : '#FFD45A';
}
function calendarExportColorId(group) {
  return group.entries[0]?.shift === 'night' ? '9' : '5';
}
function base32HexHash(text) {
  let hash = 2166136261;
  String(text).split('').forEach((char) => {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619) >>> 0;
  });
  const alphabet = '0123456789abcdefghijklmnopqrstuv';
  let out = '';
  do {
    out = alphabet[hash & 31] + out;
    hash >>>= 5;
  } while (hash);
  return out.padStart(7, '0');
}
function calendarGroupSourceMarker(group) {
  const rangeIds = [...new Set(group.entries.map((entry) => String(entry.rangeGroupId || '').trim()).filter(Boolean))];
  const source = rangeIds.length === 1
    ? `range:${rangeIds[0]}`
    : `entries:${group.entries.map((entry) => entry.id).sort().join('|')}`;
  return `g${base32HexHash(source)}${base32HexHash(source.split('').reverse().join(''))}`;
}
function calendarGroupLogicalMarker(group) {
  const source = calendarExportKey(group.entries[0]);
  return `k${base32HexHash(source)}${base32HexHash(source.split('').reverse().join(''))}`;
}
function calendarEventId(group) {
  const raw = [group.start, group.end, calendarExportKey(group.entries[0]), group.entries.map((entry) => entry.id).join('|')].join('|');
  return `ninq${base32HexHash(raw)}${base32HexHash(raw.split('').reverse().join(''))}`;
}
function calendarEventBody(group) {
  const endDate = fromYmd(group.end); endDate.setDate(endDate.getDate() + 1);
  return {
    summary: calendarExportTitle(group),
    description: calendarGroupDescription(group),
    start: { date: group.start },
    end: { date: toYmd(endDate) },
    colorId: calendarExportColorId(group),
    extendedProperties: { private: {
      app: 'NINQ',
      ninqType: 'self',
      ninqRange: `${group.start}_${group.end}`,
      ninqGroup: calendarGroupSourceMarker(group),
      ninqKey: calendarGroupLogicalMarker(group),
    } },
  };
}

  const ref=id=>base32HexHash(id)+base32HexHash(Array.from(id).reverse().join(''));
  const items=calendarRangeGroups(start,end).map(group=>({
    body:calendarEventBody(group),id:calendarEventId(group),refs:group.entries.map(e=>ref(e.id))
  }));
  return {items,deleted:new Set(Object.keys(state.deletedEntryIds||{}).filter(id=>state.deletedEntryIds[id]).map(ref))};
}
if(typeof module==='object')module.exports=build;else root.NinqCalendarPlan=build;
})(globalThis);
