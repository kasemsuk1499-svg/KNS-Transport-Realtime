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
const logic = [
  extract('function num(', 'function fmt('),
  extract('function jsDateFromISO(', 'function monthDays('),
  extract('function weeklyOutboundRevisionDate(', 'function cloneExcelObject(')
].join('\n');
function run(scope, files = [], rows = [], year = 2026) {
  const ctx = vm.createContext({ files, rows, year, scope });
  const r = vm.runInContext(logic + '\nweeklyOutboundUpdatedMonthIndexes(files, rows, year, scope)', ctx);
  return JSON.parse(JSON.stringify(r));
}
function available(scope, records, year = 2026) {
  const ctx = vm.createContext({ scope, records, year });
  return Array.from(vm.runInContext(logic + '\nweeklyOutboundMonthsWithData(scope, records, year)', ctx));
}
const at = (day, hour = 9) => new Date(day + 'T' + String(hour).padStart(2, '0') + ':00:00').getTime();

test('selected month is unlocked on Monday even when a plan was uploaded before the weekly window', () => {
  const result = run('2026-12-21', [{ monthKey: '2026-12', savedAt: at('2026-12-01') }]);
  assert.deepEqual(result.monthIndexes, [11]);
  assert.equal(result.week.endISO, '2026-12-19');
  assert.equal(result.throughISO, '2026-12-21');
});

test('selected month can be re-exported on every day of the week', () => {
  for (let day = 20; day <= 26; day++) {
    assert.deepEqual(run('2026-12-' + day).monthIndexes, [11]);
  }
});

test('new uploads after Saturday can activate another month while preserving the weekly search window', () => {
  const result = run('2026-12-01', [{ monthKey: '2026-11', savedAt: at('2026-12-01') }]);
  assert.deepEqual(result.monthIndexes, [10, 11]);
  assert.equal(result.week.endISO, '2026-11-28');
});

test('unchanged historical months and other years are not unlocked', () => {
  const result = run('2026-12-21', [
    { monthKey: '2026-10', savedAt: at('2026-10-30') },
    { monthKey: '2025-12', savedAt: at('2026-12-21') }
  ], [{ date: '2026-10-20' }]);
  assert.deepEqual(result.monthIndexes, [11]);
});

test('manual historical-month export works without a recent upload', () => {
  assert.deepEqual(run('2026-09-05', [{ monthKey: '2026-09', savedAt: at('2026-12-21') }]).monthIndexes, [8]);
});

test('only scoped months with usable combined records are changed', () => {
  assert.deepEqual(available([9, 10, 11], [
    { date: '2026-10-02', qty: 0 },
    { date: '2026-12-21', qty: 3 },
    { date: '2025-11-18', qty: 2 }
  ]), [11]);
  assert.deepEqual(available([11], [{ date: '2026-11-21', qty: 2 }]), []);
});

test('export passes the selected date captured when the button was pressed and restores the button', async () => {
  const button = { disabled: false, textContent: 'Export Weekly' };
  const captured = [];
  const ctx = vm.createContext({
    currentDate: '2026-12-21', currentPage: 'OUT', OUTBOUND_PAGE: 'OUT',
    $: () => button,
    getStoredWeeklyOutboundMasterTemplateFile: async () => ({ name: 'master.xlsx' }),
    getStoredWeeklyOutboundPlanFilesForYear: async () => [{ name: 'STP.xlsx' }],
    exportWeeklyOutboundExcel: async (...args) => captured.push(args),
    alert: () => assert.fail('unexpected alert'), console
  });
  const handler = extract('async function handleWeeklyOutboundExportClick(', 'async function exportWeeklyInboundExcel(');
  const work = vm.runInContext(handler + '\nhandleWeeklyOutboundExportClick()', ctx);
  assert.equal(button.disabled, true);
  ctx.currentDate = '2026-11-30';
  await work;
  assert.equal(captured[0][2], '2026-12-21');
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, 'Export Weekly');
});

test('database error shows an actionable alert and allows retry', async () => {
  const button = { disabled: false, textContent: 'Export Weekly' };
  const alerts = [];
  const ctx = vm.createContext({
    currentDate: '2026-12-21', currentPage: 'OUT', OUTBOUND_PAGE: 'OUT',
    $: () => button,
    getStoredWeeklyOutboundMasterTemplateFile: async () => { throw new Error('read failed'); },
    getStoredWeeklyOutboundPlanFilesForYear: async () => [],
    exportWeeklyOutboundExcel: async () => assert.fail('must not export failed read'),
    alert: message => alerts.push(message), console: { error() {} }
  });
  const handler = extract('async function handleWeeklyOutboundExportClick(', 'async function exportWeeklyInboundExcel(');
  await vm.runInContext(handler + '\nhandleWeeklyOutboundExportClick()', ctx);
  assert.match(alerts[0], /read failed/);
  assert.equal(button.disabled, false);
});

test('failed Plan file read is not silently treated as an empty plan', async () => {
  const ctx = vm.createContext({
    files: [{ name: 'bad.xlsx' }],
    fileEntryArrayBuffer: async () => null,
    fileEntryName: file => file.name,
    console: { error() {} }
  });
  const fn = extract('async function parseWeeklyOutboundPlanFiles(', 'function weeklyOutboundTemplateYear(');
  await assert.rejects(vm.runInContext(fn + '\nparseWeeklyOutboundPlanFiles(files)', ctx), /bad\.xlsx/);
});

test('Revise header uses the exact export date, not the previous Saturday', () => {
  for (const date of ['2026-12-19', '2026-12-20', '2026-12-21', '2026-12-25', '2026-12-26', '2027-01-01']) {
    assert.equal(vm.runInContext(logic + '\nweeklyOutboundRevisionDate(' + JSON.stringify(date) + ')', vm.createContext({})), date);
  }
});

test('25 Dec goes in a new Revise column; re-export on 25 Dec reuses it without overwriting 19 Dec', () => {
  const toSerial = date => (Date.parse(date + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000;
  const layout = { dateRow: 1, planHeaderRow: 2, qtyStartCol: 6, qtyEndCol: 22 };
  const ws = {
    '1,6': { t:'n', v:toSerial('2026-11-28'), z:'d-mmm-yy' },
    '1,7': { t:'n', v:toSerial('2026-12-04'), z:'d-mmm-yy' },
    '1,8': { t:'n', v:toSerial('2026-12-11'), z:'d-mmm-yy' },
    '1,9': { t:'n', v:toSerial('2026-12-19'), z:'d-mmm-yy' },
    '2,9': { t:'s', v:'Revise 3' }
  };
  const ctx = vm.createContext({
    ws, layout,
    cellAddr: (r,c) => [r,c].join(','),
    XLSX: {SSF:{parse_date_code: value => {
      const date = new Date(Date.UTC(1899,11,30) + value * 86400000);
      return {y:date.getUTCFullYear(),m:date.getUTCMonth()+1,d:date.getUTCDate()};
    }}},
    excelSerialFromDate: date => (Date.UTC(date.getFullYear(),date.getMonth(),date.getDate()) - Date.UTC(1899,11,30)) / 86400000,
    weeklyOutboundSetValue: (sheet,r,c,v,t,style) => sheet[[r,c].join(',')] = {...(style || {}),v,t}
  });
  const code = logic + '\n' +
    extract('function weeklyOutboundCellDateISO(', 'function weeklyOutboundTemplateLayout(') + '\n' +
    extract('function weeklyOutboundTargetRevisionColumn(', 'function weeklyOutboundFindDayBlocks(');
  vm.runInContext(code,ctx);
  for(let i=0;i<2;i++){
    assert.equal(vm.runInContext("weeklyOutboundTargetRevisionColumn(ws, layout, weeklyOutboundRevisionDate('2026-12-25'))",ctx),10);
    assert.equal(ws['1,9'].v,toSerial('2026-12-19'));
    assert.equal(ws['1,10'].v,toSerial('2026-12-25'));
    assert.equal(ws['2,10'].v,'Revise 4');
    assert.equal(ws['1,11'],undefined);
  }
});
