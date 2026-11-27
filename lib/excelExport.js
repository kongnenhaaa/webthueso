import ExcelJS from 'exceljs';

export const XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const statuses = {
    received: 'Đã nhận', queued: 'Đang chờ máy GSM', running: 'Đang gửi',
    sent: 'Đã gửi · Chờ phản hồi', maybe_sent: 'Có thể đã gửi', done: 'Đã hoàn tất',
    success: 'Đã gửi', otp_received: 'Đã nhận OTP', failed: 'Gửi thất bại',
    timeout: 'Lệnh hết thời gian', cancelled: 'Đã hủy', canceled: 'Đã hủy'
};
const vietnamTime = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});

export function conversationFilename(phone, at = Date.now()) {
    const parts = Object.fromEntries(vietnamTime.formatToParts(at).map(part => [part.type, part.value]));
    return `SMS-${String(phone).replace(/\D/g, '')}-${parts.year}-${parts.month}-${parts.day}.xlsx`;
}

export async function exportConversationXlsx(port) {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'WebThuêSố';
    workbook.title = `Hội thoại SMS ${port.phone}`;
    const sheet = workbook.addWorksheet('Tin nhắn', {
        views: [{ state: 'frozen', ySplit: 1 }],
        pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
    });
    sheet.columns = [
        { header: 'Số điện thoại', key: 'phone', width: 18 },
        { header: 'Thời gian (giờ Việt Nam)', key: 'at', width: 26 },
        { header: 'Chiều', key: 'direction', width: 12 },
        { header: 'Người gửi / nhận', key: 'sender', width: 22 },
        { header: 'Nội dung', key: 'content', width: 72 },
        { header: 'OTP', key: 'otp', width: 16 },
        { header: 'Trạng thái', key: 'status', width: 32 }
    ];
    for (const message of port.messages) {
        // Explicit string values preserve leading zeros and never become formulas.
        const row = sheet.addRow({
            phone: String(port.phone ?? ''), at: vietnamTime.format(Number(message.at)),
            direction: message.direction === 'in' ? 'Nhận' : 'Gửi',
            sender: String(message.sender ?? ''), content: String(message.content ?? ''),
            otp: String(message.otp ?? ''), status: statuses[message.status] || String(message.status || 'Chưa xác định')
        });
        row.font = { name: 'Calibri', size: 11 };
        row.alignment = { vertical: 'top', wrapText: true };
        const lines = String(message.content || '').split(/\r?\n/).reduce((total, line) => total + Math.max(1, Math.ceil(line.length / 68)), 0);
        row.height = Math.max(30, Math.min(409, lines * 16 + 8));
        if (row.number % 2 === 0) row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0F5FB' } };
        if (message.otp) row.getCell('otp').font = { name: 'Consolas', size: 12, bold: true, color: { argb: 'FF215B97' } };
    }
    for (const key of ['phone', 'sender', 'content', 'otp']) sheet.getColumn(key).numFmt = '@';
    const header = sheet.getRow(1);
    header.height = 32;
    header.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF23598C' } };
    header.alignment = { vertical: 'middle', wrapText: true };
    sheet.autoFilter = { from: 'A1', to: `G${sheet.rowCount}` };
    return Buffer.from(await workbook.xlsx.writeBuffer());
}
