import worker from './src/index.js';

const model = 'gemini-3.5-flash-lite';
const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent';
const timestamp = '2026-12-10T10:00:00-08:00';
const cases = [
  ['event', 'relative date', 'Prototype review tomorrow from 1:00 PM to 2:00 PM', {Start:'2026-12-11T13:00:00',End:'2026-12-11T14:00:00'}],
  ['event', 'no invented end', 'Design sync tomorrow at 1:00 PM', {Start:'2026-12-11T13:00:00',End:''}],
  ['event', 'date without time', 'Budget review on December 15, 2026', {Start:'',End:''}],
  ['event', 'next weekday', 'Coffee next Saturday from 10 AM to 11 AM', {Start:'2026-12-12T10:00:00',End:'2026-12-12T11:00:00'}],
  ['event', 'midnight boundary', 'System maintenance from 11 PM December 31, 2026 to 1 AM January 1, 2027', {Start:'2026-12-31T23:00:00',End:'2027-01-01T01:00:00'}],
  ['event', 'details preserved', 'Lab tour December 16, 2026 from 2 PM to 3 PM, location Room 42', {Start:'2026-12-16T14:00:00',End:'2026-12-16T15:00:00',Other:/Room 42/i}],
  ['recurrence', 'daily', 'Repeat daily, with no end date', {freq:'DAILY',interval:1}],
  ['recurrence', 'weekly count', 'Repeat every two weeks for four occurrences', {freq:'WEEKLY',interval:2,count:4}],
  ['recurrence', 'monthly until', 'Repeat monthly until March 31, 2027', {freq:'MONTHLY',interval:1,until:/^2027-03-31(?:T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:?\d{2})?)?$/}],
  ['recurrence', 'yearly', 'Repeat every 3 years, with no end date', {freq:'YEARLY',interval:3}],
];
const live = process.argv.includes('--live');
const key = live ? process.env.GEMINI_DEV_KEY : 'synthetic';
if (!key) throw new Error('Missing locally configured dev key');
const originalFetch = globalThis.fetch;
let calls = 0, upstream, failed = 0, passed = 0, fixture;
const eventKeys = ['End','Other','Start','Title','Type'].join(',');
globalThis.fetch = async (target, options) => {
  if (target !== url || calls >= cases.length) throw new Error('Unexpected dispatch');
  calls++;
  if (!live) return Response.json({candidates:[{content:{parts:[{text:JSON.stringify(fixture)}]}}]});
  const response = await originalFetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(30000)});
  upstream = response.status;
  return response;
};
for (const [route, label, input, expected] of cases) {
  upstream = undefined;
  const sample = Object.fromEntries(Object.entries(expected).map(([k,v])=>[k,v instanceof RegExp?(k==='Other'?'Room 42':'2027-03-31'):v]));
  fixture = route==='event' ? {Title:'Synthetic event',Type:'Event',Other:'',...sample} : sample;
  const response = await worker.fetch(new Request('http://localhost/'+route,{
    method:'POST',body:JSON.stringify({input,timestamp}),headers:{'Content-Type':'application/json'}
  }), {API_KEY:key});
  const out = await response.json();
  if (!response.ok) {
    console.log('FAIL '+label+' Worker HTTP '+response.status+(upstream?' upstream HTTP '+upstream:''));
    if (out.upstream) console.log(JSON.stringify(out.upstream));
    failed++;
    if (upstream !== 200) break;
    continue;
  }
  const shape = out && typeof out==='object' && !Array.isArray(out) &&
    response.headers.get('content-type')?.includes('application/json') &&
    (route==='event'
      ? Object.keys(out).sort().join(',')===eventKeys && Object.values(out).every(v=>typeof v==='string') && out.Type==='Event' && out.Title.trim()
      : Object.keys(out).every(k=>['freq','interval','count','until'].includes(k)) &&
        (expected.count!==undefined || out.count===undefined) &&
        (expected.until!==undefined || out.until===undefined || out.until===''));
  const bad = Object.entries(expected).filter(([k,v])=>v instanceof RegExp ? typeof out?.[k]!=='string'||!v.test(out[k]) : out?.[k]!==v).map(([k])=>k);
  if (!shape || bad.length) {
    failed++;
    console.log('FAIL '+label+' ('+[...(shape?[]:['JSON contract']),...bad].join(', ')+')');
  } else {
    passed++;
    console.log('PASS '+label);
  }
}
console.log((live?'Live Gemini calls: ':'Mock dispatches: ')+calls+'; passed '+passed+'/'+cases.length);
if (failed || passed!==cases.length) process.exitCode=1;
