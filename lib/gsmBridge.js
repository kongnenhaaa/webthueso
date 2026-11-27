// Shared ToolGSM phone and OTP normalization, adapted from ToolWeb.
export function normalizeVietnamPhone(value) {
    let digits = String(value || '').replace(/\D/g, '');
    if (/^84\d{9,10}$/.test(digits)) digits = `0${digits.slice(2)}`;
    else if (/^[1-9]\d{8,9}$/.test(digits)) digits = `0${digits}`;
    return /^0\d{9,10}$/.test(digits) ? digits : '';
}

export function normalizeSmsDestination(value) {
    const digits = String(value || '').replace(/\D/g, '');
    if (/^\d{3,8}$/.test(digits)) return digits;
    return normalizeVietnamPhone(value);
}

export function extractGsmBridgeOtp(...records) {
    const explicitFields = ['otp', 'code', 'otpCode', 'verificationCode'];
    const textFields = [
        'smsContent',
        'otpContent',
        'receivedSms',
        'receivedMessage',
        'messageText',
        'result'
    ];

    for (const record of records) {
        if (!record || typeof record !== 'object') continue;
        for (const field of explicitFields) {
            const candidate = String(record[field] ?? '').trim();
            if (/^\d{4,8}$/.test(candidate)) return candidate;
        }
    }

    for (const record of records) {
        if (!record || typeof record !== 'object') continue;
        for (const field of textFields) {
            const text = String(record[field] ?? '').trim();
            if (!text) continue;
            if (/^\d{4,8}$/.test(text)) return text;
            const keywordMatch = text.match(
                /(?:otp|m[aã]\s*x[aá]c\s*(?:thực|nhận)|verification\s*code|security\s*code|passcode|\bcode\b)\D{0,48}(\d{4,8})(?!\d)/iu
            );
            if (keywordMatch?.[1]) return keywordMatch[1];
            const sixDigitMatches = text.match(/(?<!\d)\d{6}(?!\d)/g);
            if (sixDigitMatches?.length) return sixDigitMatches[sixDigitMatches.length - 1];
        }
    }
    return '';
}

