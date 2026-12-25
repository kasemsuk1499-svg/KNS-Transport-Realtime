import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const start = source.indexOf('    function weeklyOutboundRemarkColor(');
const end = source.indexOf('    function weeklyOutboundXmlSetFontColor(', start);
assert.ok(start >= 0 && end > start);
const classifier = vm.runInNewContext(source.slice(start,end) + '\nweeklyOutboundRemarkColor');

test('shipping method text sets red for floor loading and blue for pallet loading', () => {
  assert.equal(classifier('โหลดเรียงพื้น ตู้ละ 800 ถุง'), 'FFFF0000');
  assert.equal(classifier('โหลดทั้งพาเลท ตู้ละ 20 ถุง'), 'FF0000FF');
  assert.equal(classifier('โหลดเรียง พื้น ตู้ละ 720 ถุง'), 'FFFF0000');
  assert.equal(classifier('โหลดทั้งพาเลต'), 'FF0000FF');
});

test('other or ambiguous remarks are not recolored', () => {
  for (const value of ['', null, 'หมายเหตุอื่น', 'โหลดเรียงพื้น / โหลดทั้งพาเลท']) {
    assert.equal(classifier(value), '');
  }
});

test('font color pass is limited to Remark column and runs after template-preservation checks before downloading or saving', () => {
  const recolor = source.slice(source.indexOf('    async function weeklyOutboundApplyRemarkColors('), source.indexOf('    function weeklyOutboundSetValue('));
  assert.match(recolor, /parts\.col !== 'D'/);
  assert.match(recolor, /resolver\.verify\(\)/);
  const startExport=source.indexOf('    async function exportWeeklyOutboundExcel(');
  const exportLogic=source.slice(startExport,source.indexOf('    async function handleWeeklyOutboundExportClick(',startExport));
  const verify=exportLogic.indexOf('await weeklyOutboundAssertColorsPreserved');
  const color=exportLogic.indexOf('await weeklyOutboundApplyRemarkColors');
  const save=exportLogic.indexOf('await persistWeeklyOutboundYearWorking');
  const download=exportLogic.indexOf('downloadArrayBuffer(outputBuffer');
  assert.ok(verify >= 0 && color > verify && save > color && download > color);
});
