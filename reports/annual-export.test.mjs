import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
function extract(start, end) {
  const a = source.indexOf('    ' + start);
  const b = source.indexOf('    ' + end, a + 1);
  assert.ok(a >= 0 && b > a, 'missing source: ' + start);
  return source.slice(a, b);
}

const annualLogic = extract('function weeklyOutboundYearWorkingFileRef(', 'function weeklyOutboundPlanMonthKey(');
const cutoffLogic = extract('function inboundRowsThroughDate(', 'async function exportWeeklyInboundExcel(');

test('Inbound and Balance retain only rows of selected year through selected day', () => {
  const rows = [{date:'2026-12-31'}, {date:'2027-01-01'}, {date:'2027-01-10'}, {date:'2027-01-11'}, {date:'2027-02-01'}, {date:'2028-01-01'}, {}];
  const context = vm.createContext({rows});
  const actual = vm.runInContext(cutoffLogic + '\ninboundRowsThroughDate(rows,"2027-01-10")', context);
  assert.equal(JSON.stringify(actual), JSON.stringify([{date:'2027-01-01'},{date:'2027-01-10'}]));
});

function makeContext({previous=true, working=null}={}) {
  const oldMaster = {year:2026,name:'old.xlsx',data:'OLD',savedAt:1};
  const masters = new Map(previous ? [[2026,oldMaster]] : []);
  const calls = [];
  const ctx = vm.createContext({
    db:{}, ref:(_,path)=>path,
    getStoredWeeklyOutboundMasterTemplateFile: async year => masters.get(year) || null,
    getStoredWeeklyOutboundTemplateEntry: async () => working,
    fileEntryArrayBuffer: async entry => entry.data,
    weeklyOutboundRolloverTemplate: async (data,sourceYear,year) => {calls.push(['rollover',data,sourceYear,year]);return 'NEW BLANK'},
    createBlankWeeklyOutboundYear: year => {calls.push(['built-in',year]);return 'BUILT IN'},
    saveWeeklyOutboundTemplateBuffer: async (year,data,name,options) => {
      assert.equal(options.ifMissing,true); assert.equal(options.autoYearTemplate,true);
      assert.equal(options.asMaster,true);
      calls.push(['save',year,data]);
      if(!masters.has(year)) masters.set(year,{year,data,name,savedAt:2,autoYearTemplate:true,sourceYear:options.sourceYear});
    },
    weeklyOutboundTemplateYear: date => Number(date.slice(0,4)),
    arrayBufferToBase64: buffer => buffer,
    serverTimestamp:()=>0,
    runTransaction: async (_ref,fn) => {
      const result=fn(working);
      if(result===undefined) return {committed:false};
      calls.push(['working',result]);
      working=result;
      return {committed:true};
    }
  });
  vm.runInContext(annualLogic,ctx);
  return {ctx,masters,calls,oldMaster};
}

test('missing new-year template clones previous year once, preserving original master', async () => {
  const {ctx,masters,calls,oldMaster}=makeContext();
  const first = await vm.runInContext('prepareWeeklyOutboundExportTemplate(2027,"2027-01-10")',ctx);
  assert.equal(first.data,'NEW BLANK'); assert.equal(first.sourceYear,2026); assert.equal(first.isWorkingCopy,false);
  assert.equal(masters.get(2026), oldMaster);
  await vm.runInContext('prepareWeeklyOutboundExportTemplate(2027,"2027-01-11")',ctx);
  assert.equal(calls.filter(call=>call[0]==='rollover').length,1);
  assert.equal(calls.filter(call=>call[0]==='save').length,1);
});

test('new year without a prior-year master gets a fresh built-in blank template', async () => {
  const {ctx,calls}=makeContext({previous:false});
  const first=await vm.runInContext('prepareWeeklyOutboundExportTemplate(2027,"2027-01-10")',ctx);
  assert.equal(first.data,'BUILT IN'); assert.equal(first.sourceYear,0); assert.deepEqual(calls[0],['built-in',2027]);
});

test('future exports reuse working copy; historical exports use blank master and never overwrite newer history', async () => {
  const working={name:'working',year:2027,data:'REVISED',masterSavedAt:2,exportDate:'2027-01-20'};
  const {ctx,calls}=makeContext({working});
  const latest=await vm.runInContext('prepareWeeklyOutboundExportTemplate(2027,"2027-01-21")',ctx);
  assert.equal(latest.isWorkingCopy,true);assert.equal(latest.data,'REVISED');
  const past=await vm.runInContext('prepareWeeklyOutboundExportTemplate(2027,"2027-01-10")',ctx);
  assert.equal(past.isWorkingCopy,false);assert.equal(past.data,'NEW BLANK');
  const rejected=await vm.runInContext('persistWeeklyOutboundYearWorking({autoYearTemplate:true,masterSavedAt:2},"2027-01-10","FILE","new.xlsx")',ctx);
  assert.equal(rejected,false);
  assert.equal(calls.filter(c=>c[0]==='working').length,0);
  const saved=await vm.runInContext('persistWeeklyOutboundYearWorking({autoYearTemplate:true,masterSavedAt:2},"2027-01-21","FILE","new.xlsx")',ctx);
  assert.equal(saved,true);
});

test('outbound export can initialize an empty new year without asking for an upload', async () => {
  const button={disabled:false,textContent:'Export Weekly'};
  const calls=[];
  const ctx=vm.createContext({
    currentPage:'OUT',OUTBOUND_PAGE:'OUT',currentDate:'2027-01-10',
    $:()=>button,getStoredWeeklyOutboundMasterTemplateFile:async()=>null,
    getStoredWeeklyOutboundPlanFilesForYear:async()=>[],
    exportWeeklyOutboundExcel:async(...args)=>calls.push(args),
    alert:()=>assert.fail('unexpected alert'), confirm:()=>assert.fail('unexpected confirm'), console
  });
  const handler=extract('async function handleWeeklyOutboundExportClick(', 'function inboundRowsThroughDate(');
  await vm.runInContext(handler+'\nhandleWeeklyOutboundExportClick()',ctx);
  assert.equal(calls.length,1); assert.equal(calls[0][1],null);assert.equal(calls[0][2],'2027-01-10');assert.equal(button.disabled,false);
});
