import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { exportConversationXlsx, conversationFilename } from '../lib/excelExport.js';

test('Excel export produces a real XLSX and preserves Vietnamese, leading zeros and literal formula-like text', async () => {
    const buffer = await exportConversationXlsx({ phone: '0995672697', messages: [
        { at: Date.UTC(2026, 10, 27, 16, 8, 9), direction: 'in', sender: '0123456789', content: 'Mã xác nhận tiếng Việt\nDòng thứ hai', otp: '001234', status: 'received' },
        { at: Date.UTC(2026, 10, 27, 17, 0, 0), direction: 'out', sender: '8500', content: '=HYPERLINK("https://example.invalid","test")', otp: '', status: 'failed' }
    ] });
    assert.equal(buffer.subarray(0, 2).toString(), 'PK');
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const sheet = workbook.getWorksheet('Tin nhắn');
    assert.equal(sheet.rowCount, 3); assert.equal(sheet.columnCount, 7);
    assert.equal(sheet.getCell('A2').value, '0995672697');
    assert.equal(sheet.getCell('D2').value, '0123456789');
    assert.equal(sheet.getCell('F2').value, '001234'); assert.equal(sheet.getCell('F2').numFmt, '@');
    assert.equal(sheet.getCell('E2').value, 'Mã xác nhận tiếng Việt\nDòng thứ hai');
    assert.equal(sheet.getCell('E3').type, ExcelJS.ValueType.String); assert.equal(sheet.getCell('E3').formula, undefined);
    assert.equal(sheet.getCell('G3').value, 'Gửi thất bại');
    assert.match(sheet.getCell('B2').value, /27\/11\/2026/); assert.match(sheet.getCell('B2').value, /23:08:09/);
    assert.equal(sheet.views[0].state, 'frozen'); assert.equal(sheet.views[0].ySplit, 1);
    assert.equal(sheet.autoFilter, 'A1:G3');
    assert.equal(conversationFilename('0995672697', Date.UTC(2026, 10, 27, 17, 0, 0)), 'SMS-0995672697-2026-11-28.xlsx');
});
