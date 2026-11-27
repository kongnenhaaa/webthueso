import { isIP } from 'node:net';

export function requestIp(req, { trustProxy = false, trustCloudflare = false } = {}) {
    const socketIp = req.socket.remoteAddress || '';
    const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(socketIp);
    const cloudflareIp = String(req.headers['cf-connecting-ip'] || '').trim();
    // A local cloudflared connector is the only trusted peer in this mode.
    // Do not use a visitor-supplied X-Forwarded-For prefix for rate limiting.
    if (trustCloudflare && loopback && isIP(cloudflareIp)) return cloudflareIp;
    if (trustProxy && !trustCloudflare) return String(req.headers['x-forwarded-for'] || socketIp).split(',')[0].trim();
    return socketIp;
}
