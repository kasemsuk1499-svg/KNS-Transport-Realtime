import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';

const source=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const extract=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)+1));
const format=vm.runInNewContext(extract('    function formatWeeklyQty(','    function weeklyQtyPerContainerFromMT(')+'\nweeklyOutboundLoadRemark');
const formula=vm.runInNewContext(extract('    const WEEKLY_FLOOR_WARNING_MARKER','    function weeklyOutboundFloorWarningDxf(')+'\nweeklyOutboundFloorWarningFormula');

// Test the emitted Excel expression with the same semantics for the functions it uses.
function matches(remark){
  const expr=formula(5).replace(/\$D5/g,'remark').replace(/<>/g,'!==').replace(/(?<![=!<>])=(?!=)/g,'===');
  const env={
    remark,
    SUBSTITUTE:(s,a,b)=>String(s).split(a).join(b),
    SEARCH:(a,s,start=1)=>{const i=String(s).toLowerCase().indexOf(a.toLowerCase(),start-1);return i<0?NaN:i+1},
    LEN:s=>s.length,
    MID:(s,start,len)=>String(s).slice(start-1,start-1+len),
    N:()=>0,
    ISNUMBER:Number.isFinite,
    ISERROR:Number.isNaN,
    VALUE:s=>{if(!String(s).trim()||!Number.isFinite(Number(s)))throw Error('Excel VALUE error');return Number(s)},
    MOD:(a,b)=>a%b,
    AND:(...args)=>args.every(Boolean),
    IFERROR:x=>x,
    FALSE:false
  };
  try{return !!vm.runInNewContext(expr,env)}catch{return false}
}

test('floor-loading warning is set for partial bags only',()=>{
  for(const remark of ['โหลดเรียงพื้น ตู้ละ 800.5 ถุง','โหลดเรียงพื้น ตู้ละ 1,080.25 ถุง','โหลดเรียง พื้น  ตู้ละ  800.004 ถุง']){
    assert.equal(matches(remark),true,remark);
  }
  for(const remark of ['โหลดเรียงพื้น ตู้ละ 800 ถุง','โหลดเรียงพื้น ตู้ละ 800.00 ถุง','โหลดทั้งพาเลท ตู้ละ 20.5 ถุง','โหลดเรียงพื้น / โหลดทั้งพาเลท ตู้ละ 800.5 ถุง','','หมายเหตุอื่น','โหลดเรียงพื้น ตู้ละ 799/800 ถุง']){
    assert.equal(matches(remark),false,remark);
  }
});

test('small fractional quantities are not hidden by rounding',()=>{
  assert.equal(matches(format('PP',800.004)),true);
  assert.equal(matches(format('PP',799.9998)),true);
  assert.equal(matches(format('PP',800.00000000001)),false);
  assert.equal(matches(format('PP',800)),false);
  assert.equal(matches(format('JB',20.5)),false);
});

test('correcting the remark turns off the warning, and matched template remarks are not overwritten',()=>{
  assert.equal(matches('โหลดเรียงพื้น ตู้ละ 800.5 ถุง'),true);
  assert.equal(matches('โหลดเรียงพื้น ตู้ละ 801 ถุง'),false);
  const updater=extract('    function updateWeeklyOutboundTemplateSheet(','    function updateWeeklyOutboundTemplateWorkbook(');
  assert.match(updater,/if\(!String\(ws\[cellAddr\(existing\.row,3\)\]\?\.v \|\| ''\)\.trim\(\) && item\.remark\) weeklyOutboundSetValue/);
});

test('yellow is a differential fill across Remark only and preserves other cell styles',()=>{
  const helpers=extract('    function weeklyOutboundFloorWarningDxf(','    async function weeklyOutboundApplyRemarkColors(');
  assert.match(helpers,/FFFFFF00/);
  assert.match(helpers,/D\$\{firstRow\}:D\$\{lastRow\}/);
  assert.match(helpers,/WEEKLY_FLOOR_WARNING_MARKER/);
  assert.match(helpers,/root\.insertBefore\(group,after \|\| null\)/);
});

test('new rows from actual web loading also flag an uneven division of total bags by containers',()=>{
  const combine=vm.runInNewContext(extract('    function combineWeeklyOutboundRecords(','    function weeklyOutboundActualFormula(')+'\ncombineWeeklyOutboundRecords',{
    buildWeeklyOutboundPlanDailyRecords:()=>[],
    normalizeWeeklyOutboundProductKey:v=>v,
    normalizePackType:v=>v,
    normalizeOutboundProductDisplay:v=>v,
    weeklyOutboundLoadRemark:format,
    num:v=>Number(v)||0
  });
  const actual=[799,800].map(n=>({date:'2027-01-01',productName:'ST-555',type:'PP',qty:1,qtyPerContainer:n,remark:format('PP',n)}));
  const result=combine(actual,[]);
  assert.equal(result[0].qty,2);
  assert.equal(result[0].remark,'โหลดเรียงพื้น ตู้ละ 799.5 ถุง');
  assert.equal(matches(result[0].remark),true);
});
