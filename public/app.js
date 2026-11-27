const $ = id => document.getElementById(id);
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const paths = {
    sim: '<path d="M7 3h7l4 4v14H6V4a1 1 0 0 1 1-1Z"/><rect x="9" y="11" width="6" height="6" rx="1"/><path d="M12 11v6m-3-3h6"/>',
    search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
    copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
    lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
    unlock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 7-2m-3 10v2"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
    shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',
    logout: '<path d="M9 4H4v16h5m5-12 4 4-4 4m-7-4h14"/>',
    settings: '<path d="m9 3-1 3-3 1-1 3 2 2-1 3 2 3 3-1 2 3 3-1 1-3 3-1 1-3-2-2 1-3-2-3-3 1-2-3Z"/><circle cx="12" cy="12" r="3"/>',
    refresh: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6.4 6.4A8 8 0 0 1 20 12M4 12a8 8 0 0 0 13.6 5.6"/>',
    link: '<path d="m10 14 4-4m-6 6-1 1a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0m0 12a4 4 0 0 0 6 0l5-5a4 4 0 0 0-6-6l-1 1" transform="translate(1 0) scale(.92)"/>',
    send: '<path d="m3 3 19 9-19 9 4-9-4-9Zm4 9h15"/>',
    message: '<path d="M21 11a9 9 0 0 1-9 9 10 10 0 0 1-4-.8L3 21l1.8-5A9 9 0 1 1 21 11Z"/><path d="M8 10h8m-8 4h5"/>',
    back: '<path d="m14 6-6 6 6 6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    users: '<circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3m2-16a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 4v3"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    edit: '<path d="m15 4 5 5-11 11H4v-5L15 4Zm-2 2 5 5"/>',
    trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
    close: '<path d="m6 6 12 12M6 18 18 6"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.1"/>',
    bolt: '<path d="m13 2-9 12h7l-1 8 10-12h-7l1-8Z"/>',
    server: '<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.1M7 17.5h.1M12 6.5h5m-5 11h5"/>'
};
const icon = name => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${paths[name] || paths.sim}</svg>`;
const brand = () => `<a class="brand" href="/"><span class="brand-logo">${icon('sim')}</span><span class="brand-name">Web<span>ThuêSố</span></span></a>`;
const initials = name => escape((name || 'S').trim().split(/\s+/).slice(0, 2).map(x => [...x][0]).join('').toUpperCase());
const date = at => at ? new Date(at).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : 'Không giới hạn';
const time = at => new Date(at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });
const active = link => link.active && (!link.expiresAt || link.expiresAt > Date.now());
let config = {}, session = null, adminData = { links: [], inventory: [], audit: [] }, renter = null;
let tab = 'customers', adminSearch = '', inventoryFilter = 'all', selected = '', phoneSearch = '', simFilter = 'all', format = '0';
let loading = false, toastTimer, lastError = '', messageSignature = '', editor = null, drafts = {}, messageSearch = '', pendingSms = new Map();
const modal = $('modal');

function toast(message, error = false) {
    $('toast').textContent = message; $('toast').classList.toggle('error', error); $('toast').hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3800);
}
async function api(url, body) {
    let response;
    try {
        response = await fetch(url, { method: body ? 'POST' : 'GET', credentials: 'same-origin',
            headers: body ? { 'Content-Type': 'application/json', 'X-CSRF-Token': session?.csrf || '' } : {},
            ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(25000) });
    } catch { throw new Error('Không kết nối được máy chủ. Kiểm tra mạng và thử lại.'); }
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result.error || 'Không thực hiện được yêu cầu.'), { status: response.status });
    return result;
}
async function copy(value) {
    try { await navigator.clipboard.writeText(value); toast('Đã sao chép.'); }
    catch { toast('Không truy cập được clipboard. Cho phép sao chép trong trình duyệt.', true); }
}
const banner = () => config.demo ? '<div class="demo-banner">BẢN DEMO · SIM và OTP mô phỏng · Dữ liệu mất khi tắt máy chủ</div>' : '';
const accountButtons = () => `<div class="row account"><span class="avatar small-avatar">${initials(session.user.name)}</span><div><div class="name">${escape(session.user.name)}</div><div class="hint">${session.user.role === 'admin' ? 'Quản trị viên' : '@' + escape(session.user.username)}</div></div><span class="divider"></span><button class="icon-button ghost" data-action="password" title="Đổi mật khẩu" aria-label="Đổi mật khẩu">${icon('settings')}</button><button class="icon-button ghost" data-action="logout" title="Đăng xuất" aria-label="Đăng xuất">${icon('logout')}</button></div>`;
const searchField = (id, placeholder, value = '') => `<div class="search">${icon('search')}<input id="${id}" type="search" autocomplete="off" placeholder="${placeholder}" aria-label="${placeholder}" value="${escape(value)}"></div>`;
const empty = (title, text, name = 'message') => `<div class="empty"><div class="empty-icon">${icon(name)}</div><h3>${title}</h3><p>${text}</p></div>`;

function showLogin(message = '') {
    session = null; renter = null; selected = ''; messageSignature = ''; drafts = {};
    adminData = { links: [], inventory: [], audit: [], workers: [] }; lastError = ''; pendingSms.clear();
    if (modal.open) modal.close();
    const setup = config.needsSetup;
    $('app').innerHTML = `<main class="login-page"><section class="login-story">${brand()}<div class="story-main"><div class="eyebrow">Không gian SMS của bạn</div><h1>Mọi tin nhắn.<br>Một nơi riêng.</h1><p>Quản lý số được cấp, nhận mã xác thực và gửi tin nhắn trong một không gian gọn gàng, liền mạch.</p><div class="story-card"><div class="between"><div class="row"><span class="avatar purple">${icon('sim')}</span><div><strong>SIM cá nhân</strong><div class="hint">Sẵn sàng nhận tin nhắn</div></div></div><span class="badge green">Trực tuyến</span></div><div class="story-message"><div class="hint">Mã xác thực</div><div class="story-code">• • • • • •</div><span>Chỉ hiển thị trong tài khoản được cấp quyền.</span></div></div></div><div class="story-footer">${icon('shield')} Đăng nhập riêng · Quyền truy cập theo tài khoản</div></section><section class="login-form-area"><div class="login-box"><div class="eyebrow">${setup ? 'Thiết lập lần đầu' : location.pathname === '/admin' ? 'Trang quản trị' : 'Chào mừng trở lại'}</div><h2>${setup ? 'Tạo tài khoản quản trị' : 'Đăng nhập'}</h2><p>${setup ? 'Dùng mã khởi tạo trong cửa sổ máy chủ để tạo admin đầu tiên.' : 'Nhập tài khoản do quản trị viên cung cấp.'}</p>${message ? `<div class="alert" role="alert">${escape(message)}</div><br>` : ''}<form id="login-form" class="stack"><div id="login-error" class="alert" role="alert" hidden></div>${setup ? '<label>Mã khởi tạo<input name="setupToken" autocomplete="off" required placeholder="Dán mã từ cửa sổ máy chủ"></label>' : ''}<div><label>Tài khoản<input name="username" autocomplete="username" required maxlength="50" placeholder="Tên đăng nhập của bạn"></label><label>Mật khẩu<span class="password-wrap"><input id="login-password" name="password" type="password" autocomplete="${setup ? 'new-password' : 'current-password'}" required ${setup ? 'minlength="10"' : ''} maxlength="128" placeholder="${setup ? 'Ít nhất 10 ký tự' : 'Nhập mật khẩu'}"><button type="button" data-action="show-password" data-target="login-password" aria-label="Hiện hoặc ẩn mật khẩu">${icon('eye')}</button></span></label></div><button class="primary" type="submit">${setup ? 'Tạo admin' : 'Đăng nhập vào không gian'}</button></form>${config.demo ? `<div class="demo-credentials"><button data-action="demo-login" data-role="admin">${icon('shield')} Thử tài khoản quản trị <span class="muted">admin</span></button><button data-action="demo-login" data-role="customer">${icon('message')} Thử tài khoản khách <span class="muted">khach</span></button><p class="hint">Dữ liệu thử độc lập với SIM thật.</p></div>` : ''}<div class="login-foot">${icon('lock')} ${setup ? 'Không có tài khoản hoặc mật khẩu mặc định.' : 'Link thuê số chỉ mở được sau khi đăng nhập.'}</div></div></section></main>`;
}
async function enter() {
    if (session.user.role === 'admin') {
        if (location.pathname !== '/admin') history.replaceState(null, '', '/admin');
        renderAdmin(); await refresh();
    } else {
        const requested = location.pathname.match(/^\/r\/([a-f0-9]{24})$/)?.[1];
        if (requested && requested !== session.user.rentalId) {
            await api('/api/auth/logout', {}); showLogin('Tài khoản hiện tại không được cấp quyền vào link này.'); return;
        }
        history.replaceState(null, '', `/r/${session.user.rentalId}`);
        renderWorkspace(); await refresh();
    }
}
function renderWorkspace() {
    $('app').innerHTML = `<div class="workspace ${config.demo ? 'has-demo' : ''}">${banner()}<header class="topbar">${brand()}<span class="workspace-title">Không gian thuê số</span>${accountButtons()}</header><div id="connection-warning" class="connection-warning" hidden></div><div class="chat-layout"><aside class="sidebar"><div class="sidebar-tools"><div class="between"><h2>Số được cấp <span id="sim-count" class="tab-count">0</span></h2><button class="icon-button ghost small" data-action="refresh" title="Làm mới" aria-label="Làm mới">${icon('refresh')}</button></div>${searchField('sim-search', 'Tìm số điện thoại…')}<div class="format-row"><span>Định dạng số</span><div class="format-options">${['0', '84', 'none'].map((value, i) => `<button data-action="format" data-value="${value}" class="${format === value ? 'active' : ''}">${['0xxx', '84xxx', 'Bỏ đầu 0'][i]}</button>`).join('')}</div></div><button class="copy-all ghost" data-action="copy-all">${icon('copy')} Sao chép danh sách số</button></div><div class="filters">${['all', 'online', 'offline'].map((value, i) => `<button data-action="sim-filter" data-value="${value}" class="${simFilter === value ? 'active' : ''}">${['Tất cả', 'Online', 'Offline'][i]}</button>`).join('')}</div><div id="sim-list" class="sim-list"></div><div class="sidebar-bottom">${icon('shield')} Chỉ hiển thị số được cấp cho bạn</div></aside><section id="chat" class="chat" aria-label="Hội thoại SMS"></section></div></div>`;
    $('chat').innerHTML = empty('Đang tải danh sách số', 'Vui lòng đợi trong giây lát.');
}
const formatted = phone => format === '84' ? `84${phone.slice(1)}` : format === 'none' ? phone.slice(1) : phone;
function filteredPorts() {
    return (renter?.ports || []).filter(port => (!phoneSearch || port.phone.includes(phoneSearch) || formatted(port.phone).includes(phoneSearch))
        && (simFilter === 'all' || (simFilter === 'online' ? port.online : !port.online)));
}
function renderSidebar() {
    if (!$('sim-list')) return;
    $('sim-count').textContent = renter?.ports.length || 0;
    const ports = filteredPorts();
    $('sim-list').innerHTML = ports.length ? ports.map((port, i) => `<button class="sim-row ${selected === port.key ? 'active' : ''}" data-action="select-sim" data-key="${port.key}" aria-pressed="${selected === port.key}"><span class="sim-avatar">${icon('sim')}<span class="dot ${port.online ? '' : 'offline'}"></span></span><span class="grow"><span class="sim-number mono">${escape(formatted(port.phone))}</span><span class="sim-meta row">${escape(port.network || 'SIM')} <span>·</span> ${port.online ? 'Online' : 'Offline'}</span>${port.messages?.length ? `<span class="sim-preview">${escape(port.messages.at(-1).content || 'Mã OTP mới')}</span>` : ''}</span>${port.otp ? `<span class="sim-otp">${escape(port.otp)}</span>` : ''}</button>`).join('') : `<div class="no-results">${renter?.ports.length ? 'Không có số phù hợp.' : 'Chưa được cấp số. Liên hệ admin để thêm số vào gói thuê.'}</div>`;
}
function saveDraft() {
    if (selected && $('sms-content')) drafts[selected] = { content: $('sms-content').value, recipient: $('sms-recipient').value };
}
function openSim(key, mobile = true) {
    saveDraft(); selected = key; messageSignature = ''; messageSearch = '';
    const port = renter?.ports.find(row => row.key === key);
    renderSidebar();
    if (!port) { $('chat').innerHTML = empty('Không gian của bạn đã sẵn sàng', 'Chọn một số điện thoại để xem SMS và mã OTP.'); return; }
    if (mobile) document.querySelector('.workspace')?.classList.add('mobile-chat');
    const draft = drafts[key] || {};
    $('chat').innerHTML = `<div class="chat-header"><button class="icon-button ghost mobile-only" data-action="back" aria-label="Quay lại danh sách số">${icon('back')}</button><span class="avatar purple">${icon('sim')}</span><div class="grow"><h2 class="mono">${escape(formatted(port.phone))}</h2><div id="chat-status" class="chat-subtitle"></div></div><button class="icon-button ghost" data-action="copy-phone" title="Sao chép số" aria-label="Sao chép số">${icon('copy')}</button><button class="icon-button ghost" data-action="renter-info" title="Thông tin gói thuê" aria-label="Thông tin gói thuê">${icon('info')}</button></div><div class="conversation-tools">${searchField('message-search', 'Tìm nội dung, OTP hoặc người gửi…')}<button class="ghost small" data-action="export-xlsx" title="Xuất tối đa 200 tin đang có của số này ra Excel (.xlsx)">${icon('copy')} Xuất Excel</button></div><div id="chat-content" class="chat-content" role="log" aria-label="Lịch sử tin nhắn" aria-live="polite"></div><form id="sms-form" class="compose"><div class="recipient-row">${icon('sim')}<span>Gửi tới</span><input id="sms-recipient" name="recipient" inputmode="tel" required maxlength="16" aria-label="Số điện thoại nhận SMS" placeholder="Số điện thoại hoặc đầu số" value="${escape(draft.recipient || renter.allowedRecipients?.[0] || '')}" list="recipients"><datalist id="recipients">${(renter.allowedRecipients || []).map(value => `<option value="${escape(value)}"></option>`).join('')}</datalist></div><div class="compose-main"><textarea id="sms-content" name="content" rows="1" maxlength="500" required placeholder="Nhập tin nhắn…" aria-label="Nội dung tin nhắn">${escape(draft.content || '')}</textarea><button id="send-button" class="send-button" type="submit" title="Gửi SMS" aria-label="Gửi SMS">${icon('send')}</button></div><div class="compose-footer"><span id="sms-quota"></span><span><span id="char-count">${(draft.content || '').length}</span>/500 · Enter để gửi</span></div></form>`;
    renderMessages();
}
function renderMessages() {
    const port = renter?.ports.find(row => row.key === selected);
    if (!port || !$('chat-content')) return;
    $('chat-status').innerHTML = `<span class="dot ${port.online ? '' : 'offline'}"></span><span>${port.simChanged ? 'SIM đã được thay trên thiết bị' : port.online ? 'Đang kết nối' : 'Đang offline'}</span><span class="network-label">· ${escape(port.network)}</span>${port.waiting ? '<span class="badge blue">Đang xử lý SMS</span>' : ''}`;
    const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
    const usage = renter.usage?.day === today ? renter.usage : {};
    const remaining = Math.max(0, renter.smsDailyLimit - (usage.smsCount || 0));
    const cooldown = Math.max(0, Math.ceil(((usage.lastSmsAt || 0) + renter.smsMinIntervalSeconds * 1000 - Date.now()) / 1000));
    $('sms-quota').textContent = `${remaining} lượt gửi còn lại · ${cooldown ? `Gửi tiếp sau ${cooldown}s` : `Cách ${renter.smsMinIntervalSeconds}s/lần`}`;
    const blocked = lastError ? 'Đợi kết nối lại máy chủ' : !port.online ? 'SIM đang offline' : port.waiting ? 'Đang xử lý yêu cầu trước' : !remaining ? 'Đã hết hạn mức hôm nay' : cooldown ? `Gửi tiếp sau ${cooldown} giây` : !$('sms-content').value.trim() ? 'Nhập nội dung để gửi SMS' : '';
    $('send-button').disabled = Boolean(blocked); $('send-button').title = blocked || 'Gửi SMS';
    const signature = JSON.stringify([port.messages, port.error, port.commandStatus, messageSearch]);
    if (signature === messageSignature) return; messageSignature = signature;
    const container = $('chat-content'), atBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 100;
    let previousDate = '';
    const visibleMessages = port.messages.filter(message => `${message.content} ${message.sender} ${message.otp}`.toLowerCase().includes(messageSearch.toLowerCase()));
    container.innerHTML = visibleMessages.length ? visibleMessages.map(message => {
        const day = date(message.at), dateLabel = day !== previousDate ? `<div class="chat-date"><span>${day}</span></div>` : '';
        previousDate = day;
        const outgoing = message.direction === 'out';
        const labels = { queued: 'Đang chờ máy GSM', running: 'Đang gửi', sent: 'Đã gửi · Chờ phản hồi', maybe_sent: 'Có thể đã gửi · Không gửi lại', done: 'Đã hoàn tất', success: 'Đã gửi', otp_received: 'Đã nhận OTP', failed: 'Gửi thất bại', timeout: 'Lệnh hết thời gian', cancelled: 'Đã hủy', canceled: 'Đã hủy' };
        const status = labels[message.status] || 'Đang chờ xác nhận';
        return `${dateLabel}<div class="message-line ${outgoing ? 'outgoing' : ''}"><div class="bubble"><div class="bubble-sender">${outgoing ? `Gửi tới ${escape(message.sender)}` : escape(message.sender || 'SMS')}</div><div class="bubble-text">${escape(message.content)}</div>${message.otp ? `<button class="otp-copy" data-action="copy-otp" data-value="${escape(message.otp)}" title="Sao chép mã OTP">${escape(message.otp)}${icon('copy')}</button>` : ''}<div class="bubble-footer">${time(message.at)} ${outgoing ? `<span>· ${status}</span>` : ''}</div>${message.error ? `<p class="message-error">${escape(message.error)}</p>` : ''}</div></div>`;
    }).join('') : empty(messageSearch ? 'Không tìm thấy tin nhắn' : 'Chưa có tin nhắn', messageSearch ? 'Thử mã OTP, nội dung hoặc người gửi khác.' : 'SMS và mã OTP mới của số này sẽ tự động xuất hiện tại đây.');
    if (port.error) container.insertAdjacentHTML('beforeend', `<div class="alert">${escape(port.error)}</div>`);
    if (atBottom) container.scrollTop = container.scrollHeight;
}

function renderAdmin() {
    $('app').innerHTML = `<main class="admin-page">${banner()}<header class="topbar"><div class="row">${brand()}<span class="divider"></span><span class="muted admin-top-label">Trang quản trị</span></div>${accountButtons()}</header><div class="admin-main"><div class="between admin-heading"><div><div class="eyebrow">Trung tâm quản lý</div><h1>Quản lý thuê số</h1><p>Cấp đúng số, đúng người. Quản lý tất cả từ một nơi.</p></div><button id="connection-button" class="connection-button ghost" data-action="connection">${icon('server')}<span>Đang kiểm tra kết nối</span></button></div><div id="setup-guide"></div><div id="stats" class="stats"></div><nav class="admin-tabs" aria-label="Quản trị">${['customers', 'inventory', 'machines', 'audit'].map((value, i) => `<button data-action="tab" data-value="${value}" class="${tab === value ? 'active' : ''}">${icon(['users', 'sim', 'server', 'clock'][i])}${['Khách hàng', 'Kho số', 'Máy GSM', 'Nhật ký'][i]}</button>`).join('')}</nav><div class="toolbar">${searchField('admin-search', tab === 'customers' ? 'Tìm tên hoặc tài khoản khách…' : tab === 'inventory' ? 'Tìm số, nhà mạng hoặc máy GSM…' : tab === 'machines' ? 'Tìm tên hoặc mã máy GSM…' : 'Tìm trong nhật ký…', adminSearch)}${tab === 'customers' ? `<button class="primary" data-action="new-customer">${icon('plus')} Tạo khách hàng</button>` : tab === 'machines' ? `<button class="primary" data-action="new-worker">${icon('plus')} Kết nối máy GSM</button>` : tab === 'inventory' ? '<div class="inventory-tools"><select id="inventory-filter" aria-label="Lọc kho số"><option value="all">Tất cả số</option><option value="free">Có thể cấp</option><option value="assigned">Đã được cấp</option><option value="offline">Đang offline</option></select></div>' : ''}</div><div id="admin-results"></div><div class="between admin-note"><span class="row">${icon('shield')} Link riêng · Tài khoản riêng · Phân số linh hoạt</span><span class="poll-state">${icon('refresh')} <span id="sync-time">Đang đồng bộ…</span></span></div></div></main>`;
    renderAdminData();
}
function ownerOf(row) {
    return adminData.links.find(link => active(link) && Object.values(link.assignments || {}).some(item => item.key === row.key || item.phone === row.phone));
}
function renderAdminData() {
    if (!$('stats')) return;
    const customers = adminData.links.filter(active), online = adminData.inventory.filter(row => row.online);
    const available = online.filter(row => !ownerOf(row));
    $('setup-guide').innerHTML = adminData.inventory.length || config.demo ? '' : `<div class="setup-guide"><div><strong>Bắt đầu với 3 bước</strong><p class="hint">Chỉ SIM thật đã đồng bộ mới xuất hiện để cấp cho khách.</p></div><button data-action="tab" data-value="machines"><span class="step-dot">1</span> Kết nối máy GSM</button><button data-action="tab" data-value="inventory"><span class="step-dot">2</span> Kiểm tra kho số</button><button data-action="new-customer"><span class="step-dot">3</span> Tạo khách & cấp số</button></div>`;
    $('stats').innerHTML = [
        ['Khách đang hoạt động', customers.length, `${adminData.links.length} tài khoản khách hàng`, 'users'],
        ['SIM trong hệ thống', adminData.inventory.length, `${online.length} số đang online`, 'sim'],
        ['Số đang được cấp', new Set(customers.flatMap(link => Object.values(link.assignments || {}).map(row => row.phone))).size, 'Theo từng gói thuê đang hoạt động', 'check'],
        ['Số có thể cấp', available.length, 'Đang online và chưa có người thuê', 'bolt']
    ].map(([label, value, hint, symbol]) => `<div class="stat"><div class="stat-top">${label}${icon(symbol)}</div><div class="stat-value">${value}</div><p class="hint">${hint}</p></div>`).join('');
    $('connection-button').innerHTML = `${icon('server')}<span>${config.demo ? 'ToolGSM · Mô phỏng' : adminData.mode === 'firebase' ? 'Firebase cũ · Kiểm tra bảo mật' : adminData.mode === 'worker' ? 'Kênh máy GSM có xác thực' : 'Chưa cấu hình kết nối'}</span>`;
    const query = adminSearch.toLowerCase();
    if (tab === 'customers') {
        const links = adminData.links.filter(link => `${link.name} ${link.account.username || ''}`.toLowerCase().includes(query));
        $('admin-results').innerHTML = `<div class="table-wrap">${links.length ? `<table class="table customer-table"><thead><tr><th>Khách hàng</th><th>Trạng thái</th><th>Số được cấp</th><th>Hạn thuê</th><th>Link truy cập</th><th></th></tr></thead><tbody>${links.map((link, i) => `<tr><td><div class="customer-cell"><span class="avatar ${i % 2 ? 'teal' : 'purple'}">${initials(link.name)}</span><div><button class="customer-name" data-action="customer-detail" data-id="${link.id}">${escape(link.name)}</button><div class="hint">@${escape(link.account.username)}</div></div></div></td><td data-label="Trạng thái"><span class="badge ${active(link) ? 'green' : 'red'}">${!link.active ? 'Đã khóa' : active(link) ? 'Hoạt động' : 'Hết hạn'}</span></td><td data-label="Số được cấp"><strong>${Object.keys(link.assignments || {}).length}</strong> <span class="muted">số</span><div class="hint">${link.smsDailyLimit} lượt gửi/ngày</div></td><td data-label="Hạn thuê">${date(link.expiresAt)}${link.expiresAt ? `<div class="hint">${time(link.expiresAt)}</div>` : ''}</td><td><button class="ghost small" data-action="copy-link" data-id="${link.id}" title="Sao chép link đăng nhập">${icon('link')} Sao chép link</button></td><td><div class="actions"><button class="small" data-action="edit-customer" data-id="${link.id}">${icon('edit')} Tài khoản & số</button><button class="icon-button ghost ${link.active ? '' : 'danger'}" data-action="toggle-customer" data-id="${link.id}" title="${link.active ? 'Khóa tài khoản và giải phóng số' : 'Mở khóa và kiểm tra cấp lại số'}" aria-label="${link.active ? 'Khóa' : 'Mở khóa'} ${escape(link.name)}">${icon(link.active ? 'lock' : 'unlock')}</button><button class="icon-button ghost danger" data-action="delete-customer" data-id="${link.id}" title="Xóa khách hàng" aria-label="Xóa ${escape(link.name)}">${icon('trash')}</button></div></td></tr>`).join('')}</tbody></table><div class="table-bottom">${links.length} khách hàng · Số lượng cấp tùy theo nhu cầu thực tế</div>` : empty(adminData.links.length ? 'Không tìm thấy khách hàng' : 'Khách hàng đầu tiên của bạn', adminData.links.length ? 'Thử tìm bằng tên hoặc tài khoản khác.' : 'Bấm “Tạo khách hàng” để tạo tài khoản và chọn các số cần cấp.', 'users')}</div>`;
    } else if (tab === 'inventory') {
        const rows = adminData.inventory.filter(row => `${row.phone} ${row.machineId} ${row.portId} ${row.network}`.toLowerCase().includes(query)
            && (inventoryFilter === 'all' || inventoryFilter === 'free' && row.online && !ownerOf(row) || inventoryFilter === 'assigned' && ownerOf(row) || inventoryFilter === 'offline' && !row.online));
        $('admin-results').innerHTML = `<div class="table-wrap">${rows.length ? `<table class="table"><thead><tr><th>Số điện thoại</th><th>Nhà mạng</th><th>Thiết bị</th><th>Kết nối</th><th>Được cấp cho</th></tr></thead><tbody>${rows.map(row => `<tr><td class="mono">${escape(row.phone)}</td><td>${escape(row.network || 'Chưa xác định')}</td><td>${escape(row.machineId)} <span class="muted">/ ${row.portId}</span></td><td><span class="badge ${row.online ? 'green' : ''}">${row.online ? 'Online' : 'Offline'}</span></td><td>${ownerOf(row) ? escape(ownerOf(row).name) : '<span class="muted">Chưa được cấp</span>'}</td></tr>`).join('')}</tbody></table><div class="table-bottom">${rows.length} số từ thiết bị ToolGSM · Cập nhật tự động</div>` : empty('Không có số trong bộ lọc', !adminData.inventory.length ? 'Mở tab Máy GSM để tạo khóa và kết nối ToolGSM. Kho chỉ hiển thị SIM thực tế đã đồng bộ.' : 'Kiểm tra bộ lọc và các SIM đang kết nối trên ToolGSM.', 'sim')}</div>`;
    } else if (tab === 'machines') {
        const rows = (adminData.workers || []).filter(worker => `${worker.name} ${worker.machineId}`.toLowerCase().includes(query));
        $('admin-results').innerHTML = `<div class="info-box machine-intro"><strong>Kết nối riêng cho từng máy ToolGSM</strong><p>Tạo khóa, nhập vào công cụ kết nối trên máy chạy ToolGSM, rồi khởi động ToolGSM bằng công cụ đó. Khóa chỉ được hiện một lần và gắn với bản cài đầu tiên.</p><button class="ghost small" data-action="connection">${icon('info')} Xem hướng dẫn từng bước</button></div>${rows.length ? `<div class="machine-grid">${rows.map(worker => {
            const connected = worker.active && worker.lastSeenAt && Date.now() - worker.lastSeenAt < 60000;
            const count = adminData.inventory.filter(row => row.machineId === worker.machineId).length;
            return `<article class="machine-card"><div class="between"><span class="avatar teal">${icon('server')}</span><span class="badge ${!worker.active ? 'red' : connected ? 'green' : ''}">${!worker.active ? 'Đã thu hồi' : connected ? 'Đang kết nối' : worker.paired ? 'Mất kết nối' : 'Chờ kết nối'}</span></div><h3>${escape(worker.name)}</h3><p class="hint">Mã máy: <span class="mono">${escape(worker.machineId)}</span></p><div class="machine-meta"><span>${count} SIM đồng bộ</span><span>${worker.lastSeenAt ? `Lần cuối ${time(worker.lastSeenAt)} · ${date(worker.lastSeenAt)}` : 'Chưa có dữ liệu từ ToolGSM'}</span></div><p class="hint">${worker.paired ? 'Đã gắn với một bản cài ToolGSM.' : 'Chưa gắn thiết bị. Giữ khóa ở máy GSM của bạn.'}</p><div class="machine-actions"><button class="small ghost" data-action="worker-help" data-id="${worker.id}">${icon('info')} Hướng dẫn</button>${worker.active ? `<button class="small" data-action="worker-rotate" data-id="${worker.id}">${icon('refresh')} Đổi khóa</button><button class="small danger ghost" data-action="worker-revoke" data-id="${worker.id}">${icon('lock')} Thu hồi</button>` : ''}</div></article>`;
        }).join('')}</div>` : empty('Chưa có máy GSM', 'Bấm “Kết nối máy GSM” để tạo khóa riêng cho máy đầu tiên.', 'server')}`;
    } else {
        const rows = adminData.audit.filter(row => `${row.actor} ${row.action} ${row.subject}`.toLowerCase().includes(query));
        $('admin-results').innerHTML = `<div class="table-wrap"><table class="table"><thead><tr><th>Thời gian</th><th>Tài khoản</th><th>Thao tác</th><th>Khách hàng</th></tr></thead><tbody>${rows.map(row => `<tr><td>${date(row.at)} <span class="muted">${time(row.at)}</span></td><td>${escape(row.actor)}</td><td>${escape(row.action)}</td><td>${escape(row.subject || '—')}</td></tr>`).join('')}</tbody></table></div>`;
    }
}
function workerSetupDialog(id) {
    const worker = (adminData.workers || []).find(row => row.id === id);
    if (config.demo) {
        showModal('Bản demo không kết nối SIM thật', 'Các khóa tạo trong bản demo chỉ dùng để thử giao diện.', '<div class="modal-body"><p>Để kết nối ToolGSM thật, chạy start.bat rồi đăng nhập trang quản trị ở cổng 3980. Tạo khóa tại tab Máy GSM của bản chính và dùng công cụ kết nối theo hướng dẫn.</p><div class="info-box">Bản demo chỉ mô phỏng SMS/OTP và chặn kênh máy GSM thật.</div></div>', '<div class="modal-foot"><button class="primary" data-action="close-modal">Đã hiểu</button></div>');
        return;
    }
    showModal(worker ? `Kết nối ${escape(worker.name)}` : 'Kết nối ToolGSM', 'Kênh worker dùng khóa riêng, không cần mở quyền Firebase cho khách.', `<div class="modal-body"><ol class="guide-steps"><li><strong>Tạo khóa máy trong tab Máy GSM.</strong><p class="hint">Chọn mã máy duy nhất, ví dụ GSM_01. Khóa chỉ có quyền trên máy này.</p></li><li><strong>Mở công cụ kết nối trên máy GSM.</strong><p class="hint">Trong thư mục webthueso, chạy scripts/connect-gsm.ps1. Nhập URL web, mã worker và khóa được cấp.</p></li><li><strong>Chọn bản ToolGSM đã cập nhật.</strong><p class="hint">Dùng ToolGSM.exe trong thư mục bản dựng mới được ghi ở README. Bật đồng bộ Web/Firebase trong ToolGSM; trong chế độ worker, dữ liệu đi qua web có xác thực.</p></li><li><strong>Kiểm tra trạng thái và cấp số.</strong><p class="hint">Quay lại tab Máy GSM. Khi có kết nối và SIM xuất hiện trong Kho số, tạo khách rồi chọn số để cấp.</p></li></ol>${worker ? `<div class="code-block">URL web: ${escape(location.origin)}\nMã worker: ${worker.id}\nMã máy: ${escape(worker.machineId)}</div>` : ''}<div class="info-box">Máy GSM khác máy chủ web cần URL HTTPS truy cập được. localhost chỉ dùng khi hai phần chạy trên cùng máy.</div></div>`, '<div class="modal-foot"><button class="primary" data-action="close-modal">Đã hiểu</button></div>');
}
function newWorkerDialog() {
    showModal('Thêm máy GSM', 'Một khóa chỉ quản lý một máy và gắn với bản cài đầu tiên.', `<form id="worker-form"><div class="modal-body"><label>Tên dễ nhớ<input name="name" required maxlength="100" placeholder="Ví dụ: Máy GSM phòng 1" autocomplete="off"></label><label>Mã máy duy nhất<input name="machineId" required maxlength="100" pattern="[A-Za-z0-9_-]+" placeholder="Ví dụ: GSM_PHONG_1" autocomplete="off"><span class="hint">Chữ không dấu, số, dấu gạch ngang hoặc gạch dưới.</span></label><div class="info-box">Sau khi tạo, lưu khóa ngay. Nếu mất khóa, dùng “Đổi khóa”; khóa cũ sẽ ngừng hoạt động.</div><div id="modal-error" class="alert" role="alert" hidden></div></div><div class="modal-foot"><button type="button" class="ghost" data-action="close-modal">Hủy</button><button type="submit" class="primary">Tạo khóa kết nối</button></div></form>`);
}
function workerCredentials(result) {
    showModal('Lưu thông tin kết nối máy', 'Khóa chỉ hiện trong lần này. Không gửi khóa cho khách thuê.', `<div class="modal-body"><div id="worker-config" class="code-block">URL web: ${escape(location.origin)}\nMã worker: ${result.worker.id}\nKhóa: ${escape(result.secret)}\nMã máy: ${escape(result.worker.machineId)}</div><button data-action="copy-worker-config">${icon('copy')} Sao chép thông tin kết nối</button><p class="hint">Mở scripts/connect-gsm.ps1 trên máy chạy ToolGSM và nhập thông tin ở trên. Công cụ sẽ hỏi mật khẩu khóa ở chế độ ẩn; khóa không được lưu vào file.</p></div>`, `<div class="modal-foot"><button class="primary" data-action="close-modal">Tôi đã lưu khóa</button></div>`);
}
function customerDetail(id) {
    const link = adminData.links.find(row => row.id === id);
    showModal(escape(link.name), 'Thông tin tài khoản và quyền thuê hiện tại.', `<div class="modal-body details-list"><div><span>Tài khoản</span><strong>${escape(link.account.username)}</strong></div><div><span>Trạng thái</span><strong>${!link.active ? 'Đã khóa' : active(link) ? 'Đang hoạt động' : 'Hết hạn'}</strong></div><div><span>Hạn thuê</span><strong>${date(link.expiresAt)}${link.expiresAt ? ' · ' + time(link.expiresAt) : ''}</strong></div><div><span>Đăng nhập lần cuối</span><strong>${link.account.lastLogin ? date(link.account.lastLogin) + ' · ' + time(link.account.lastLogin) : 'Chưa đăng nhập'}</strong></div><div><span>Hạn mức</span><strong>${link.smsDailyLimit} lượt/ngày · Cách ${link.smsMinIntervalSeconds}s</strong></div><div><span>Số nhận được phép</span><strong>${escape(link.allowedRecipients.join(', '))}</strong></div><p class="hint">Ghi chú nội bộ: ${escape(link.notes || 'Chưa có ghi chú')}</p><div><span>Số được cấp</span><strong>${Object.keys(link.assignments || {}).length} số</strong></div><div class="phone-tags">${Object.values(link.assignments || {}).map(row => `<span class="badge mono">${escape(row.phone)}</span>`).join('') || '<span class="hint">Chưa cấp số.</span>'}</div></div>`, `<div class="modal-foot"><button data-action="copy-link" data-id="${link.id}">${icon('link')} Sao chép link</button><button class="primary" data-action="edit-from-detail" data-id="${link.id}">${icon('edit')} Sửa tài khoản & số</button></div>`);
}
async function exportConversation(button) {
    const port = renter?.ports.find(row => row.key === selected);
    if (!port?.messages.length) throw new Error('Số này chưa có tin nhắn để xuất.');
    const previous = button.innerHTML;
    button.disabled = true; button.textContent = 'Đang xuất…';
    try {
        const response = await fetch(`/api/renter/export?key=${encodeURIComponent(port.key)}`, {
            credentials: 'same-origin', signal: AbortSignal.timeout(30000)
        });
        if (!response.ok) {
            const result = await response.json();
            throw new Error(result.error || 'Không xuất được file Excel.');
        }
        const blob = await response.blob();
        const filename = response.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1]
            || `SMS-${port.phone}.xlsx`;
        const url = URL.createObjectURL(blob), anchor = document.createElement('a');
        anchor.href = url; anchor.download = filename; anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast(`Đã xuất file Excel (.xlsx) cho số ${port.phone}.`);
    } catch (error) {
        if (error.name === 'TimeoutError') throw new Error('Xuất Excel quá thời gian chờ. Vui lòng thử lại.');
        throw error;
    } finally { if (button.isConnected) { button.innerHTML = previous; button.disabled = false; } }
}
async function refresh() {
    if (!session || loading) return; loading = true;
    try {
        if (session.user.role === 'admin') { adminData = await api('/api/admin/data'); renderAdminData(); }
        else {
            renter = await api('/api/renter');
            const previous = selected;
            if (!renter.ports.some(port => port.key === selected)) selected = renter.ports[0]?.key || '';
            renderSidebar();
            if (previous !== selected || !$('chat-content')) openSim(selected, false); else renderMessages();
            $('connection-warning').hidden = true;
        }
        if ($('sync-time')) $('sync-time').textContent = `Cập nhật ${time(Date.now())} · Tự động mỗi 3s`;
        lastError = '';
    } catch (error) {
        if (error.status === 401) { showLogin('Phiên đăng nhập đã kết thúc. Vui lòng đăng nhập lại.'); return; }
        if ($('connection-warning')) { $('connection-warning').textContent = error.message; $('connection-warning').hidden = false; }
        if ($('send-button')) $('send-button').disabled = true;
        if (lastError !== error.message) toast(error.message, true); lastError = error.message;
        if (error.status === 403 && session?.user.role === 'customer') {
            renter = { ports: [] }; selected = ''; drafts = {}; renderSidebar();
            $('chat').innerHTML = empty('Gói thuê không khả dụng', escape(error.message), 'lock');
        }
    } finally { loading = false; }
}
function showModal(title, subtitle, content, footer = '') {
    modal.className = '';
    modal.innerHTML = `<div class="modal-head"><div><h2 id="modal-title">${title}</h2>${subtitle ? `<p>${subtitle}</p>` : ''}</div><button class="icon-button ghost" data-action="close-modal" aria-label="Đóng">${icon('close')}</button></div>${content}${footer}`;
    modal.showModal();
}
function customerEditor(id) {
    const link = adminData.links.find(row => row.id === id);
    editor = { link, selected: new Set(Object.keys(link?.assignments || {})), search: '', machine: '', network: '' };
    let expires = '';
    if (link?.expiresAt) { const d = new Date(link.expiresAt); expires = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }
    const machines = [...new Set(adminData.inventory.map(row => row.machineId))], networks = [...new Set(adminData.inventory.map(row => row.network).filter(Boolean))];
    modal.className = 'customer-modal';
    modal.innerHTML = `<form id="customer-form" class="customer-form"><div class="modal-head"><div><h2 id="modal-title">${link ? 'Chỉnh sửa & phân số' : 'Tạo khách hàng'}</h2><p>${link ? 'Chỉnh thông tin bên trái, chọn số bên phải rồi bấm Lưu thay đổi. Link được giữ nguyên.' : 'Bước 1: tạo tài khoản. Bước 2: chọn số. Bước 3: lưu và gửi thông tin cho khách.'}</p></div><button class="icon-button ghost" type="button" data-action="close-modal" aria-label="Đóng">${icon('close')}</button></div><div class="customer-editor"><div class="customer-fields"><div class="field-heading">1 · Thông tin tài khoản</div><label>Tên khách hàng<input name="name" value="${escape(link?.name || '')}" required maxlength="100" placeholder="Ví dụ: Nhóm Minh Anh"></label><label>Tên đăng nhập<input name="username" value="${escape(link?.account.username || '')}" required pattern="[a-zA-Z0-9][a-zA-Z0-9_.-]{2,49}" autocomplete="off" placeholder="Ví dụ: minhanh"></label><label>${link ? 'Đặt mật khẩu mới' : 'Mật khẩu'}<span class="field-with-action"><input id="customer-password" type="password" name="password" minlength="10" maxlength="128" autocomplete="new-password" ${link ? '' : 'required'} placeholder="${link ? 'Để trống để giữ mật khẩu' : 'Ít nhất 10 ký tự'}"><button type="button" data-action="generate-password" title="Tạo mật khẩu" aria-label="Tạo mật khẩu">${icon('bolt')}</button></span></label><label>Hạn thuê<input name="expiresAt" type="datetime-local" value="${expires}"><span class="hint">Giờ trên máy của bạn. Để trống để không giới hạn; chọn ngày tương lai khi gia hạn.</span></label><label class="inline-label"><input name="active" type="checkbox" ${link?.active !== false ? 'checked' : ''}> Cho phép tài khoản hoạt động</label><div class="field-heading">Quyền gửi SMS</div><div class="field-row"><label>Lượt gửi / ngày<input name="smsDailyLimit" type="number" min="1" max="5000" required value="${link?.smsDailyLimit || 100}"></label><label>Giãn cách (giây)<input name="smsMinIntervalSeconds" type="number" min="5" max="3600" required value="${link?.smsMinIntervalSeconds || 30}"></label></div><label>Số nhận được phép<input name="allowedRecipients" required value="${escape((link?.allowedRecipients || ['8500', '7539']).join(', '))}" placeholder="8500, 7539, 0912345678"><span class="hint">Ngăn cách các số bằng dấu phẩy.</span></label><label>Ghi chú nội bộ<textarea name="notes" rows="2" maxlength="1000" placeholder="Chỉ admin nhìn thấy">${escape(link?.notes || '')}</textarea></label></div><div class="allocation"><div class="allocation-heading"><h3>2 · Chọn số để cấp</h3><span id="selection-count" class="badge blue">0 số được chọn</span></div><div class="auto-allocate"><label>Số lượng cần cấp<input id="allocate-quantity" type="number" min="1" step="1" placeholder="Nhập số lượng"></label><button type="button" data-action="auto-allocate">${icon('bolt')} Chọn tự động</button></div>${searchField('allocation-search', 'Tìm số điện thoại hoặc cổng COM…')}<div class="inventory-tools"><select id="allocation-machine" aria-label="Lọc theo máy"><option value="">Tất cả máy</option>${machines.map(value => `<option value="${escape(value)}">${escape(value)}</option>`).join('')}</select><select id="allocation-network" aria-label="Lọc theo nhà mạng"><option value="">Tất cả nhà mạng</option>${networks.map(value => `<option value="${escape(value)}">${escape(value)}</option>`).join('')}</select></div><div class="select-all"><span id="allocation-available"></span><span><button class="ghost" type="button" data-action="select-available">Chọn số đang lọc</button><button class="ghost" type="button" data-action="clear-allocation">Bỏ chọn</button></span></div><div id="allocation-list" class="allocation-list"></div><div class="allocation-summary">Đã chọn <strong id="allocation-total">0</strong> số. Chọn tự động sẽ thay thế lựa chọn hiện tại theo bộ lọc; lưu mới áp dụng cho khách.</div></div></div><div id="modal-error" class="alert modal-error" role="alert" hidden></div><div class="modal-foot"><button type="button" class="ghost" data-action="close-modal">Hủy</button><button class="primary" type="submit">${icon('check')} ${link ? 'Lưu thay đổi' : 'Tạo tài khoản & cấp số'}</button></div></form>`;
    renderAllocation(); modal.showModal();
}
function allocationRows() {
    const map = new Map(adminData.inventory.map(row => [row.key, row]));
    for (const row of Object.values(editor.link?.assignments || {})) if (!map.has(row.key)) map.set(row.key, { ...row, online: false });
    return [...map.values()].filter(row => (!editor.search || `${row.phone} ${row.portId}`.toLowerCase().includes(editor.search))
        && (!editor.machine || row.machineId === editor.machine) && (!editor.network || row.network === editor.network));
}
function canSelect(row) {
    const owner = ownerOf(row);
    return (!owner || owner.id === editor.link?.id) && (row.online || editor.link?.assignments?.[row.key]?.phone === row.phone);
}
function renderAllocation() {
    const rows = allocationRows();
    $('selection-count').textContent = `${editor.selected.size} số được chọn`;
    $('allocation-total').textContent = editor.selected.size;
    $('allocation-available').textContent = `${rows.filter(canSelect).length} số có thể chọn`;
    $('allocation-list').innerHTML = rows.length ? rows.map(row => {
        const allowed = canSelect(row), owner = ownerOf(row);
        return `<label class="allocation-row ${editor.selected.has(row.key) ? 'selected' : ''} ${allowed ? '' : 'unavailable'}"><input type="checkbox" data-select-key="${row.key}" ${editor.selected.has(row.key) ? 'checked' : ''} ${allowed ? '' : 'disabled'}><span class="grow"><span class="phone mono">${escape(row.phone)}</span><span class="hint row">${escape(row.network || 'SIM')} · ${escape(row.machineId)} / ${row.portId}</span></span><span class="badge ${owner && owner.id !== editor.link?.id ? '' : row.online ? 'green' : ''}">${owner && owner.id !== editor.link?.id ? escape(owner.name) : row.online ? 'Online' : 'Offline'}</span></label>`;
    }).join('') : '<div class="no-results">Chưa có SIM phù hợp. Kết nối thiết bị hoặc đổi bộ lọc.</div>';
}
function passwordDialog() {
    showModal('Đổi mật khẩu', 'Tất cả phiên đăng nhập sẽ kết thúc sau khi đổi.', `<form id="password-form"><div class="modal-body"><label>Mật khẩu hiện tại<input name="currentPassword" type="password" autocomplete="current-password" required maxlength="128"></label><label>Mật khẩu mới<input name="password" type="password" autocomplete="new-password" minlength="10" maxlength="128" required></label><label>Nhập lại mật khẩu mới<input name="confirmPassword" type="password" autocomplete="new-password" minlength="10" maxlength="128" required></label><div id="modal-error" class="alert" role="alert" hidden></div></div><div class="modal-foot"><button type="button" class="ghost" data-action="close-modal">Hủy</button><button class="primary" type="submit">Lưu mật khẩu</button></div></form>`);
}
function confirmAction(link, action) {
    const remove = action === 'delete', label = remove ? 'Xóa khách hàng' : link.active ? 'Khóa tài khoản' : 'Mở khóa tài khoản';
    showModal(label, '', `<div class="modal-body"><p>${remove ? `Xóa tài khoản <button class="customer-name" data-action="customer-detail" data-id="${link.id}">${escape(link.name)}</button> và thu hồi toàn bộ số đang cấp?` : link.active ? `Khách <button class="customer-name" data-action="customer-detail" data-id="${link.id}">${escape(link.name)}</button> sẽ bị đăng xuất và số được giải phóng để cấp cho khách khác.` : `Mở lại quyền truy cập cho <button class="customer-name" data-action="customer-detail" data-id="${link.id}">${escape(link.name)}</button>? Các số sẽ được kiểm tra trước khi cấp lại.`}</p><div id="modal-error" class="alert" role="alert" hidden></div></div>`, `<div class="modal-foot"><button class="ghost" data-action="close-modal">Hủy</button><button class="${remove || link.active ? 'danger' : 'primary'}" data-action="confirm-customer-action" data-id="${link.id}" data-value="${action}">${label}</button></div>`);
}
function modalError(message) { const target = $('modal-error'); if (target) { target.textContent = message; target.hidden = false; } else toast(message, true); }

document.addEventListener('click', async event => {
    const button = event.target.closest('[data-action]'); if (!button) return;
    const { action, value, id, key } = button.dataset;
    if ($('modal-error')) $('modal-error').hidden = true;
    try {
        if (action === 'close-modal') { modal.close(); editor = null; }
        else if (action === 'show-password') { const input = $(button.dataset.target); input.type = input.type === 'password' ? 'text' : 'password'; }
        else if (action === 'demo-login') {
            if (location.pathname.startsWith('/r/') && button.dataset.role === 'admin') history.replaceState(null, '', '/admin');
            const form = $('login-form'); form.elements.username.value = button.dataset.role === 'admin' ? 'admin' : 'khach';
            form.elements.password.value = button.dataset.role === 'admin' ? 'DemoAdmin@2026' : 'DemoKhach@2026'; form.requestSubmit();
        }
        else if (action === 'logout') { await api('/api/auth/logout', {}); showLogin(); }
        else if (action === 'refresh') await refresh();
        else if (action === 'password') passwordDialog();
        else if (action === 'select-sim') openSim(key);
        else if (action === 'back') document.querySelector('.workspace').classList.remove('mobile-chat');
        else if (action === 'copy-phone') copy(formatted(renter.ports.find(port => port.key === selected).phone));
        else if (action === 'copy-otp') copy(value);
        else if (action === 'copy-all') { const ports = filteredPorts(); if (!ports.length) throw new Error('Không có số trong danh sách đang lọc để sao chép.'); copy(ports.map(port => formatted(port.phone)).join('\n')); }
        else if (action === 'export-xlsx') await exportConversation(button);
        else if (action === 'format') {
            format = value; document.querySelectorAll('[data-action="format"]').forEach(el => el.classList.toggle('active', el.dataset.value === format));
            renderSidebar(); if (selected) openSim(selected, false);
        }
        else if (action === 'sim-filter') {
            simFilter = value; document.querySelectorAll('[data-action="sim-filter"]').forEach(el => el.classList.toggle('active', el.dataset.value === simFilter)); renderSidebar();
        }
        else if (action === 'renter-info') {
            showModal('Thông tin gói thuê', escape(renter.name), `<div class="modal-body details-list"><div><span>Tài khoản</span><strong>${escape(session.user.username)}</strong></div><div><span>Số được cấp</span><strong>${renter.ports.length} số</strong></div><div><span>Hạn thuê</span><strong>${date(renter.expiresAt)}</strong></div><div><span>Hạn mức SMS</span><strong>${renter.smsDailyLimit}/ngày</strong></div><div><span>Giãn cách gửi</span><strong>${renter.smsMinIntervalSeconds} giây</strong></div><p class="hint">Liên hệ quản trị viên để thêm số hoặc gia hạn gói thuê.</p></div>`);
        }
        else if (action === 'tab') { tab = value; adminSearch = ''; renderAdmin(); }
        else if (action === 'new-customer') customerEditor();
        else if (action === 'customer-detail') customerDetail(id);
        else if (action === 'edit-from-detail') { modal.close(); customerEditor(id); }
        else if (action === 'new-worker') newWorkerDialog();
        else if (action === 'worker-help') workerSetupDialog(id);
        else if (action === 'copy-worker-config') copy($('worker-config').textContent);
        else if (action === 'worker-revoke' || action === 'worker-rotate') {
            const worker = adminData.workers.find(row => row.id === id), revoke = action === 'worker-revoke';
            showModal(revoke ? 'Thu hồi khóa máy GSM' : 'Đổi khóa kết nối', escape(worker.name), `<div class="modal-body"><p>${revoke ? 'Máy sẽ không thể đồng bộ hoặc nhận lệnh mới. Lệnh đã gửi tới nhà mạng không thể thu hồi.' : 'Khóa hiện tại sẽ mất hiệu lực. Bạn cần nhập khóa mới vào công cụ kết nối rồi mở lại ToolGSM.'}</p><div id="modal-error" class="alert" role="alert" hidden></div></div>`, `<div class="modal-foot"><button class="ghost" data-action="close-modal">Hủy</button><button class="${revoke ? 'danger' : 'primary'}" data-action="confirm-worker" data-id="${id}" data-value="${revoke ? 'revoke' : 'rotate'}">${revoke ? 'Thu hồi kết nối' : 'Tạo khóa mới'}</button></div>`);
        }
        else if (action === 'confirm-worker') {
            button.disabled = true; const worker = adminData.workers.find(row => row.id === id);
            const result = await api('/api/admin/workers', { action: value, id, version: worker.version }); modal.close(); await refresh();
            if (result.secret) workerCredentials(result); else toast('Đã thu hồi khóa. Máy không nhận được lệnh mới.');
        }
        else if (action === 'edit-customer') customerEditor(id);
        else if (action === 'copy-link') copy(`${location.origin}/r/${id}`);
        else if (action === 'toggle-customer' || action === 'delete-customer') confirmAction(adminData.links.find(link => link.id === id), action === 'delete-customer' ? 'delete' : 'toggle');
        else if (action === 'confirm-customer-action') {
            button.disabled = true;
            const link = adminData.links.find(link => link.id === id);
            await api('/api/admin/action', { action: value, id, version: link.version }); modal.close(); toast('Đã cập nhật khách hàng.'); await refresh();
        }
        else if (action === 'generate-password') {
            const bytes = crypto.getRandomValues(new Uint8Array(18));
            const input = $('customer-password'); input.value = Array.from(bytes, x => 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#'[x % 59]).join('');
            input.type = 'text'; toast('Đã tạo mật khẩu. Hãy sao chép và lưu trước khi đóng.');
        }
        else if (action === 'auto-allocate') {
            const quantity = Number($('allocate-quantity').value);
            if (!Number.isInteger(quantity) || quantity < 1) throw new Error('Nhập số lượng cần cấp lớn hơn 0.');
            const candidates = allocationRows().filter(canSelect), unique = [], seen = new Set();
            for (const row of candidates) if (!seen.has(row.phone)) { unique.push(row); seen.add(row.phone); }
            if (unique.length < quantity) throw new Error(`Chỉ có ${unique.length} số có thể cấp trong bộ lọc hiện tại.`);
            editor.selected = new Set(unique.slice(0, quantity).map(row => row.key)); renderAllocation();
        }
        else if (action === 'select-available') { const seen = new Set(adminData.inventory.filter(row => editor.selected.has(row.key)).map(row => row.phone)); for (const row of allocationRows().filter(canSelect)) if (!seen.has(row.phone)) { editor.selected.add(row.key); seen.add(row.phone); } renderAllocation(); }
        else if (action === 'clear-allocation') { editor.selected.clear(); renderAllocation(); }
        else if (action === 'connection') {
            workerSetupDialog();
        }
    } catch (error) { if (modal.open) modalError(error.message); else toast(error.message, true); }
    finally { if (button.isConnected) button.disabled = false; }
});
document.addEventListener('input', event => {
    const target = event.target;
    if ($('modal-error') && target.closest('form')) $('modal-error').hidden = true;
    if (target.id === 'sim-search') { phoneSearch = target.value.trim(); renderSidebar(); }
    if (target.id === 'admin-search') { adminSearch = target.value; renderAdminData(); }
    if (target.id === 'sms-content') { $('char-count').textContent = target.value.length; renderMessages(); }
    if (target.id === 'message-search') { messageSearch = target.value; renderMessages(); }
    if (target.id === 'allocation-search') { editor.search = target.value.toLowerCase(); renderAllocation(); }
});
document.addEventListener('change', event => {
    const target = event.target;
    if (target.id === 'inventory-filter') { inventoryFilter = target.value; renderAdminData(); }
    if (target.id === 'allocation-machine') { editor.machine = target.value; renderAllocation(); }
    if (target.id === 'allocation-network') { editor.network = target.value; renderAllocation(); }
    if (target.dataset.selectKey) {
        if (target.checked) editor.selected.add(target.dataset.selectKey); else editor.selected.delete(target.dataset.selectKey);
        renderAllocation();
    }
});
document.addEventListener('keydown', event => {
    if (event.target.id === 'sms-content' && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault(); if (!$('send-button').disabled) $('sms-form').requestSubmit();
    }
});
document.addEventListener('submit', async event => {
    const form = event.target;
    if (!['login-form', 'customer-form', 'sms-form', 'password-form', 'worker-form'].includes(form.id)) return;
    event.preventDefault(); const button = form.querySelector('[type=submit]'); if (button.disabled) return; button.disabled = true;
    const fields = Object.fromEntries(new FormData(form));
    try {
        if (form.id === 'login-form') {
            $('login-error').hidden = true;
            if (config.needsSetup) { await api('/api/setup', fields); config.needsSetup = false; toast('Đã tạo admin. Đang đăng nhập…'); }
            session = await api('/api/auth/login', { ...fields, rentalId: location.pathname.match(/^\/r\/([a-f0-9]{24})$/)?.[1] || '' });
            await enter();
        } else if (form.id === 'worker-form') {
            const result = await api('/api/admin/workers', { ...fields, action: 'create' });
            modal.close(); await refresh(); workerCredentials(result);
        } else if (form.id === 'customer-form') {
            const old = editor.link;
            const rows = new Map(adminData.inventory.map(row => [row.key, row]));
            for (const row of Object.values(old?.assignments || {})) if (!rows.has(row.key)) rows.set(row.key, row);
            const result = await api('/api/admin/customer', { ...fields, id: old?.id, version: old?.version,
                expiresAt: fields.expiresAt ? new Date(fields.expiresAt).getTime() : 0,
                active: form.elements.active.checked, smsDailyLimit: Number(fields.smsDailyLimit), smsMinIntervalSeconds: Number(fields.smsMinIntervalSeconds),
                allowedRecipients: fields.allowedRecipients.split(/[,;\s]+/).filter(Boolean),
                assignments: [...editor.selected].map(key => rows.get(key)).filter(Boolean) });
            modal.close(); editor = null; toast(old ? 'Đã lưu phân số. Khách sẽ tự nhận cập nhật.' : 'Đã tạo tài khoản và cấp số.'); await refresh();
            if (!old) showModal('Tài khoản đã sẵn sàng', 'Gửi link và thông tin đăng nhập riêng cho khách.', `<div class="modal-body details-list"><div><span>Tài khoản</span><strong>${escape(fields.username)}</strong></div><div><span>Mật khẩu</span><strong class="mono">${escape(fields.password)}</strong></div><p class="hint">Mật khẩu sẽ không hiển thị lại sau khi đóng.</p><button data-action="copy-link" data-id="${result.link.id}">${icon('copy')} Sao chép link đăng nhập</button></div>`);
        } else if (form.id === 'sms-form') {
            const key = selected;
            const signature = JSON.stringify([fields.recipient, fields.content]);
            let request = pendingSms.get(key);
            if (!request || request.signature !== signature) { request = { signature, id: crypto.randomUUID().replaceAll('-', '') }; pendingSms.set(key, request); }
            await api('/api/renter/sms', { ...fields, key, requestId: request.id });
            pendingSms.delete(key); drafts[key] = { recipient: fields.recipient, content: '' };
            if (selected === key && form.isConnected) { form.elements.content.value = ''; $('char-count').textContent = '0'; }
            toast('Đã xếp lệnh SMS. Đang chờ ToolGSM xử lý.'); await refresh();
        } else if (form.id === 'password-form') {
            if (fields.password !== fields.confirmPassword) throw new Error('Hai mật khẩu mới không khớp.');
            await api('/api/auth/password', fields); modal.close(); showLogin('Đã đổi mật khẩu. Đăng nhập lại để tiếp tục.');
        }
    } catch (error) {
        if (form.id === 'login-form') { $('login-error').textContent = error.message; $('login-error').hidden = false; }
        else if (modal.open) modalError(error.message); else toast(error.message, true);
    } finally {
        if (form.id === 'sms-form') renderMessages();
        else if (button.isConnected) button.disabled = false;
    }
});
modal.addEventListener('click', event => { if (event.target === modal && event.clientX && (event.clientX < modal.getBoundingClientRect().left || event.clientX > modal.getBoundingClientRect().right)) { modal.close(); editor = null; } });
modal.addEventListener('close', () => { if (!modal.open) { editor = null; modal.innerHTML = ''; } });
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
async function boot() {
    try {
        config = await api('/api/config');
        try { session = await api('/api/me'); } catch (error) { if (error.status !== 401) throw error; }
        if (session) await enter(); else showLogin();
    } catch (error) { $('app').innerHTML = empty('Chưa kết nối được máy chủ', escape(error.message)); }
}
setInterval(() => { if (!document.hidden && !modal.open) refresh(); }, 3000);
setInterval(() => { if (!document.hidden && !loading && session?.user.role === 'customer' && $('sms-content')) renderMessages(); }, 1000);
boot();

