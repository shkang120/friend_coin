// 로컬(localhost)에서 열면 로컬 서버로, 그 외(배포 사이트)에서는 Render 서버로 요청합니다.
const IS_LOCAL_DEV = ["localhost", "127.0.0.1"].includes(location.hostname);
const BACKEND_URL = IS_LOCAL_DEV ? "http://localhost:8000" : "https://friend-coin.onrender.com";

// 🔥 [신규 추가] 말풍선 반짝임(Glow) 및 큐티클 광택(Shine) 애니메이션 CSS 강제 주입
const chatEffectStyle = document.createElement('style');
chatEffectStyle.innerHTML = `
    /* 1. 은은한 그림자 숨쉬기 효과 */
    @keyframes softPulseGlow {
        0% { box-shadow: 0 4px 10px rgba(252, 96, 118, 0.4); }
        50% { box-shadow: 0 4px 20px rgba(255, 154, 68, 0.8), 0 0 12px rgba(255, 255, 255, 0.5); }
        100% { box-shadow: 0 4px 10px rgba(252, 96, 118, 0.4); }
    }
    
    /* 2. 큐티클 광택(빛 반사) 스윕 효과 */
    @keyframes cuticleShine {
        0% { left: -100%; opacity: 0; }
        15% { left: 100%; opacity: 0.8; } /* 빛이 스르륵 지나감 */
        100% { left: 100%; opacity: 0; } /* 잠시 대기 */
    }

    /* 애니메이션 클래스 본체 */
    .mega-sparkle {
        animation: softPulseGlow 2.5s infinite ease-in-out;
        position: relative; /* 광택 효과의 기준점 */
        overflow: hidden; /* 빛이 말풍선 밖으로 나가지 않도록 가둠 */
    }

    /* 광택 효과를 만들어내는 가상 레이어 */
    .mega-sparkle::after {
        content: '';
        position: absolute;
        top: 0;
        left: -100%;
        width: 40%;
        height: 100%;
        /* 사선 모양의 투명한 하얀색 그라데이션 (빛 반사 느낌) */
        background: linear-gradient(to right, rgba(255,255,255,0) 0%, rgba(255,255,255,0.7) 50%, rgba(255,255,255,0) 100%);
        transform: skewX(-25deg); /* 사선으로 기울임 */
        animation: cuticleShine 3s infinite; /* 3초마다 한 번씩 반짝임 */
        pointer-events: none; /* 클릭을 방해하지 않음 */
    }
`;
document.head.appendChild(chatEffectStyle);

let myEmail = localStorage.getItem('fc_email') || null; 
let myUsername = localStorage.getItem('fc_username') || null;
let loginIntent = ''; 
let autoSyncInterval = null; 
let isSyncing = false; let lastSyncText = ''; let lastSyncRender = 0; 
let globalMegaphone = "";

// --- 🏅 칭호 (#28 개편, 기본 3 + 25종) ---
// 조건·진행도는 서버(TITLE_DEFS)가 정하고, 여기는 아이콘·색만 정합니다.
// 난이도(tier): basic 기본 / easy 쉬움(기본색) / mid 보통(그림자) / hard 어려움(빛남)
const TITLE_DATA = {
    // 기본
    '초보 투자자': { icon: '🌱', color: '#f39c12', tier: 'basic' },
    '눈팅족': { icon: '👀', color: '#95a5a6', tier: 'basic' },
    '주린이': { icon: '🍼', color: '#3498db', tier: 'basic' },
    // 평가
    '칭찬 요정': { icon: '💌', color: '#e84393', tier: 'easy' },
    '평화주의자': { icon: '🕊️', color: '#27ae60', tier: 'hard' },
    '팩트 폭격기': { icon: '🗡️', color: '#8e44ad', tier: 'easy' },
    '냉혹한 심판관': { icon: '⚖️', color: '#c0392b', tier: 'hard' },
    '프로 평가러': { icon: '✍️', color: '#8e44ad', tier: 'hard' },
    '회색분자': { icon: '🌗', color: '#7f8c8d', tier: 'mid' },
    '스파이': { icon: '🕵️', color: '#2c3e50', tier: 'mid' },
    // 주가
    '워렌 버핏': { icon: '📈', color: '#2ecc71', tier: 'mid' },
    '만수르': { icon: '👑', color: '#f1c40f', tier: 'hard' },
    '지하암반수': { icon: '💧', color: '#34495e', tier: 'mid' },
    '휴지조각': { icon: '🗑️', color: '#95a5a6', tier: 'hard' },
    '롤러코스터': { icon: '🎢', color: '#eb4d4b', tier: 'hard' },
    // 방어
    '절대 방어': { icon: '🛡️', color: '#2980b9', tier: 'mid' },
    '법정 단골': { icon: '👨‍⚖️', color: '#d35400', tier: 'mid' },
    '도마 위의 생선': { icon: '🐟', color: '#16a085', tier: 'mid' },
    '트렌드 세터': { icon: '✨', color: '#e056fd', tier: 'mid' },
    // 클럽
    '성실 개미': { icon: '🐜', color: '#a0522d', tier: 'easy' },
    '마당발': { icon: '🤝', color: '#00a8ff', tier: 'easy' },
    '클럽 에이스': { icon: '🔥', color: '#e1561a', tier: 'mid' },
    '우승 클럽': { icon: '🏆', color: '#f0b400', tier: 'hard' },
    '저축왕': { icon: '🐷', color: '#ff6b81', tier: 'mid' },
    // 놀이
    '타짜': { icon: '🎲', color: '#2d3436', tier: 'mid' },
    '확성기 중독': { icon: '📢', color: '#e67e22', tier: 'mid' },
    '벌칙 수집가': { icon: '🪜', color: '#6c5ce7', tier: 'mid' },
    '통 큰 친구': { icon: '💸', color: '#00b894', tier: 'mid' }
};
const TITLE_TIER = {
    basic: { label: '기본', cls: '', bold: false },
    easy: { label: '쉬움', cls: '', bold: false },
    mid: { label: '보통', cls: 'title-shadow', bold: true },
    hard: { label: '어려움', cls: 'title-glow', bold: true }
};
let titleCatalog = [];

// 칭호 이름을 받아서 아이콘과 스타일이 적용된 HTML을 반환하는 함수
function getTitleHtml(titleName) {
    const data = TITLE_DATA[titleName];
    if (!data) return ''; // 등록되지 않은 칭호면 빈칸 반환

    // 난이도에 따라 효과가 달라요: 보통=그림자, 어려움=빛남
    const tier = TITLE_TIER[data.tier] || TITLE_TIER.basic;
    const effectClass = tier.cls;

    // 🏷️ 작은 알약(칩) 모양: 칭호 색을 연하게 깐 배경 + 같은 색 글자 (글자는 살짝 어둡게 해서 노란색도 잘 읽히게)
    const c = data.color;
    return `<span class="badge-title ${effectClass}" style="color:${c}; color:color-mix(in srgb, ${c} 80%, black); background:${c}1f; border:1px solid ${c}${tier.bold ? '66' : '33'}; font-weight:${tier.bold ? 'bold' : 'normal'};"><span class="badge-title-icon">${data.icon}</span><span class="badge-title-text">${escapeHtml(titleName)}</span></span>`;
}

// 💰 큰 숫자는 줄여서: 1억 이상이면 1.23억 (그 아래는 106,386처럼 그대로)
function formatPoints(n) {
    n = Math.floor(n || 0);
    if (Math.abs(n) >= 100000000) return `${parseFloat((n / 100000000).toFixed(2))}억`;
    return n.toLocaleString();
}
// 📉 등락 금액은 더 짧게: 1만 이상이면 2,345.7만 / 1억 이상이면 1.23억
function formatChange(n) {
    n = Math.floor(n || 0);
    if (Math.abs(n) >= 100000000) return formatPoints(n);
    if (Math.abs(n) >= 10000) return `${parseFloat((n / 10000).toFixed(1)).toLocaleString()}만`;
    return n.toLocaleString();
}

// 🔥 애니메이션 효과 실현부 (폭죽 및 흔들림)
function triggerConfetti() {
    if (typeof confetti === 'function') {
        confetti({ particleCount: 150, spread: 80, origin: { y: 0.6 }, zIndex: 999999 });
    }
}
function triggerShake() {
    document.body.classList.add('shake-effect');
    setTimeout(() => { document.body.classList.remove('shake-effect'); }, 400);
}

if (!document.getElementById('global-loader')) {
    const loader = document.createElement('div');
    loader.id = 'global-loader';
    loader.innerHTML = '<div class="spinner"></div>';
    loader.style.cssText = "position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(255,255,255,0.6); z-index:99999; display:none; justify-content:center; align-items:center; backdrop-filter:blur(2px);";
    document.body.appendChild(loader);
}

window.showLoading = () => document.getElementById('global-loader').style.display = 'flex';
window.hideLoading = () => document.getElementById('global-loader').style.display = 'none';

// 🔒 닉네임 색은 #RRGGBB 형식일 때만 사용 (스크립트 주입 방지)
function safeColor(c) { return /^#[0-9a-fA-F]{6}$/.test(c || '') ? c : '#333d4b'; }
function escapeHtml(text) { if (!text) return ""; return text.toString().replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;"); }
function getCurrentTime() { const now = new Date(); return `${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`; }
function getFormattedDate(d) { const year = d.getFullYear(); const month = String(d.getMonth() + 1).padStart(2, '0'); const date = String(d.getDate()).padStart(2, '0'); return `${year}-${month}-${date}`; }

// 📊 오늘 00시(한국 시간) 주가. 서버가 그날 첫 변동 전에 저장해 둔 값(dayOpenPrice)을 써요.
//    오늘 날짜로 저장된 게 없으면 오늘은 아직 아무 변동이 없었다는 뜻이라 지금 주가가 곧 00시 주가예요.
function kstTodayStr() { return new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10); }
function getDayOpenPrice(profile) {
    if (!profile) return 0;
    if (profile.dayOpenDate === kstTodayStr() && typeof profile.dayOpenPrice === 'number') return profile.dayOpenPrice;
    return profile.price;
}
// 등락률(%)은 소수점 둘째 자리까지 (진짜 주식 앱처럼 +0.02%)
//    00시 주가가 마이너스였으면 그 크기 기준으로 (예: -200p → 500p는 +350%)
function changeRateStr(amt, base) { return base !== 0 ? ((amt / Math.abs(base)) * 100).toFixed(2) : '0.00'; }

const defaultProfile = { name: "", profileImage: "", emoji: "👨‍💻", price: 20000, basePrice: 20000, maxPrice: 20000, status: 'active', goodTickets: 2, badTickets: 2, lastDailyAttendance: null, weeklyTicketsClaimed: false, lastDailyAdBonus: null, lastAdTicketMonday: null, badges: [], stats: { goodGiven: 0, badGiven: 0, trialCount: 0 }, nameColor: "#333d4b", priceHistory: [], timeHistory: [], pending_evals: [], defense_count: 0, defense_month: "", roomAliases: {}, shieldCount: 0, anonTickets: 0, profileTheme: 'none', ownedThemes: ['none'] };
let myProfile = null; let myNotifications = []; let myRooms = []; let globalRanking = []; let clubRanking = []; let myClubRanks = []; let rankingTab = 'user'; let currentRoomCode = null; let currentAdRewardType = null; let adInterval = null; let currentSelectedFriend = null; let evalState = { type: null, intensity: null, p1: 0, p2: 0, p3: 0 }; let calYear = new Date().getFullYear(); let calMonth = new Date().getMonth(); let calSelectedDate = getFormattedDate(new Date());

const DEFAULT_AVATARS = [ 'https://api.dicebear.com/7.x/bottts/svg?seed=Felix&backgroundColor=b6e3f4', 'https://api.dicebear.com/7.x/bottts/svg?seed=Aneka&backgroundColor=c0aede', 'https://api.dicebear.com/7.x/bottts/svg?seed=Oliver&backgroundColor=ffd5dc', 'https://api.dicebear.com/7.x/bottts/svg?seed=Sophie&backgroundColor=d1d4f9', 'https://api.dicebear.com/7.x/bottts/svg?seed=Jack&backgroundColor=ffdfbf', 'https://api.dicebear.com/7.x/bottts/svg?seed=Mia&backgroundColor=b6e3f4', 'https://api.dicebear.com/7.x/bottts/svg?seed=Leo&backgroundColor=c0aede', 'https://api.dicebear.com/7.x/bottts/svg?seed=Chloe&backgroundColor=ffd5dc', 'https://api.dicebear.com/7.x/bottts/svg?seed=Sam&backgroundColor=d1d4f9', 'https://api.dicebear.com/7.x/bottts/svg?seed=Zoe&backgroundColor=ffdfbf' ];

function showToast(msg) { const toast = document.getElementById('toast'); if(toast) { toast.textContent = msg; toast.classList.add('show'); setTimeout(() => { toast.classList.remove('show'); }, 3000); } }

window.copyInviteLink = function(code) {
    const link = window.location.origin + '/?join=' + encodeURIComponent(code);
    const room = myRooms.find(r => r.room_code === code);
    const roomName = room ? room.room_name : '';
    const text = `💰 친구코인 ${roomName ? `[${roomName}] ` : ''}클럽에 초대할게!\n👉 ${link}\n🔑 초대 코드: ${code}`;
    if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(() => showToast("🔗 초대 문구 복사 완료! 카톡에 붙여넣기 하세요"));
    } else {
        const textArea = document.createElement("textarea"); textArea.value = text; document.body.appendChild(textArea); textArea.select(); document.execCommand("Copy"); textArea.remove(); showToast("🔗 초대 문구 복사 완료! 카톡에 붙여넣기 하세요");
    }
};

function getAvatarHtml(person, size = 'small') { 
    const sizePx = size === 'large' ? '100px' : '40px'; 
    const radius = size === 'large' ? '24px' : '14px'; 
    const isDelisted = person.status === 'delisted'; 
    const filter = isDelisted ? 'grayscale(100%) opacity(50%)' : 'none'; 
    const themeClass = (person.profileTheme && person.profileTheme !== 'none') ? `theme-${escapeHtml(person.profileTheme)}` : '';
    
    let inner = '';
    if (person.profileImage) {
        inner = `<img src="${escapeHtml(person.profileImage)}" style="width:100%; height:100%; border-radius:${radius}; object-fit:cover; display:inline-block; vertical-align:middle; background:#f2f4f6;">`;
    } else {
        inner = `<span style="display:inline-block; width:100%; height:100%; line-height:${sizePx}; text-align:center; font-size:${size === 'large' ? '50px' : '20px'}; background:#f9fafb; border-radius:${radius}; vertical-align:middle;">${isDelisted ? '💀' : person.emoji || '👤'}</span>`;
    }

    return `<div class="${themeClass}" style="width:${sizePx}; height:${sizePx}; border-radius:${radius}; filter:${filter}; display:inline-block; vertical-align:middle; background:white; ${themeClass ? '' : 'box-shadow: 0 2px 8px rgba(0,0,0,0.1);'}">${inner}</div>`;
}

// 📰 오늘의 이벤트 (서버가 매일 뽑음). 평가 배수는 서버 계산과 같아요: 👼 천사의 날 호평 1.5배, 🐻 베어 마켓 악평 1.5배
let dailyEvent = { id: 'none', msg: '' };
const EVENT_STYLE = { bull: ['#fff4e5', '#e67700'], bear: ['#eaf2ff', '#1c64d9'], angel: ['#fff0f3', '#e03158'], none: ['#f2f4f6', '#6b7684'] };
function evalMultiplier(type) { return (type === 'good' && dailyEvent.id === 'angel') || (type === 'bad' && dailyEvent.id === 'bear') ? 1.5 : 1; }
function dailyEventBannerHtml() {
    if (!dailyEvent.msg) return '';
    const [bg, fg] = EVENT_STYLE[dailyEvent.id] || EVENT_STYLE.none;
    return `<div style="background:${bg}; color:${fg}; padding:12px 14px; border-radius:12px; margin-bottom:16px; font-size:13px; font-weight:bold; line-height:1.5;">📰 오늘의 이벤트<br><span style="font-weight:normal;">${escapeHtml(dailyEvent.msg)}</span></div>`;
}

function updateTicker() { 
    const tickerEl = document.getElementById('ticker-text'); 
    if(!tickerEl || !myProfile || globalRanking.length === 0) return; 
    const rankText = `👑 전국 1위: ${escapeHtml(globalRanking[0].name)} (${Math.floor(globalRanking[0].price||0).toLocaleString()}p)`; 
    const megaText = globalMegaphone ? `&nbsp;&nbsp;&nbsp;&nbsp; | &nbsp;&nbsp;&nbsp;&nbsp; 📢 ${escapeHtml(globalMegaphone)}` : `&nbsp;&nbsp;&nbsp;&nbsp; | &nbsp;&nbsp;&nbsp;&nbsp; 🔔 [공지] 아이템 상점 오픈! 무지개 반사로 악평을 방어하세요!`; 
    const eventText = dailyEvent.msg ? `${escapeHtml(dailyEvent.msg)}&nbsp;&nbsp;&nbsp;&nbsp; | &nbsp;&nbsp;&nbsp;&nbsp; ` : '';
    tickerEl.innerHTML = `[글로벌 시황] ${eventText}${rankText}${megaText}`; 
}

function saveData() {
    updateTicker(); 
    if (!myEmail) return; 
    fetch(`${BACKEND_URL}/api/save`, { method: "POST", headers: { "Content-Type": "application/json", "Authorization": `Bearer ${localStorage.getItem('fc_id_token')}` }, body: JSON.stringify({ profile: myProfile, noti: myNotifications }) }).catch(err => console.error(err)); 
}

// 🔔 안 읽은 알림: 서버가 세어 준 수(noti_unread) + 대기 중인 악평 수를 하단 '알림' 탭에 빨간 동그라미로
let notiUnread = 0;        // 아직 안 본 알림 수
let notiHighlight = 0;     // 알림 탭에서 'NEW'로 표시할 맨 위 알림 수
let notiSeenAt = 0;        // 마지막으로 '읽음' 처리가 끝난 시각 (요청 중이면 Infinity)
function readNotiState(d, fetchStart = Date.now()) {
    if (!d || d.isNewUser || d.status === 'unauthenticated') return;
    // '읽음' 처리 전에 출발한 응답이면 옛날 숫자라서 무시해요
    let unread = fetchStart < notiSeenAt ? 0 : (Number(d.noti_unread) || 0);
    const onNotiTab = document.querySelector('#noti-view.view-active');
    if (onNotiTab && unread > 0) { notiHighlight += unread; unread = 0; markNotiSeen(); }
    notiUnread = unread;
    updateNotiBadge(((d.profile && d.profile.pending_evals) || []).length);
}
function updateNotiBadge(pendingCount) {
    const badge = document.getElementById('noti-badge'); if (!badge) return;
    if (pendingCount === undefined) pendingCount = ((myProfile && myProfile.pending_evals) || []).length;
    const total = notiUnread + pendingCount;
    badge.style.display = total > 0 ? 'block' : 'none';
    badge.textContent = total > 99 ? '99+' : String(total);
}
function markNotiSeen() {
    notiSeenAt = Infinity;
    fetch(`${BACKEND_URL}/api/noti/seen`, { method: 'POST', headers: { 'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` } })
        .catch(err => console.error(err))
        .finally(() => { notiSeenAt = Date.now(); });
}

function updateNavIcons() {
    const navItems = document.querySelectorAll('.nav-item');
    const icons = { 'home': '📈', 'meeting': '⚖️', 'ranking': '🏆', 'noti': '🔔', 'profile': '👤' };
    navItems.forEach((item, index) => {
        const tabKeys = ['home', 'meeting', 'ranking', 'noti', 'profile'];
        const key = tabKeys[index];
        const iconSpan = item.querySelector('.nav-icon');
        iconSpan.innerHTML = `<span style="font-size:24px;">${icons[key]}</span>`;
    });
}

function switchTab(tabName) {
    if(!myProfile) return;
    document.querySelectorAll('.view').forEach(v => { v.classList.remove('view-active'); });
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    const targetView = document.getElementById(tabName + '-view'); 
    if (targetView) targetView.classList.add('view-active');
    
    const tabIndex = { 'home': 0, 'meeting': 1, 'ranking': 2, 'noti': 3, 'profile': 4 }[tabName];
    const navItems = document.querySelectorAll('.nav-item'); 
    if (navItems[tabIndex]) navItems[tabIndex].classList.add('active');
    
    updateNavIcons();
    
    if (tabName === 'home') renderHome(); 
    if (tabName === 'meeting') renderMeeting(); 
    if (tabName === 'ranking') renderRanking(); 
    if (tabName === 'noti') {
        if (!document.querySelector('#noti-view.view-active.was-open')) notiHighlight = notiUnread;
        targetView.classList.add('was-open');
        if (notiUnread > 0) markNotiSeen();
        notiUnread = 0; updateNotiBadge();
        renderNoti();
    } else {
        const nv = document.getElementById('noti-view'); if (nv) nv.classList.remove('was-open');
        notiHighlight = 0;
    }
    if (tabName === 'profile') renderProfile();
    forceSync();
}

window.changeRoomAlias = function(roomCode, originalName) {
    if (!myProfile.roomAliases) myProfile.roomAliases = {};
    const currentName = myProfile.roomAliases[roomCode] || originalName;
    const newName = prompt(`나만의 클럽 별명을 설정하세요.\n(원래 이름: ${originalName})\n\n※ 내용을 비워두시면 복구됩니다.`, currentName);
    if (newName === null) return; 
    if (newName.trim() === "" || newName.trim() === originalName) { 
        delete myProfile.roomAliases[roomCode]; 
        showToast("원래 이름으로 복구되었습니다."); 
    } else { 
        myProfile.roomAliases[roomCode] = newName.trim(); 
        showToast("방 별명이 변경되었습니다! ✨"); triggerConfetti();
    }
    saveData(); 
    renderHome();
};

window.changeCalMonth = function(offset) { calMonth += offset; if(calMonth < 0) { calMonth = 11; calYear--; } if(calMonth > 11) { calMonth = 0; calYear++; } renderHome(); }; 
window.selectCalDate = function(dStr) { calSelectedDate = dStr; renderHome(); }; 
window.handleDatePickerChange = function(val) { if(!val) return; const d = new Date(val); calYear = d.getFullYear(); calMonth = d.getMonth(); calSelectedDate = val; renderHome(); };

window.openAddEventModal = function(dateStr) { 
    let modal = document.getElementById('event-modal'); 
    if(!modal) { 
        modal = document.createElement('div'); 
        modal.id = 'event-modal'; 
        modal.style.cssText = "position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.5); z-index:9999; display:none; justify-content:center; align-items:center;"; 
        document.body.appendChild(modal); 
    } 
    modal.innerHTML = ` 
        <div style="background:white; padding:25px; border-radius:20px; width:85%; max-width:340px; text-align:left; box-shadow: 0 10px 25px rgba(0,0,0,0.2);"> 
            <h3 style="margin-top:0; color:#333d4b; text-align:center; font-size:18px;">📅 일정 추가</h3> 
            <label style="font-size:12px; font-weight:bold; color:#4e5968; display:block; margin-bottom:6px;">1. 일정 내용</label> 
            <input type="text" id="event-title-input" placeholder="예: 부산 2박 3일 여행" style="width:100%; padding:12px; border:1px solid #e5e8eb; border-radius:10px; margin-bottom:15px; box-sizing:border-box; outline:none; font-family:sans-serif;"> 
            <div style="display:flex; gap:10px; margin-bottom:20px;"> 
                <div style="flex:1;"> 
                    <label style="font-size:12px; font-weight:bold; color:#4e5968; display:block; margin-bottom:6px;">시작일</label> 
                    <input type="date" id="event-start-input" value="${dateStr}" style="width:100%; padding:10px; border:1px solid #e5e8eb; border-radius:10px; box-sizing:border-box; outline:none; font-family:sans-serif; font-size:13px;"> 
                </div> 
                <div style="flex:1;"> 
                    <label style="font-size:12px; font-weight:bold; color:#4e5968; display:block; margin-bottom:6px;">종료일</label> 
                    <input type="date" id="event-end-input" value="${dateStr}" style="width:100%; padding:10px; border:1px solid #e5e8eb; border-radius:10px; box-sizing:border-box; outline:none; font-family:sans-serif; font-size:13px;"> 
                </div> 
            </div> 
            <div style="display:flex; gap:10px;"> 
                <button onclick="document.getElementById('event-modal').style.display='none'" style="flex:1; padding:12px; background:#f2f4f6; border:none; border-radius:10px; font-weight:bold; color:#8b95a1; cursor:pointer;">취소</button> 
                <button onclick="submitNewEvent()" style="flex:1; padding:12px; background:#3182f6; border:none; border-radius:10px; font-weight:bold; color:white; cursor:pointer;">추가하기</button> 
            </div> 
        </div> 
    `; 
    modal.style.display = 'flex'; 
};

// 🎲 주사위 홀짝 도박 (미니게임 창에서 홀/짝 버튼으로 호출)
window.rollDice = async function(guess) {
    if (guess !== "홀" && guess !== "짝") return;
    showLoading();
    try {
        const res = await fetch(`${BACKEND_URL}/api/room/gamble`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` },
            body: JSON.stringify({ room_code: currentRoomCode, email: myEmail, guess: guess })
        });
        const data = await res.json();
        if (data.status !== 'success') { alert(data.message); return; }
        const win = data.message.includes('승리');
        if (win) triggerConfetti(); else triggerShake();
        await forceSync();
        showDiceGame({ guess, win, message: data.message });
    } catch(e) { alert("통신 오류"); } finally { hideLoading(); }
};

// ===== 주간 클럽 미션 카드 =====
const MISSION_HINTS = {
    club_attendance: "아래 📅 출석 버튼을 하루 1번 누르면 1회씩 올라가요. (매일 아침 8시 초기화) 7일 개근하면 보상 1.5배!",
    use_eval_tickets: "이 클럽 친구에게 호평·악평권을 쓰면 1회씩 올라가요. (평가권은 모든 클럽 공용)",
    use_megaphone: "이 클럽 라운지에서 📢 클럽 확성기로 메시지를 보내면 1회씩 올라가요.",
    gamble_play: "클럽 미니게임의 🎮 게임하기 → 🎲 홀짝 도박에서 배팅하면 이기든 지든 1판씩 올라가요.",
    club_savings: "아래 🐷 적금 버튼으로 포인트를 넣어요. 1인은 목표의 절반까지, 하루 1,000p까지! 성공하면 넣은 돈 + 이자 20%, 실패해도 원금은 돌려받아요.",
    all_attend_days: "클럽원 80% 이상이 📅 클럽 출석한 날이 1일씩 쌓여요. 보상은 각자 출석한 날 수만큼 나눠요.",
    diverse_eval: "이 클럽에서 평가한 '서로 다른 친구' 수만큼 올라가요. 같은 친구를 여러 번 평가해도 1명이에요.",
    minigame_play: "클럽 미니게임에 참가하면 하루 1번 올라가요."
};

function missionPercent(m) {
    if (!m || !m.target_score) return 0;
    return Math.min(Math.floor((m.total_score / m.target_score) * 100), 100);
}

// 미션 단위에 맞게 숫자 표시 (예: 3회, 1,200p)
function missionAmount(m, n) {
    const unit = (m && m.unit) || "회";
    return unit === "p" ? `${Math.floor(n || 0).toLocaleString()}p` : `${n || 0}${unit}`;
}

function formatRemaining(isoEnd) {
    const ms = new Date(isoEnd).getTime() - Date.now();
    if (!isoEnd || isNaN(ms)) return "";
    if (ms <= 0) return "곧 정산";
    const totalMin = Math.floor(ms / 60000);
    const d = Math.floor(totalMin / 1440), h = Math.floor((totalMin % 1440) / 60), min = totalMin % 60;
    if (d > 0) return `${d}일 ${h}시간 남음`;
    if (h > 0) return `${h}시간 ${min}분 남음`;
    return `${min}분 남음`;
}

function renderMissionCard(room) {
    const m = room.current_mission;
    if (!m) {
        const reason = room.members.length < 2 ? "클럽원이 2명 이상이면 매주 월요일 08시에 미션이 시작돼요." : "다음 미션을 준비 중이에요. 잠시 후 다시 확인해 주세요.";
        return `<div style="background:#f9fafb; border:1px dashed #d1d6db; border-radius:16px; padding:14px; margin-bottom:20px; font-size:13px; color:#8b95a1; text-align:center;">🔥 주간 클럽 미션<br><span style="font-size:12px;">${reason}</span></div>`;
    }
    const pct = missionPercent(m);
    const done = m.total_score >= m.target_score;
    const mine = m.my_contribution || 0;
    const contribSum = Object.values(m.contributions || {}).reduce((a, c) => a + (c > 0 ? c : 0), 0);
    // 보상은 '목표 달성 시점'의 기여 합계에서 내 몫만큼 (목표에 딱 닿으면 합계 = 목표. 전원 출석의 날만 출석일 합계 기준)
    const shareBase = m.type === 'all_attend_days' ? contribSum : m.target_score;
    const myShare = shareBase > 0 ? mine / shareBase : 0;
    const expectedP = Math.floor((m.reward_points || 0) * myShare);
    const expectedT = Math.floor((m.reward_tickets || 0) * myShare);
    const hint = MISSION_HINTS[m.type] || "";

    // 참여자 기여도 (많이 한 순서)
    const nameOf = (email) => { const p = room.members.find(x => x.email === email); return p ? p.name : "나간 멤버"; };
    const chips = Object.entries(m.contributions || {}).filter(([, c]) => c > 0).sort((x, y) => y[1] - x[1]).map(([email, c]) =>
        `<span style="background:rgba(255,255,255,${email === myEmail ? '0.35' : '0.18'}); padding:3px 8px; border-radius:10px; font-size:11px; font-weight:bold;">${escapeHtml(nameOf(email))} ${missionAmount(m, c)}</span>`
    ).join('');

    const rewardText = [m.reward_points ? `💰 ${Math.floor(m.reward_points).toLocaleString()}p` : "", m.reward_tickets ? `🎫 평가권 각 ${m.reward_tickets}장` : ""].filter(Boolean).join(" + ");
    const statusBox = done
        ? `<div style="background:rgba(255,255,255,0.95); color:#1565c0; border-radius:10px; padding:10px; font-size:12px; font-weight:bold; margin-top:12px; text-align:center;">🎉 목표 달성! 월요일 08시에 기여도만큼 보상이 지급돼요.<br><span style="font-weight:normal;">내 예상 보상: ${expectedP.toLocaleString()}p${expectedT ? ` / 평가권 각 ${expectedT}장` : ''}</span></div>`
        : `<div style="font-size:12px; margin-top:12px; line-height:1.5;">🙋 내 기여: <b>${missionAmount(m, mine)}</b>${contribSum > 0 ? ` (${Math.round(myShare * 100)}%) · 지금 달성하면 예상 보상 ${expectedP.toLocaleString()}p${expectedT ? ` / 평가권 각 ${expectedT}장` : ''}` : ' · 첫 기여를 해보세요!'}</div>`;

    return `
        <div id="mission-card" style="background: linear-gradient(135deg, #3182f6, #1565c0); border-radius:16px; padding:16px; margin-bottom:20px; color:white; box-shadow:0 4px 10px rgba(49,130,246,0.2);">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; gap:8px;">
                <div style="font-size:12px; font-weight:bold; background:rgba(255,255,255,0.2); padding:4px 8px; border-radius:8px;">🔥 주간 클럽 미션</div>
                <div style="font-size:12px; font-weight:bold;">⏰ ${formatRemaining(m.ends_at)}</div>
            </div>
            <div style="font-weight:bold; font-size:17px; margin-bottom:4px;">${escapeHtml(m.name)}</div>
            <div style="font-size:12px; color:#e3f2fd; margin-bottom:6px; line-height:1.4;">${escapeHtml(m.description)}</div>
            ${hint ? `<div style="font-size:12px; background:rgba(0,0,0,0.15); padding:8px 10px; border-radius:8px; margin-bottom:12px; line-height:1.4;">💡 ${hint}</div>` : ''}
            <div style="background:rgba(255,255,255,0.25); height:12px; border-radius:6px; overflow:hidden; margin-bottom:6px;">
                <div style="background:white; height:100%; width:${pct}%; border-radius:6px; transition:width 0.5s ease-in-out;"></div>
            </div>
            <div style="display:flex; justify-content:space-between; font-size:12px; font-weight:bold;">
                <span>${done ? '✅ 달성 완료' : `진행도 ${pct}%`}</span>
                <span>${missionAmount(m, m.total_score)} / ${missionAmount(m, m.target_score)}</span>
            </div>
            <div style="font-size:11px; color:#e3f2fd; margin-top:8px;">🎁 달성 보상(기여도만큼 나눔): ${rewardText || '없음'}</div>
            ${chips ? `<div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:10px;">${chips}</div>` : ''}
            ${statusBox}
            ${m.type === 'club_savings' && !done ? `<button onclick="depositSavings()" style="width:100%; margin-top:10px; background:white; color:#1565c0; border:none; padding:10px; border-radius:10px; font-weight:bold; font-size:13px; cursor:pointer;">🐷 클럽 금고에 넣기 (내가 더 넣을 수 있는 금액 ${missionAmount(m, Math.max(0, Math.min(m.target_score - m.total_score, Math.ceil(m.target_score / 200) * 100 - (m.my_contribution || 0))))})</button>` : ''}
        </div>
    `;
}

// 📅 클럽 출석 버튼 (클럽마다 하루 1번, 아침 8시 초기화)
function renderClubAttendance(room) {
    const count = (room.attendance_today || []).length, total = room.members.length;
    const done = room.i_attended_today;
    return `<button onclick="attendClub()" ${done ? 'disabled' : ''} style="width:100%; margin-bottom:20px; background:${done ? '#f2f4f6' : '#333d4b'}; color:${done ? '#8b95a1' : 'white'}; border:none; padding:12px; border-radius:12px; font-weight:bold; font-size:14px; cursor:${done ? 'default' : 'pointer'};">
        ${done ? '✅ 오늘 클럽 출석 완료' : '📅 오늘 클럽 출석하기 (+20p)'} <span style="font-weight:normal; font-size:12px;">(오늘 ${count}/${total}명)</span></button>`;
}

async function postRoomAction(path, body) {
    showLoading();
    try {
        const res = await fetch(`${BACKEND_URL}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` },
            body: JSON.stringify(body)
        });
        const data = await res.json();
        if (data.status === 'success') { showToast(data.message); await forceSync(); }
        else alert(data.message);
    } catch(e) { alert("통신 오류"); } finally { hideLoading(); }
}

// N빵 금액 칸: 숫자만 남기고 1,000 단위 쉼표를 넣어요 (화살표 버튼 없는 일반 글자 칸)
window.formatMoneyInput = function(el) {
    const digits = el.value.replace(/[^0-9]/g, '').replace(/^0+/, '').slice(0, 8);
    el.value = digits ? Number(digits).toLocaleString('ko-KR') : '';
};

window.attendClub = () => postRoomAction('/api/room/attend', { room_code: currentRoomCode });

window.depositSavings = function() {
    const input = prompt("클럽 금고에 넣을 포인트를 입력하세요. (100p 단위)\n한 사람은 목표의 절반까지, 하루 1,000p까지 넣을 수 있어요.\n목표를 채우면 월요일에 넣은 돈 + 이자 20%를 기여한 만큼 돌려받아요.\n실패해도 원금은 돌려받아요.");
    if (!input) return;
    const amount = parseInt(input.replace(/[^0-9]/g, ''), 10);
    if (!amount || amount % 100 !== 0) { alert("100p 단위 숫자로 입력해 주세요."); return; }
    postRoomAction('/api/room/savings', { room_code: currentRoomCode, amount });
};

function renderHome() {
    const list = document.getElementById('friend-list'); if(!list) return;
    
    if (!currentRoomCode) { 
        let html = dailyEventBannerHtml() + `
            <div style="display:flex; gap:10px; margin-bottom:20px;">
                <button onclick="createNewRoom()" style="flex:1; padding:15px; background:#333d4b; color:white; border-radius:12px; font-weight:bold; border:none; cursor:pointer; box-shadow:0 4px 6px rgba(0,0,0,0.1); display:flex; align-items:center; justify-content:center; gap:6px;">
                    <span style="font-size:18px;">➕</span> 새 클럽 개설
                </button>
                <button onclick="joinExistingRoom()" style="flex:1; padding:15px; background:#e8f5e9; color:#2e7d32; border-radius:12px; font-weight:bold; border:none; cursor:pointer; box-shadow:0 4px 6px rgba(0,0,0,0.05); display:flex; align-items:center; justify-content:center; gap:6px;">
                    <span style="font-size:18px;">🔑</span> 코드로 입장
                </button>
            </div>
            <h3 style="color:#333d4b; margin-top:0; font-size:16px;">내 투자 클럽 목록</h3>
        `;
        
        if (myRooms.length === 0) { 
            html += `<div style="text-align:center; padding:50px 20px; color:#8b95a1; background:#f9fafb; border-radius:16px;">가입된 투자 클럽이 없습니다.</div>`; 
        } else { 
            html += myRooms.map(r => {
                const displayRoomName = (myProfile.roomAliases && myProfile.roomAliases[r.room_code]) ? myProfile.roomAliases[r.room_code] : r.room_name;
                const aliasTag = (myProfile.roomAliases && myProfile.roomAliases[r.room_code]) ? '<span style="font-size:10px; font-weight:normal; color:#8b95a1; background:#f2f4f6; padding:2px 4px; border-radius:4px; margin-left:4px;">내 별명</span>' : '';
                const avatars = r.members.slice(0, 4).map((m, i) => { 
                    const inner = m.profileImage ? `<img src="${escapeHtml(m.profileImage)}" style="width:100%; height:100%; object-fit:cover;">` : `<div style="width:100%; height:100%; display:flex; align-items:center; justify-content:center; background:#f9fafb; font-size:12px;">${m.status==='delisted'?'💀':'👤'}</div>`; 
                    const themeClass = (m.profileTheme && m.profileTheme !== 'none') ? `theme-${escapeHtml(m.profileTheme)}` : '';
                    return `<div class="${themeClass}" style="width:24px; height:24px; border-radius:50%; border:2px solid white; margin-left:${i===0?'0':'-8px'}; position:relative; z-index:${10-i}; overflow:hidden; display:inline-block; vertical-align:middle; box-shadow:0 1px 3px rgba(0,0,0,0.1); background:white;">${inner}</div>`; 
                }).join('');
                const extraMembers = r.members.length > 4 ? `<div style="width:24px; height:24px; border-radius:50%; border:2px solid white; margin-left:-8px; position:relative; z-index:5; background:#f2f4f6; color:#8b95a1; font-size:10px; font-weight:bold; display:inline-flex; align-items:center; justify-content:center; box-shadow:0 1px 3px rgba(0,0,0,0.1); vertical-align:middle;">+${r.members.length-4}</div>` : '';
                
                return `
                    <div onclick="enterRoom('${r.room_code}')" class="info-card" style="cursor:pointer; margin-bottom:12px; display:flex; justify-content:space-between; align-items:center; border:2px solid transparent; transition:0.2s;" onmouseover="this.style.borderColor='#3182f6'" onmouseout="this.style.borderColor='transparent'">
                        <div>
                            <div style="font-weight:bold; font-size:16px; color:#333d4b; margin-bottom:6px;">${escapeHtml(displayRoomName)}${aliasTag}</div>
                            <div style="display:flex; align-items:center; gap:8px; font-size:12px; color:#8b95a1;">
                                <div style="display:flex; align-items:center;">${avatars}${extraMembers}</div>
                                <span>👥 ${r.members.length}명 &nbsp;|&nbsp; 🔑 <span style="color:#3182f6; font-weight:bold;">${r.room_code}</span></span>
                            </div>
                            ${r.current_mission ? `<div style="margin-top:6px; font-size:11px; font-weight:bold; color:#1565c0; background:#e8f1fd; display:inline-block; padding:3px 8px; border-radius:6px;">🔥 ${escapeHtml(r.current_mission.name)} · ${missionPercent(r.current_mission)}%${r.current_mission.total_score >= r.current_mission.target_score ? ' ✅' : ''}</div>` : ''}
                        </div>
                        <div style="color:#3182f6; font-size:20px;">👉</div>
                    </div>
                `;
            }).join(''); 
        }
        list.innerHTML = html;
    } else { 
        const room = myRooms.find(r => r.room_code === currentRoomCode); 
        if (!room) { currentRoomCode = null; renderHome(); return; }
        const displayRoomName = (myProfile.roomAliases && myProfile.roomAliases[room.room_code]) ? myProfile.roomAliases[room.room_code] : room.room_name;
        
        let html = `
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:20px; background:#f2f4f6; padding:15px; border-radius:16px;">
                <button onclick="exitRoomView()" style="background:white; border:1px solid #e5e8eb; padding:8px 12px; border-radius:8px; font-size:14px; cursor:pointer; font-weight:bold; color:#4e5968; display:flex; align-items:center; gap:4px;">🔙 로비</button>
                <div style="text-align:right;">
                    <div style="font-weight:bold; color:#333d4b; font-size:16px; display:flex; align-items:center; justify-content:flex-end; gap:5px;">
                        ${escapeHtml(displayRoomName)}
                        <button onclick="changeRoomAlias('${room.room_code}', '${escapeHtml(room.room_name)}')" style="background:none; border:none; cursor:pointer; font-size:15px; padding:0; outline:none;" title="방 별명 변경">✏️</button>
                    </div>
                    <div style="font-size:12px; color:#8b95a1; margin-top:4px; display:flex; align-items:center; justify-content:flex-end; gap:5px;">
                        초대 코드: <span style="color:#3182f6; font-weight:bold;">${room.room_code}</span>
                        <button onclick="copyInviteLink('${room.room_code}')" style="background:#e8f5e9; color:#2e7d32; border:none; padding:3px 8px; border-radius:6px; font-size:10px; font-weight:bold; cursor:pointer; display:flex; align-items:center; gap:2px;">🔗 복사</button>
                    </div>
                </div>
            </div>
        `; // 🔥 1. 여기서 상단 헤더 텍스트 덩어리를 안전하게 닫아줍니다.

        // 🔥 2. 주간 미션 카드 (진척도·남은 시간·내 기여도·참여자)
        html += renderMissionCard(room);
        html += renderClubAttendance(room);

        // 🔥 3. 여기서부터 다시 클럽 라운지 텍스트를 이어붙입니다. (수환님이 찾으신 세 줄이 안전하게 복구되었습니다!)
        html += `
            <div style="background:#f9fafb; border-radius:16px; padding:15px; margin-bottom:20px; border:1px solid #eee;">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                    <div style="font-size:14px; font-weight:bold; color:#333d4b; display:flex; align-items:center; gap:4px;">💬 클럽 라운지</div>
                    <button onclick="refreshChat()" style="background:none; border:none; color:#3182f6; font-size:12px; cursor:pointer; font-weight:bold; display:flex; align-items:center; gap:4px;">🔄 새로고침</button>
                </div>
                <div id="chat-box" style="height:150px; overflow-y:auto; background:white; padding:10px; border-radius:10px; margin-bottom:10px; border:1px solid #e5e8eb; font-size:13px; display:flex; flex-direction:column; gap:8px;">
                ${room.messages && room.messages.length > 0 ? room.messages.map(m => { 
                    if(m.sender_email === 'system') { 
                        return `<div style="text-align:center; margin:8px 0;"><span style="font-size:11px; background:#fff3e0; color:#e65100; padding:6px 10px; border-radius:12px; font-weight:bold; display:inline-block;">${escapeHtml(m.message)}</span></div>`; 
                    }
                    const isMe = m.sender_email === myEmail; 
                    const isMega = m.is_megaphone; 
                    
                    // 선셋 그라데이션 배경
                    const bubbleBg = isMega ? 'linear-gradient(135deg, #ff9a44, #fc6076)' : (isMe ? '#3182f6' : '#f2f4f6');
                    const bubbleColor = (isMega || isMe) ? 'white' : '#333d4b';
                    
                    // 🔥 변경된 부분: 확성기일 경우 mega-sparkle 클래스를 부여하고, 일반 스타일은 테두리와 굵기만 잡아줍니다.
                    const megaClass = isMega ? 'mega-sparkle' : '';
                    const megaStyle = isMega ? 'border: 1px solid #ffdac1; font-weight: bold;' : 'border: 1px solid transparent; font-weight: normal;';
                    
                    return `
                        <div style="text-align:${isMe ? 'right' : 'left'};">
                            <span style="font-size:11px; color:#8b95a1; margin-right:5px;">${isMe?'':escapeHtml(m.sender_name)}</span>
                            <!-- 🔥 class 영역에 megaClass 변수가 삽입되었습니다 -->
                            <div class="${megaClass}" style="display:inline-block; padding:8px 12px; border-radius:12px; background:${bubbleBg}; color:${bubbleColor}; ${megaStyle} max-width:80%; word-break:break-all;">
                                ${escapeHtml(m.message)}
                            </div>
                        </div>
                    `; 
                }).join('') : '<div style="text-align:center; color:#8b95a1; margin-top:50px;">채팅이 없습니다. 첫 인사를 남겨보세요!</div>'}
                </div>
                <div style="display:flex; gap:8px;">
                    
                    <!-- 클럽 확성기 버튼 -->
                    <button onclick="sendMegaphoneChat()" style="background:#f39c12; color:white; border:none; padding:6px 10px; border-radius:8px; font-weight:bold; cursor:pointer;" title="클럽 확성기 사용">📢 ${myProfile.clubMegaphones || 0}</button>
                    
                    <input id="chat-input" type="text" placeholder="메시지 입력..." style="flex:1; padding:10px; border:1px solid #e5e8eb; border-radius:8px; outline:none;" onkeypress="if(event.key==='Enter') sendChat()">
                    <button onclick="sendChat()" style="background:#333d4b; color:white; border:none; padding:10px 15px; border-radius:8px; font-weight:bold; cursor:pointer;">전송</button>
                </div>
            </div>
        `;
        
        html += renderMinigameList(room);
        html += getCalendarHtml(room);
        html += `<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:15px;"><h3 style="color:#333d4b; margin:0; font-size:15px;">참여자 목록 (${room.members.length}명)</h3></div>`;
        
        html += room.members.map(f => { 
            const isMe = f.email === myEmail; const isDelisted = f.status === 'delisted'; 
            const clickEvent = !isMe ? `onclick="openFriendDetail('${f.email}')"` : ""; 
            const cardStyle = isDelisted ? "background: #f2f2f2; opacity: 0.6; cursor:pointer;" : (isMe ? "background: #f0f8ff; border: 1px solid #cce5ff;" : "cursor: pointer; transition: 0.2s; box-shadow:0 2px 4px rgba(0,0,0,0.05);"); 
            const yPrice = getDayOpenPrice(f); const cAmt = f.price - yPrice; const cRate = changeRateStr(cAmt, yPrice); 
            const cColor = cAmt > 0 ? '#ff3b30' : (cAmt < 0 ? '#3182f6' : '#8b95a1'); const cSign = cAmt > 0 ? '+' : '';
            
            const delistedLabel = `<span style="color:#ff3b30; font-size:12px; font-weight:bold; margin-left:4px; display:inline-flex; align-items:center; gap:2px;">💀 상장폐지</span>`;
            const priceHtml = isDelisted ? '-' : `${formatPoints(f.price)}p<br><span style="font-size:11px; color:${cColor}; font-weight:normal;">${cSign}${formatChange(cAmt)}p (${cSign}${cRate}%)</span>`;
            
            // 🔥 수정된 부분: 통합 칭호 시스템 적용 및 불필요한 흔적 제거
            const displayTitle = f.equippedTitle ? getTitleHtml(f.equippedTitle) : '';

            return `
                <div class="info-card" style="display: flex; justify-content: space-between; align-items: center; ${cardStyle}" ${clickEvent}>
                    <div style="display: flex; align-items: center; gap: 15px; flex:1; min-width:0;">
                        <span style="flex-shrink:0; display:inline-flex;">${getAvatarHtml(f, 'small')}</span>
                        <div style="flex:1; min-width:0; text-align:left;">
                            ${displayTitle ? `<div style="display:flex; min-width:0; margin-bottom:3px;">${displayTitle}</div>` : ''}
                            <div style="display:flex; align-items:center; gap:4px; min-width:0; font-size: 16px; font-weight: bold;">
                                <span style="color: ${safeColor(f.nameColor)}; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(f.name)}</span>
                                ${isMe ? '<span style="flex-shrink:0; font-size:11px; background:#3182f6; color:white; padding:2px 6px; border-radius:4px;">나</span>' : ''}
                                ${isDelisted ? delistedLabel.replace('display:inline-flex', 'flex-shrink:0; display:inline-flex') : ''}
                            </div>
                        </div>
                    </div>
                    <div class="num" style="flex-shrink:0; margin-left:10px; white-space:nowrap; text-align: right; font-size: 16px; font-weight: bold; color: #333d4b;">${priceHtml}</div>
                </div>
            `;
            
        }).join('');
        
        html += `<button onclick="leaveCurrentRoom()" style="width:100%; margin-top:20px; padding:12px; background:white; color:#ff3b30; border:1px solid #ffdbdb; border-radius:12px; font-weight:bold; cursor:pointer; display:flex; align-items:center; justify-content:center; gap:6px; font-size:14px;">🚪 이 클럽에서 나가기</button>`;
        
        // 🔥 [신규 추가] 화면을 새로 그리기 전에 현재 스크롤 위치를 기억합니다.
        const existingChatBox = document.getElementById('chat-box');
        let savedScrollTop = -1;
        let isAtBottom = true;
        
        if (existingChatBox) {
            savedScrollTop = existingChatBox.scrollTop;
            // 스크롤이 맨 아래쪽 근처에 있는지 확인 (30px 여유를 두어 자연스럽게 계산)
            isAtBottom = (existingChatBox.scrollHeight - existingChatBox.scrollTop <= existingChatBox.clientHeight + 30);
        }

        // 기존 HTML 덮어쓰기
        list.innerHTML = html; 
        
        // 🔥 [수정] 스크롤 위치를 사용자의 현재 상태에 맞게 지능적으로 복구합니다.
        setTimeout(() => { 
            const newChatBox = document.getElementById('chat-box'); 
            if(newChatBox) {
                // 사용자가 이전 대화를 보려고 위로 스크롤한 상태라면 그 위치를 유지
                if (savedScrollTop !== -1 && !isAtBottom) {
                    newChatBox.scrollTop = savedScrollTop; 
                } else {
                    // 원래 맨 아래를 보고 있었다면 새 메시지 확인을 위해 맨 아래로 고정
                    newChatBox.scrollTop = newChatBox.scrollHeight; 
                }
            } 
        }, 10);
    }
}

function getCalendarHtml(room) {
    const firstDay = new Date(calYear, calMonth, 1).getDay(); const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate(); const realToday = getFormattedDate(new Date()); 
    let gridHtml = '<div style="display:grid; grid-template-columns:repeat(7, 1fr); gap:5px; text-align:center; font-size:12px; margin-bottom:10px;">';
    const days = ['일','월','화','수','목','금','토']; 
    days.forEach(d => gridHtml += `<div style="font-weight:bold; color:#8b95a1; padding-bottom:5px;">${d}</div>`);
    for(let i=0; i<firstDay; i++) gridHtml += `<div></div>`;
    
    for(let i=1; i<=daysInMonth; i++) {
        const dStr = `${calYear}-${String(calMonth+1).padStart(2,'0')}-${String(i).padStart(2,'0')}`;
        const dayEvents = (room.events || []).filter(e => { const start = e.start_date || e.date; const end = e.end_date || start; return dStr >= start && dStr <= end; });
        const hasEvent = dayEvents.length > 0; const isSelected = calSelectedDate === dStr; const isToday = realToday === dStr;
        let dotHtml = ''; 
        if (hasEvent) { 
            let dots = ''; const dotsCount = Math.min(dayEvents.length, 3); const dotColors = ['#ff3b30', '#3182f6', '#34c759']; 
            for(let j=0; j<dotsCount; j++) { dots += `<div style="width:4px; height:4px; background:${dotColors[j]}; border-radius:50%;"></div>`; } 
            dotHtml = `<div style="display:flex; justify-content:center; gap:3px; margin-top:2px;">${dots}</div>`; 
        }
        const bg = isSelected ? '#3182f6' : (hasEvent ? '#fff3f3' : 'transparent'); 
        const color = isSelected ? 'white' : (isToday && !isSelected ? '#3182f6' : '#333d4b'); 
        const border = isToday && !isSelected ? 'border:2px solid #3182f6;' : 'border:2px solid transparent;';
        gridHtml += `<div onclick="selectCalDate('${dStr}')" style="padding:4px; border-radius:8px; cursor:pointer; background:${bg}; color:${color}; font-weight:${hasEvent||isSelected||isToday?'bold':'normal'}; ${border} box-sizing:border-box; transition:0.2s;">${i}${dotHtml}</div>`;
    }
    gridHtml += '</div>';
    
    let selectedEventsHtml = '';
    if (calSelectedDate) {
        const dayEvents = (room.events || []).filter(e => { const start = e.start_date || e.date; const end = e.end_date || start; return calSelectedDate >= start && calSelectedDate <= end; });
        selectedEventsHtml = `
            <div style="background:#f9fafb; padding:10px; border-radius:10px; border:1px solid #e5e8eb;">
                <div style="font-weight:bold; font-size:13px; color:#333d4b; margin-bottom:10px;">📅 ${calSelectedDate} 일정</div>
                ${dayEvents.map((e, index) => { 
                    const dateTag = (e.start_date !== e.end_date && e.end_date) ? `<span style="font-size:10px; background:#e8f5e9; color:#2e7d32; padding:2px 4px; border-radius:4px;">${e.start_date.slice(5)} ~ ${e.end_date.slice(5)}</span>` : ''; 
                    const dotColors = ['#ff3b30', '#3182f6', '#34c759']; const indicatorColor = index < 3 ? dotColors[index] : '#8b95a1'; 
                    return `
                        <div style="display:flex; justify-content:space-between; align-items:center; background:white; padding:8px; border-radius:6px; margin-bottom:6px; border:1px solid #eee; border-left:4px solid ${indicatorColor};">
                            <div style="font-size:13px; color:#333d4b; text-align:left;"><b>${escapeHtml(e.title)}</b> ${dateTag} <span style="font-size:11px; color:#8b95a1;">(${escapeHtml(e.creator_name)})</span></div>
                            ${(!e.creator_email || e.creator_email === myEmail) ? `<button onclick="deleteEvent('${e.id}')" style="background:none; border:none; padding:4px; cursor:pointer; font-size:12px;">❌</button>` : ''}
                        </div>
                    `; 
                }).join('')}
                ${dayEvents.length === 0 ? `<div style="font-size:12px; color:#8b95a1; text-align:center; margin-bottom:10px;">등록된 약속이 없습니다.</div>` : ''}
                <button onclick="openAddEventModal('${calSelectedDate}')" style="width:100%; padding:8px; background:#3182f6; color:white; border:none; border-radius:8px; font-size:12px; font-weight:bold; cursor:pointer;">+ 일정 추가</button>
            </div>
        `;
    }

    return `
        <div style="background:white; border-radius:16px; padding:15px; margin-bottom:20px; border:1px solid #e5e8eb; box-shadow:0 2px 4px rgba(0,0,0,0.02);">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:15px;">
                <div style="font-size:14px; font-weight:bold; color:#333d4b;">📅 클럽 공유 캘린더</div>
                <div style="display:flex; align-items:center; gap:5px;">
                    <button onclick="changeCalMonth(-1)" style="background:none; border:none; cursor:pointer; color:#8b95a1; padding:0 5px; font-size:16px; font-weight:bold;">&lt;</button>
                    <input type="date" value="${calSelectedDate}" onchange="handleDatePickerChange(this.value)" style="font-size:14px; font-weight:bold; color:#333d4b; border:none; outline:none; background:transparent; cursor:pointer; font-family:sans-serif; text-align:center; width:125px;">
                    <button onclick="changeCalMonth(1)" style="background:none; border:none; cursor:pointer; color:#8b95a1; padding:0 5px; font-size:16px; font-weight:bold;">&gt;</button>
                </div>
            </div>
            ${gridHtml}
            ${selectedEventsHtml}
        </div>
    `;
}

function renderMeeting() {
    const list = document.getElementById('meeting-list'); if(!list) return;
    let allAgendas = [];
    myRooms.forEach(room => { if (room.agendas) { room.agendas.forEach(a => { allAgendas.push({ ...a, room_name: room.room_name, room_code: room.room_code, totalMembers: room.members.length, members: room.members }); }); } });
    
    if (allAgendas.length === 0) { 
        list.innerHTML = `<div style="text-align:center; padding:50px 20px; color:#8b95a1; background:#f9fafb; border-radius:16px;"><span style="font-size:24px; margin-bottom:10px; display:block;">🕊️</span> 현재 진행 중이거나 최근 종료된 재판이 없습니다.</div>`; 
        return; 
    }

    const actives = allAgendas.filter(a => a.status === 'active').sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    const closed = allAgendas.filter(a => a.status !== 'active').sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 10); 
    const displayAgendas = [...actives, ...closed];

    let contentHtml = `<div style="display:flex; justify-content:flex-end; margin-bottom:10px;"><button onclick="refreshChat()" style="background:none; border:none; color:#3182f6; font-size:12px; cursor:pointer; font-weight:bold; display:flex; align-items:center; gap:4px;">🔄 새로고침</button></div>`;
    
    contentHtml += displayAgendas.map(a => {
        let titleColor = '#ff3b30'; let titleText = '상장폐지 심사 법정'; 
        let titleIcon = `🚨`;

        if (a.type === 'revival') { 
            titleColor = '#2e7d32'; titleText = '코인 회생 재상장 건'; 
            titleIcon = `🌱`;
        } else if (a.type === 'defense') { 
            titleColor = '#f39c12'; titleText = '악평 이의제기 재판'; 
            titleIcon = `⚖️`;
        } else if (a.type === 'kick') { 
            titleColor = '#8e44ad'; titleText = '클럽 내보내기 투표'; 
            titleIcon = `🚪`;
        }
        
        const L = VOTE_LABELS[a.type] || VOTE_LABELS.default;
        const targetPerson = a.members.find(f => f.email === a.target_email); 
        const avatarHtml = targetPerson ? getAvatarHtml(targetPerson, 'small') : ''; 
        const hasVoted = a.votedUsers && a.votedUsers.includes(myEmail);
        const totalMembers = a.totalMembers; const requiredVotes = Math.floor(totalMembers / 2) + 1;
        const agreePct = Math.min((a.agreeVotes / totalMembers) * 100, 100); 
        const disagreePct = Math.min((a.disagreeVotes / totalMembers) * 100, 100); 
        const requiredPct = (requiredVotes / totalMembers) * 100;

        const gaugeHtml = `
            <div style="position:relative; width:100%; height:14px; background:#e5e8eb; border-radius:7px; margin:15px 0; overflow:hidden; box-shadow: inset 0 1px 3px rgba(0,0,0,0.1);">
                <div style="position:absolute; left:0; top:0; height:100%; width:${agreePct}%; background:${titleColor}; transition:width 0.8s ease-out;"></div>
                <div style="position:absolute; right:0; top:0; height:100%; width:${disagreePct}%; background:#3182f6; transition:width 0.8s ease-out;"></div>
                <div style="position:absolute; left:${requiredPct}%; top:0; height:100%; width:3px; background:#333d4b; z-index:5;"></div>
            </div>
            <div style="display:flex; justify-content:space-between; font-size:11px; font-weight:bold; margin-top:-10px; margin-bottom:15px;">
                <span style="color:${titleColor};">${L.agreeShort} ${a.agreeVotes}표</span>
                <span style="color:#333d4b;">과반 ${requiredVotes}표면 결정</span>
                <span style="color:#3182f6;">${L.disagreeShort} ${a.disagreeVotes}표</span>
            </div>
        `;

        let btnHtml = ''; let stampHtml = ''; let opacityStyle = ''; let timeRemainingHtml = '';

        if (a.status === 'active') {
            const createdTime = new Date(a.created_at.includes('Z') ? a.created_at : a.created_at + 'Z').getTime();
            const expireTime = createdTime + (24 * 60 * 60 * 1000); const nowTime = new Date().getTime();
            let diffMs = expireTime - nowTime; if (diffMs < 0) diffMs = 0; 
            const diffHrs = Math.floor(diffMs / (1000 * 60 * 60)); const diffMins = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
            
            timeRemainingHtml = `<span style="background:#fff3f3; color:#ff3b30; padding:3px 8px; border-radius:10px; font-size:11px; font-weight:bold;">⏳ 마감까지 ${diffHrs}시간 ${diffMins}분</span>`;

            btnHtml = hasVoted 
                ? `<button style="width:100%; background:#e5e8eb; color:#8b95a1; border:none; padding:12px; border-radius:10px; font-weight:bold; cursor:not-allowed; display:flex; align-items:center; justify-content:center; gap:4px;" disabled>⚖️ 투표 완료</button>` 
                : `<button class="btn-vote-disagree" style="flex:1; background:#f2f4f6; color:#3182f6; border:1px solid #d6ebff; font-weight:bold; padding:12px; border-radius:10px; cursor:pointer;" onclick="submitVote('${a.room_code}', '${a.id}', 'disagree')">${L.disagree}</button>
                   <button class="btn-vote-agree" style="flex:1; background:${titleColor}; color:white; border:none; font-weight:bold; padding:12px; border-radius:10px; cursor:pointer;" onclick="submitVote('${a.room_code}', '${a.id}', 'agree')">${L.agree}</button>`;
        } else {
            opacityStyle = 'opacity: 0.65; filter: grayscale(20%);'; const isResolved = a.status === 'resolved'; 
            const stampColor = isResolved ? titleColor : '#3182f6'; const stampText = isResolved ? L.agreeStamp : L.disagreeStamp;
            stampHtml = `<div class="verdict-stamp" style="border-color:${stampColor}; color:${stampColor};">${stampText}</div>`; 
            btnHtml = `<div style="width:100%; text-align:center; padding:10px; font-size:12px; font-weight:bold; color:#8b95a1; background:#f9fafb; border-radius:10px;">종료된 재판/투표 기록입니다.<br><span style="font-size:10px; font-weight:normal;">(마감 24시간 후 자동 삭제됨)</span></div>`;
        }

        const displayRoomName = (myProfile.roomAliases && myProfile.roomAliases[a.room_code]) ? myProfile.roomAliases[a.room_code] : a.room_name;

        return `
            <div class="info-card" style="border-left: 5px solid ${titleColor}; position:relative; overflow:hidden; ${opacityStyle}; cursor:pointer;" onclick="enterRoom('${a.room_code}'); switchTab('home');">
                ${stampHtml}
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                    <span style="background:#f2f4f6; color:#4e5968; padding:3px 8px; border-radius:6px; font-size:11px; font-weight:bold;">🏢 ${escapeHtml(displayRoomName)}</span>${timeRemainingHtml}
                </div>
                <div style="display:flex; align-items:center; gap:12px; margin-bottom:12px;">
                    ${avatarHtml}
                    <div>
                        <div style="color: ${titleColor}; font-weight: bold; font-size:15px; text-align:left;">${titleIcon} [${titleText}]</div>
                        <div style="font-size:13px; color:#333d4b; text-align:left;">대상자: <b>${escapeHtml(a.target_name)}</b></div>
                    </div>
                </div>
                <div style="background:#f9fafb; padding:12px; border-radius:10px; font-size:14px; color:#4e5968; line-height:1.5; margin-bottom:12px; border:1px dashed #e5e8eb; text-align:left; white-space:pre-line;"><b>📝 사유:</b><br>${escapeHtml(a.reason)}</div>
                ${a.type === 'defense' && a.rebuttal !== undefined ? `
                <div style="background:#f0f6ff; padding:12px; border-radius:10px; font-size:14px; color:#333d4b; line-height:1.5; margin-bottom:8px; text-align:left; white-space:pre-line;"><b style="color:#3182f6;">👎 악평 사유</b><br>${escapeHtml(a.eval_reason || '(사유 없음)')}</div>
                <div style="background:#fff8ec; padding:12px; border-radius:10px; font-size:14px; color:#333d4b; line-height:1.5; margin-bottom:12px; text-align:left; white-space:pre-line;"><b style="color:#e67e22;">🛡️ ${escapeHtml(a.target_name)}님의 반론</b><br>${escapeHtml(a.rebuttal)}</div>` : ''}
                ${gaugeHtml}
                <div style="display: flex; gap: 10px;">${btnHtml}</div>
            </div>
        `;
    }).join('');
    
    list.innerHTML = contentHtml;
}

// 🔥 전체 함수 통째로 교체
// 역대 최고·최저 주가 (최저가는 서버가 그래프 기록까지 포함해 계산)
function priceRangeHtml(p) {
    const hist = (p.priceHistory || []).filter(v => typeof v === 'number');
    const max = Math.max(p.maxPrice || 20000, p.price);
    const min = Math.min(p.minPrice !== undefined && p.minPrice !== null ? p.minPrice : p.price, p.price, ...hist);
    const box = (label, v, color) => `<div style="flex:1; background:#f9fafb; border-radius:12px; padding:10px;"><div style="font-size:11px; color:#8b95a1;">${label}</div><div style="font-size:15px; font-weight:bold; color:${color};">${Math.floor(v).toLocaleString()} p</div></div>`;
    return `<div style="display:flex; gap:10px; margin-bottom:12px;">${box('📈 역대 최고 주가', max, '#ff3b30')}${box('📉 역대 최저 주가', min, '#3182f6')}</div>`;
}

// 나락 상태 안내 (최고가의 30% 이하, 30일 지나면 상장폐지 투표)
function narackBannerHtml(p) {
    if (!p.narackStartTime || p.status === 'delisted') return '';
    const start = new Date(p.narackStartTime.endsWith('Z') ? p.narackStartTime : p.narackStartTime + 'Z').getTime();
    const daysLeft = Math.max(0, Math.ceil((start + 30 * 86400000 - Date.now()) / 86400000));
    const line = Math.floor((p.maxPrice || 20000) * 0.3);
    return `<div style="background:#fff0f0; color:#c62828; border-radius:12px; padding:12px; font-size:13px; font-weight:bold; margin-bottom:12px; line-height:1.5;">📉 나락 상태예요! 상장폐지 투표까지 ${daysLeft}일<div style="font-weight:normal; font-size:12px; margin-top:4px;">주가를 ${(line + 1).toLocaleString()}p 이상(최고가의 30% 초과)으로 올리면 벗어나요.${p.narackLastHitName ? ` 마지막 타격자: ${escapeHtml(p.narackLastHitName)}` : ''}</div></div>`;
}

// 안건 종류별 투표 문구 (agree = 안건 통과 쪽, disagree = 안건 기각 쪽)
const VOTE_LABELS = {
    defense: { agree: '👎 악평이 맞아요', disagree: '🛡️ 반론이 맞아요', agreeShort: '악평 인정', disagreeShort: '반론 인정', agreeStamp: '악평 인정', disagreeStamp: '반론 인정' },
    kick:    { agree: '🚪 내보내요', disagree: '🙅 같이 있어요', agreeShort: '내보내기', disagreeShort: '남기기', agreeStamp: '내보내기', disagreeStamp: '남기기' },
    revival: { agree: '🌱 돌아와요', disagree: '🙅 아직 안 돼요', agreeShort: '재상장', disagreeShort: '보류', agreeStamp: '재상장', disagreeStamp: '보류' },
    delist:  { agree: '💀 상장폐지', disagree: '🙏 살려줘요', agreeShort: '상장폐지', disagreeShort: '살리기', agreeStamp: '상장폐지', disagreeStamp: '살리기' },
    default: { agree: '👍 찬성', disagree: '👎 반대', agreeShort: '찬성', disagreeShort: '반대', agreeStamp: '가결', disagreeStamp: '기각' },
};

function renderProfile() {
    const container = document.getElementById('my-profile-info'); if(!container || !myProfile) return;
    const isDelisted = myProfile.status === 'delisted'; 
    const yesterdayPrice = getDayOpenPrice(myProfile); const changeAmount = myProfile.price - yesterdayPrice; const changeRate = changeRateStr(changeAmount, yesterdayPrice);
    const colorClass = changeAmount > 0 ? '#ff3b30' : (changeAmount < 0 ? '#3182f6' : '#8b95a1'); const sign = changeAmount > 0 ? '+' : '';
    
    // 🔥 프론트엔드 한국 시간(KST) 동기화 및 변수명 중복 에러 해결 완료!
    const now = new Date(); 
    const kstNow = new Date(now.getTime() + (now.getTimezoneOffset() * 60000) + (9 * 3600000));
    const todayStr = getFormattedDate(kstNow); 
    
    const hasDailyDone = myProfile.lastDailyAttendance === todayStr; 
    
    const dailyBtn = `<button style="width: 100%; padding: 12px; border-radius: 12px; background: ${hasDailyDone ? '#e5e8eb' : '#e8f5e9'}; color: ${hasDailyDone ? '#8b95a1' : '#2e7d32'}; font-weight: bold; border: none; cursor: ${hasDailyDone ? 'not-allowed' : 'pointer'}; margin-bottom: 10px; display:flex; align-items:center; justify-content:center; gap:6px; font-size:14px;" onclick="doDailyAttendance()" ${hasDailyDone ? 'disabled' : ''}>📅 ${hasDailyDone ? '출석 완료' : '매일 출석 (+50p)'}</button>`;
    
    const hasAdBonusDone = myProfile.lastDailyAdBonus === todayStr; 
    let adDoubleBtn = ''; 
    if (hasDailyDone && !hasAdBonusDone) { 
        adDoubleBtn = `<button style="width: 100%; padding: 12px; border-radius: 12px; background: #e3f2fd; color: #1565c0; font-weight: bold; border: none; cursor: pointer; margin-bottom: 10px; display:flex; align-items:center; justify-content:center; gap:6px; font-size:14px;" onclick="watchAd('double_attendance')">🎬 광고 보고 2배 출석 (+50p)</button>`; 
    } else if (hasDailyDone && hasAdBonusDone) { 
        adDoubleBtn = `<button style="width: 100%; padding: 12px; border-radius: 12px; background: #e5e8eb; color: #8b95a1; font-weight: bold; border: none; cursor: not-allowed; margin-bottom: 10px; font-size:14px;" disabled>✅ 출석 보상 2배 완료</button>`; 
    }
    
    const hasWeeklyDone = myProfile.weeklyTicketsClaimed === true; 
    const weeklyBtn = `<button style="width: 100%; padding: 12px; border-radius: 12px; background: ${hasWeeklyDone ? '#e5e8eb' : '#fff3e0'}; color: ${hasWeeklyDone ? '#8b95a1' : '#e65100'}; font-weight: bold; border: none; cursor: ${hasWeeklyDone ? 'not-allowed' : 'pointer'}; margin-bottom: 10px; display:flex; align-items:center; justify-content:center; gap:6px; font-size:14px;" onclick="claimWeeklyTickets()" ${hasWeeklyDone ? 'disabled' : ''}>🎁 ${hasWeeklyDone ? '주간 보너스 완료' : '주간 보너스 평가권 (각 +1장)'}</button>`;
    
    // 🔥 중복된 now, kstNow 선언을 제거하고 위에서 선언한 kstNow를 안전하게 재활용합니다.
    let day = kstNow.getDay(); let diff = (day === 0 ? 6 : day - 1); let monday = new Date(kstNow); monday.setDate(kstNow.getDate() - diff);
    const mondayStr = getFormattedDate(monday);
    const hasAdTicketDone = myProfile.lastAdTicketMonday === mondayStr;
    
    const adTicketBtn = `<button style="width: 100%; padding: 12px; border-radius: 12px; background: ${hasAdTicketDone ? '#e5e8eb' : '#f3e5f5'}; color: ${hasAdTicketDone ? '#8b95a1' : '#6a1b9a'}; font-weight: bold; border: none; cursor: ${hasAdTicketDone ? 'not-allowed' : 'pointer'}; margin-bottom: 10px; display:flex; align-items:center; justify-content:center; gap:6px; font-size:14px;" onclick="watchAd('extra_ticket')" ${hasAdTicketDone ? 'disabled' : ''}>🎬 ${hasAdTicketDone ? '이번 주 추가 획득 완료' : '광고 보고 평가권 추가 (주 1회)'}</button>`;
    
    const logoutBtn = `<button style="width: 100%; padding: 12px; border-radius: 12px; background: #ffebee; color: #c62828; font-weight: bold; border: none; cursor: pointer; margin-top: 20px; margin-bottom: 100px; display:flex; align-items:center; justify-content:center; gap:6px; font-size:14px;" onclick="handleLogout()">🚪 로그아웃</button>`;

    let actionBtn = `${dailyBtn}${adDoubleBtn}${weeklyBtn}${adTicketBtn}`;
    if (isDelisted) { actionBtn = `<div style="background:#ffebee; color:#c62828; padding:15px; border-radius:12px; font-weight:bold; text-align:center; font-size:14px; margin-bottom:15px;">💀 코인이 상장폐지 상태입니다.<div style="font-weight:normal; font-size:12px; margin-top:6px;">클럽 친구가 🌱 재상장 투표를 열 수 있고, 상장폐지 7일이 지나면 자동으로 열려요.<br>과반수가 찬성하면 10,000p로 다시 시작합니다.</div></div>`; }

    // --- 1. 포인트 상점 UI (공통 5종) ---
    const shopHtml = `
        <div style="background:white; border-radius:16px; padding:15px; margin-bottom:20px; box-shadow:0 2px 8px rgba(0,0,0,0.05); border:1px solid #e5e8eb;">
            <h3 style="margin-top:0; color:#333d4b; font-size:15px; display:flex; align-items:center; justify-content:space-between; text-align:left;">
                <div>🛒 포인트 상점</div> <span style="font-size:12px; font-weight:normal; color:#8b95a1;">잔고: ${Math.floor(myProfile.price).toLocaleString()}p</span>
            </h3>

            <div style="display:flex; justify-content:space-between; align-items:center; padding:10px; background:#f9fafb; border-radius:12px; margin-bottom:10px;">
                <div style="display:flex; gap:12px; align-items:center; flex:1;">
                    <div style="font-size:28px; flex-shrink:0;">🛡️</div>
                    <div style="text-align:left; flex:1;">
                        <div style="font-weight:bold; font-size:14px; color:#333d4b;">무지개 반사 방어권 <span style="font-size:11px; color:#3182f6;">(보유: ${myProfile.shieldCount || 0}개)</span></div>
                        <div style="font-size:11px; color:#8b95a1; margin-top:2px;">악평 피격 시 1회 자동 방어</div>
                    </div>
                </div>
                <button onclick="buyShopItem('shield_ticket', 5000)" style="background:#333d4b; color:white; border:none; padding:8px 12px; border-radius:8px; font-weight:bold; font-size:12px; cursor:pointer; flex-shrink:0;">5,000p</button>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; padding:10px; background:#f9fafb; border-radius:12px; margin-bottom:10px;">
                <div style="display:flex; gap:12px; align-items:center; flex:1;">
                    <div style="font-size:28px; flex-shrink:0;">👻</div>
                    <div style="text-align:left; flex:1;">
                        <div style="font-weight:bold; font-size:14px; color:#333d4b;">익명 암살권 <span style="font-size:11px; color:#3182f6;">(보유: ${myProfile.anonTickets || 0}개)</span></div>
                        <div style="font-size:11px; color:#8b95a1; margin-top:2px;">악평 시 내 정체 100% 은폐</div>
                    </div>
                </div>
                <button onclick="buyShopItem('anon_ticket', 5000)" style="background:#333d4b; color:white; border:none; padding:8px 12px; border-radius:8px; font-weight:bold; font-size:12px; cursor:pointer; flex-shrink:0;">5,000p</button>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; padding:10px; background:#f9fafb; border-radius:12px; margin-bottom:10px;">
                <div style="display:flex; gap:12px; align-items:center; flex:1;">
                    <div style="font-size:28px; flex-shrink:0;">📢</div>
                    <div style="text-align:left; flex:1;">
                        <div style="font-weight:bold; font-size:14px; color:#333d4b;">글로벌 확성기</div>
                        <div style="font-size:11px; color:#8b95a1; margin-top:2px;">전국구 뉴스 티커에 메시지 띄우기</div>
                    </div>
                </div>
                <button onclick="buyShopItem('megaphone', 2000)" style="background:#333d4b; color:white; border:none; padding:8px 12px; border-radius:8px; font-weight:bold; font-size:12px; cursor:pointer; flex-shrink:0;">2,000p</button>
            </div>
            
            <div style="display:flex; justify-content:space-between; align-items:center; padding:10px; background:#f9fafb; border-radius:12px; margin-bottom:10px;">
                <div style="display:flex; gap:12px; align-items:center; flex:1;">
                    <div style="font-size:28px; flex-shrink:0;">🎨</div>
                    <div style="text-align:left; flex:1;">
                        <div style="font-weight:bold; font-size:14px; color:#333d4b;">닉네임 컬러 변경권 <span style="font-size:11px; color:#3182f6;">(보유: ${myProfile.nickname_color_tickets || 0}개)</span></div>
                        <div style="font-size:11px; color:#8b95a1; margin-top:2px;">닉네임 색상을 1회 변경합니다.</div>
                    </div>
                </div>
                <button onclick="buyShopItem('nickname_color_ticket', 2000)" style="background:#333d4b; color:white; border:none; padding:8px 12px; border-radius:8px; font-weight:bold; font-size:12px; cursor:pointer; flex-shrink:0;">2,000p</button>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; padding:10px; background:#f9fafb; border-radius:12px;">
                <div style="display:flex; gap:12px; align-items:center; flex:1;">
                    <div style="font-size:28px; flex-shrink:0;">📣</div>
                    <div style="text-align:left; flex:1;">
                        <div style="font-weight:bold; font-size:14px; color:#333d4b;">클럽 확성기 <span style="font-size:11px; color:#3182f6;">(보유: ${myProfile.clubMegaphones || 0}개)</span></div>
                        <div style="font-size:11px; color:#8b95a1; margin-top:2px;">채팅에 특수 강조 효과 부여</div>
                    </div>
                </div>
                <button onclick="buyShopItem('club_megaphone', 1000)" style="background:#333d4b; color:white; border:none; padding:8px 12px; border-radius:8px; font-weight:bold; font-size:12px; cursor:pointer; flex-shrink:0;">1,000p</button>
            </div>
        </div>
    `;

    // --- 2. 테마 보유 여부 확인 ---
    const neonOwned = (myProfile.ownedThemes || []).includes('neon');
    const fireOwned = (myProfile.ownedThemes || []).includes('fire');

    const neonBtn = neonOwned 
        ? `<button style="background:#e5e8eb; color:#8b95a1; border:none; padding:8px 12px; border-radius:8px; font-weight:bold; font-size:12px; cursor:not-allowed; flex-shrink:0;" disabled>✅ 보유 중</button>`
        : `<button onclick="buyCashItem('theme_neon')" style="background:#d4af37; color:#1c1c1e; border:none; padding:8px 12px; border-radius:8px; font-weight:bold; font-size:12px; cursor:pointer; flex-shrink:0;">₩3,500</button>`;
        
    const fireBtn = fireOwned 
        ? `<button style="background:#e5e8eb; color:#8b95a1; border:none; padding:8px 12px; border-radius:8px; font-weight:bold; font-size:12px; cursor:not-allowed; flex-shrink:0;" disabled>✅ 보유 중</button>`
        : `<button onclick="buyCashItem('theme_fire')" style="background:#d4af37; color:#1c1c1e; border:none; padding:8px 12px; border-radius:8px; font-weight:bold; font-size:12px; cursor:pointer; flex-shrink:0;">₩3,500</button>`;

    // --- 3. 유료 캐시 상점 UI (공통 5종 + 전용 3종) ---
    const cashShopHtml = `
        <div style="background: linear-gradient(135deg, #1c1c1e, #333d4b); border-radius:16px; padding:15px; margin-bottom:20px; box-shadow:0 4px 12px rgba(0,0,0,0.15); color:white;">
            <h3 style="margin-top:0; font-size:15px; display:flex; align-items:center; justify-content:space-between; color:#d4af37; text-align:left;">
                <div>💎 스페셜 캐시 상점</div> <span style="font-size:11px; font-weight:normal; background:rgba(255,255,255,0.2); padding:3px 8px; border-radius:10px;">가상 결제 테스트 중</span>
            </h3>
            
            <div style="display:flex; justify-content:space-between; align-items:center; padding:12px; background:rgba(255,255,255,0.1); border-radius:12px; margin-bottom:10px; text-align:left;">
                <div style="display:flex; gap:12px; align-items:center; flex:1;">
                    <div style="font-size:28px; flex-shrink:0;">🛡️</div>
                    <div style="text-align:left; flex:1;">
                        <div style="font-weight:bold; font-size:14px; color:white;">무지개 반사 방어권 <span style="font-size:11px; color:#b6e3f4;">(보유: ${myProfile.shieldCount || 0}개)</span></div>
                        <div style="font-size:11px; color:#8b95a1; margin-top:2px;">악평 피격 시 1회 자동 방어</div>
                    </div>
                </div>
                <button onclick="buyCashItem('shield_ticket')" style="background:#d4af37; color:#1c1c1e; border:none; padding:8px 12px; border-radius:8px; font-weight:bold; font-size:12px; cursor:pointer; flex-shrink:0;">₩2,500</button>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; padding:12px; background:rgba(255,255,255,0.1); border-radius:12px; margin-bottom:10px; text-align:left;">
                <div style="display:flex; gap:12px; align-items:center; flex:1;">
                    <div style="font-size:28px; flex-shrink:0;">👻</div>
                    <div style="text-align:left; flex:1;">
                        <div style="font-weight:bold; font-size:14px; color:white;">익명 암살권 <span style="font-size:11px; color:#b6e3f4;">(보유: ${myProfile.anonTickets || 0}개)</span></div>
                        <div style="font-size:11px; color:#8b95a1; margin-top:2px;">악평 시 내 정체 100% 은폐</div>
                    </div>
                </div>
                <button onclick="buyCashItem('anon_ticket')" style="background:#d4af37; color:#1c1c1e; border:none; padding:8px 12px; border-radius:8px; font-weight:bold; font-size:12px; cursor:pointer; flex-shrink:0;">₩2,500</button>
            </div>
            
            <div style="display:flex; justify-content:space-between; align-items:center; padding:12px; background:rgba(255,255,255,0.1); border-radius:12px; margin-bottom:10px; text-align:left;">
                <div style="display:flex; gap:12px; align-items:center; flex:1;">
                    <div style="font-size:28px; flex-shrink:0;">📢</div>
                    <div style="text-align:left; flex:1;">
                        <div style="font-weight:bold; font-size:14px; color:white;">글로벌 확성기</div>
                        <div style="font-size:11px; color:#8b95a1; margin-top:2px;">전국구 뉴스 티커에 메시지 띄우기</div>
                    </div>
                </div>
                <button onclick="buyCashItem('megaphone')" style="background:#d4af37; color:#1c1c1e; border:none; padding:8px 12px; border-radius:8px; font-weight:bold; font-size:12px; cursor:pointer; flex-shrink:0;">₩1,000</button>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; padding:12px; background:rgba(255,255,255,0.1); border-radius:12px; margin-bottom:10px; text-align:left;">
                <div style="display:flex; gap:12px; align-items:center; flex:1;">
                    <div style="font-size:28px; flex-shrink:0;">🎨</div>
                    <div style="text-align:left; flex:1;">
                        <div style="font-weight:bold; font-size:14px; color:white;">닉네임 컬러 변경권 <span style="font-size:11px; color:#b6e3f4;">(보유: ${myProfile.nickname_color_tickets || 0}개)</span></div>
                        <div style="font-size:11px; color:#8b95a1; margin-top:2px;">닉네임 색상을 1회 변경합니다.</div>
                    </div>
                </div>
                <button onclick="buyCashItem('nickname_color_ticket')" style="background:#d4af37; color:#1c1c1e; border:none; padding:8px 12px; border-radius:8px; font-weight:bold; font-size:12px; cursor:pointer; flex-shrink:0;">₩1,000</button>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; padding:12px; background:rgba(255,255,255,0.1); border-radius:12px; margin-bottom:10px; text-align:left;">
                <div style="display:flex; gap:12px; align-items:center; flex:1;">
                    <div style="font-size:28px; flex-shrink:0;">📣</div>
                    <div style="text-align:left; flex:1;">
                        <div style="font-weight:bold; font-size:14px; color:white;">클럽 확성기 <span style="font-size:11px; color:#b6e3f4;">(보유: ${myProfile.clubMegaphones || 0}개)</span></div>
                        <div style="font-size:11px; color:#8b95a1; margin-top:2px;">채팅에 특수 강조 효과 부여</div>
                    </div>
                </div>
                <button onclick="buyCashItem('club_megaphone')" style="background:#d4af37; color:#1c1c1e; border:none; padding:8px 12px; border-radius:8px; font-weight:bold; font-size:12px; cursor:pointer; flex-shrink:0;">₩500</button>
            </div>
            
            <div style="display:flex; justify-content:space-between; align-items:center; padding:12px; background:rgba(255,255,255,0.1); border-radius:12px; margin-bottom:10px; text-align:left;">
                <div style="display:flex; gap:12px; align-items:center; flex:1;">
                    <div style="font-size:28px; flex-shrink:0;">💰</div>
                    <div style="text-align:left; flex:1;">
                        <div style="font-weight:bold; font-size:14px; color:white;">긴급 자금 수혈</div>
                        <div style="font-size:11px; color:#8b95a1; margin-top:2px;">계좌로 즉시 10,000p 입금</div>
                    </div>
                </div>
                <button onclick="buyCashItem('fund_pack')" style="background:#d4af37; color:#1c1c1e; border:none; padding:8px 12px; border-radius:8px; font-weight:bold; font-size:12px; cursor:pointer; flex-shrink:0;">₩5,000</button>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; padding:12px; background:rgba(255,255,255,0.1); border-radius:12px; margin-bottom:10px; text-align:left;">
                <div style="display:flex; gap:12px; align-items:center; flex:1;">
                    <div style="font-size:28px; flex-shrink:0;">✨</div>
                    <div style="text-align:left; flex:1;">
                        <div style="font-weight:bold; font-size:14px; color:white;">테마: 홀로그램 네온</div>
                        <div style="font-size:11px; color:#8b95a1; margin-top:2px;">프로필 무지개빛 발광 효과</div>
                    </div>
                </div>
                ${neonBtn}
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; padding:12px; background:rgba(255,255,255,0.1); border-radius:12px; text-align:left;">
                <div style="display:flex; gap:12px; align-items:center; flex:1;">
                    <div style="font-size:28px; flex-shrink:0;">🔥</div>
                    <div style="text-align:left; flex:1;">
                        <div style="font-weight:bold; font-size:14px; color:white;">테마: 지옥의 불꽃</div>
                        <div style="font-size:11px; color:#8b95a1; margin-top:2px;">프로필 타오르는 오라 효과</div>
                    </div>
                </div>
                ${fireBtn}
            </div>
        </div>
    `;

    // 🔥 칭호 표시 로직 적용 (통합 칭호 시스템 연결)
    const displayTitle = myProfile.equippedTitle ? getTitleHtml(myProfile.equippedTitle) : '';

    container.innerHTML = `
        <div style="position: relative; text-align: center; padding-top: 10px;"> 
            <button onclick="openSettingsModal()" style="position: absolute; top: -10px; right: 0; background: none; border: none; font-size: 24px; cursor: pointer; z-index: 10;">⚙️</button>
            <div style="position: relative; display: inline-block;">
                ${getAvatarHtml(myProfile, 'large')}
                <button onclick="openProfileModal()" style="position: absolute; bottom: 0; right: -10px; background: #3182f6; color: white; border: none; border-radius: 50%; width: 32px; height: 32px; font-size: 14px; cursor: pointer; display:flex; align-items:center; justify-content:center; box-shadow: 0 2px 4px rgba(0,0,0,0.2);">✏️</button>
            </div>
            <!-- 🔥 칭호와 닉네임을 다시 한 줄로 합치고, 닉네임 크기(20px)를 지정하여 칭호와 대비되게 만듭니다 -->
            <h2 style="margin: 10px 0; color: ${safeColor(myProfile.nameColor)}; display:flex; justify-content:center; align-items:center; gap:8px; font-size: 20px;">
                ${displayTitle}${escapeHtml(myProfile.name)} 코인 
                <span onclick="changeNickname()" style="font-size:12px; color:#8b95a1; background:#f2f4f6; padding:4px 8px; border-radius:6px; cursor:pointer;">변경</span>
            </h2>
            <div style="font-size:12px; color:#8b95a1; margin-bottom:10px;">내 주가는 모든 클럽에 적용됩니다.</div>
        </div>

        <div style="display: flex; justify-content: space-around; margin: 20px 0;">
            <div style="background: #f9fafb; padding: 15px; border-radius: 12px; width: 40%; text-align: center;">
                <div style="font-size: 13px; color: #8b95a1;">남은 호평권 👍</div>
                <div style="font-size: 20px; font-weight: bold; color: #ff3b30;">${myProfile.goodTickets} 장</div>
            </div>
            <div style="background: #f9fafb; padding: 15px; border-radius: 12px; width: 40%; text-align: center;">
                <div style="font-size: 13px; color: #8b95a1;">남은 악평권 👎</div>
                <div style="font-size: 20px; font-weight: bold; color: #3182f6;">${myProfile.badTickets} 장</div>
            </div>
        </div>

        <div style="text-align: center;"> 
            <div style="font-size: 32px; font-weight: bold; color: #333d4b; margin-top: 20px;">${isDelisted ? '💀' : Math.floor(myProfile.price).toLocaleString() + ' p'}</div>
            <div style="font-weight: bold; color: ${colorClass}; margin-bottom: 12px;">${isDelisted ? '' : sign + Math.floor(changeAmount).toLocaleString() + ' p (' + sign + changeRate + '%)'}</div>
            ${priceRangeHtml(myProfile)}
            ${narackBannerHtml(myProfile)}
        </div>

        <div style="background: white; padding: 15px; border-radius: 16px; margin-bottom: 20px; box-shadow: 0 4px 12px rgba(0,0,0,0.03); border: 1px solid #f2f4f6;"><canvas id="priceChart" style="width:100%; height:150px;"></canvas></div>
        ${shopHtml}
        ${cashShopHtml}
        ${actionBtn}
        <div style="height: 100px;"></div>
    `;
    setTimeout(drawPriceChart, 50); 
}

function renderRanking() {
    const container = document.getElementById('ranking-content');
    if (!container || !myProfile) return;

    const top10 = globalRanking.slice(0, 10);
    const createTotalRankCard = (p, index) => {
        // 1. 1위 하이라이트 로직 (이번에 추가된 부분)
        const isHot = index === 0;
        
        // 기존 랭킹 아이콘 로직 유지
        let rankIcon = '';
        if (index === 0) rankIcon = `🥇`;
        else if (index === 1) rankIcon = `🥈`;
        else if (index === 2) rankIcon = `🥉`;
        else rankIcon = `<span style="display:inline-block; width: 24px; text-align:center; color:#8b95a1; font-size:14px; font-weight:bold;">${index+1}</span>`;

        // 기존 등락률 및 사용자 정보 로직 유지
        const isMe = p.name === myProfile.name;
        const bg = isMe ? "background:#f0f8ff;" : "";
        const yPrice = getDayOpenPrice(p);
        const cAmt = p.price - yPrice;
        const cRate = changeRateStr(cAmt, yPrice);
        const cColor = cAmt > 0 ? '#ff3b30' : (cAmt < 0 ? '#3182f6' : '#8b95a1');
        const cSign = cAmt > 0 ? '+' : '';
        const displayTitle = p.equippedTitle ? getTitleHtml(p.equippedTitle) : '';

        // 2. hot-ranker 클래스를 1위에게만 적용
        return `
            <div class="ranking-card ${isHot ? 'hot-ranker' : ''}" style="display: flex; align-items: center; gap: 10px; padding: 12px 10px; border-bottom: 1px solid #f9fafb; border-radius:8px; ${bg}">
                <span style="font-size: 20px; width:24px; flex-shrink:0; text-align:center; display:inline-flex; align-items:center; justify-content:center;">${rankIcon}</span>
                <span style="flex-shrink:0; display:inline-flex;">${getAvatarHtml(p, 'small')}</span>
                <div style="flex:1; min-width:0;">
                    ${displayTitle ? `<div style="display:flex; min-width:0; margin-bottom:3px;">${displayTitle}</div>` : ''}
                    <div style="display:flex; align-items:center; gap:4px; min-width:0; font-size: 15px; font-weight: bold;">
                        <span style="color: ${safeColor(p.nameColor)}; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${escapeHtml(p.name)}</span>
                        ${isMe ? '<span style="flex-shrink:0; font-size:11px; background:#3182f6; color:white; padding:2px 6px; border-radius:4px;">나</span>' : ''}
                        ${isHot ? '<span style="flex-shrink:0;">🚀</span>' : ''}
                    </div>
                </div>
                <div class="num" style="flex-shrink:0; text-align: right; font-weight: bold; color: #333d4b; white-space:nowrap;">
                    <div style="font-size:15px;">${formatPoints(p.price)}p</div>
                    <div style="font-size:11px; color:${cColor}; font-weight:normal;">${cSign}${formatChange(cAmt)} (${cSign}${cRate}%)</div>
                </div>
            </div>
        `;
    };

    const tabBtn = (key, label) => `<button onclick="switchRankingTab('${key}')" style="flex:1; padding:10px; border:none; border-radius:10px; font-weight:bold; font-size:14px; cursor:pointer; background:${rankingTab === key ? '#333d4b' : 'transparent'}; color:${rankingTab === key ? 'white' : '#8b95a1'};">${label}</button>`;
    const tabs = `<div style="display:flex; gap:6px; background:#f2f4f6; padding:4px; border-radius:12px; margin-bottom:15px;">${tabBtn('user', '👤 개인')}${tabBtn('club', '👥 클럽')}</div>`;
    if (rankingTab === 'club') { container.innerHTML = tabs + renderClubRanking(); return; }

    container.innerHTML = tabs + `
        <div style="background: white; border-radius: 16px; padding: 20px 15px; margin-bottom: 30px; box-shadow: 0 4px 12px rgba(0,0,0,0.05); border: 1px solid #eee;">
            <h3 style="margin-top: 0; color: #333d4b;">🌍 전국구 통합 랭킹 Top 10</h3>
            <p style="font-size:12px; color:#8b95a1; margin-bottom:20px;">모든 클럽의 주가가 합산된 실시간 순위보드입니다.</p>
            ${top10.map((p, i) => createTotalRankCard(p, i)).join('')}
        </div>
    `;
}

window.switchRankingTab = function(tab) { rankingTab = tab; renderRanking(); };

// 👥 클럽 랭킹: 주간 미션 점수 누적 순위
function renderClubRanking() {
    const icon = (rank) => rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `<span style="color:#8b95a1; font-size:14px;">${rank || '-'}</span>`;
    const lastWeek = (r) => r ? `<span style="font-size:11px; color:${r.success ? '#2e7d32' : '#8b95a1'};">지난주 ${r.success ? '✅ 달성' : '💦 실패'} +${r.score}점</span>` : '<span style="font-size:11px; color:#8b95a1;">아직 기록 없음</span>';
    const row = (c, highlight) => `
        <div style="display:flex; justify-content:space-between; align-items:center; padding:12px 10px; border-bottom:1px solid #f9fafb; border-radius:8px; ${highlight ? 'background:#f0f8ff;' : ''}">
            <div style="display:flex; align-items:center; gap:10px;">
                <span style="font-size:20px; width:24px; text-align:center;">${icon(c.rank)}</span>
                <div>
                    <div style="font-weight:bold; color:#333d4b; font-size:15px;">${escapeHtml(c.room_name)} ${highlight ? '<span style="font-size:11px; background:#3182f6; color:white; padding:2px 6px; border-radius:4px;">내 클럽</span>' : ''}</div>
                    <div style="font-size:12px; color:#8b95a1;">👥 ${c.member_count}명 · ${lastWeek(c.last_week_result)}</div>
                </div>
            </div>
            <div style="font-weight:bold; color:#333d4b;">${(c.club_score || 0).toLocaleString()}점</div>
        </div>`;
    const top = clubRanking.length ? clubRanking.map(c => row(c, c.is_mine)).join('') : '<div style="text-align:center; color:#8b95a1; font-size:13px; padding:20px 0;">아직 점수를 받은 클럽이 없어요.<br>매주 월요일 08시 미션 정산 때 점수가 쌓여요!</div>';
    const mine = myClubRanks.length ? myClubRanks.map(c => row(c, true)).join('') : '<div style="color:#8b95a1; font-size:13px;">가입한 클럽이 없어요.</div>';
    return `
        <div style="background:white; border-radius:16px; padding:20px 15px; margin-bottom:15px; box-shadow:0 4px 12px rgba(0,0,0,0.05); border:1px solid #eee;">
            <h3 style="margin-top:0; color:#333d4b;">👥 클럽 랭킹 Top 10</h3>
            <p style="font-size:12px; color:#8b95a1; margin-bottom:15px; line-height:1.5;">주간 미션을 잘 해낼수록 점수가 쌓여요.<br>(달성 100점 + 빨리 달성 최대 60점 + 다 같이 참여 최대 40점) × 인원 배수</p>
            ${top}
        </div>
        <div style="background:white; border-radius:16px; padding:20px 15px; margin-bottom:30px; box-shadow:0 4px 12px rgba(0,0,0,0.05); border:1px solid #eee;">
            <h3 style="margin-top:0; color:#333d4b; font-size:16px;">🏠 내 클럽 순위</h3>
            ${mine}
        </div>`;
}

// 🔔 알림 탭: 맨 위에 '대기 중인 악평'(이의제기/승인 버튼), 그 아래에 알림 목록
function renderPendingEvals() {
    const pend = (myProfile && myProfile.pending_evals) || [];
    if (!pend.length) return '';
    return `<div style="font-size:13px; font-weight:bold; color:#c62828; margin-bottom:8px;">🚨 대기 중인 악평 ${pend.length}건 <span style="font-weight:normal; color:#8b95a1; font-size:11px;">(24시간 안에 안 고르면 자동 승인돼요)</span></div>` + pend.map(p => {
        const left = p.timestamp ? formatRemaining(new Date(new Date(p.timestamp.endsWith('Z') ? p.timestamp : p.timestamp + 'Z').getTime() + 24 * 3600000).toISOString()) : '';
        return `<div class="info-card" style="border-left:4px solid #ff3b30; background:#fff7f7; text-align:left; font-size:14px; line-height:1.5;">
            <div><b>👎 ${escapeHtml(p.evaluator_name)}</b>님의 악평 (-${Number(p.pct || p.intensity) || 0}%${p.pct > p.intensity ? ' 🐻' : ''})${left ? ` <span style="font-size:11px; color:#8b95a1;">· ${left.replace('곧 정산', '곧 자동 승인')}</span>` : ''}</div>
            <div style="font-size:13px; color:#4e5968; margin-top:4px;">사유: ${escapeHtml(p.reason)}</div>
            <div style="display:flex; gap:8px; margin-top:12px;">
                <button onclick="respondPending('${escapeHtml(p.id)}', 'defend')" style="flex:1; padding:8px; background:#f39c12; color:white; border:none; border-radius:8px; font-weight:bold; cursor:pointer; font-size:12px;">⚖️ 이의제기 방어 (1,000p)</button>
                <button onclick="respondPending('${escapeHtml(p.id)}', 'approve')" style="flex:1; padding:8px; background:#3182f6; color:white; border:none; border-radius:8px; font-weight:bold; cursor:pointer; font-size:12px;">👍 승인 (감수)</button>
            </div>
        </div>`;
    }).join('') + '<div style="height:10px;"></div>';
}

function renderNoti() {
    const list = document.getElementById('noti-list'); if(!list) return;
    const pendingHtml = renderPendingEvals();
    if (myNotifications.length === 0) {
        list.innerHTML = pendingHtml + (pendingHtml ? '' : `<div style="text-align:center; padding:50px 20px; color:#8b95a1; background:#f9fafb; border-radius:16px;">수신된 평판 알림이 없습니다.</div>`);
        return;
    }
    list.innerHTML = pendingHtml + myNotifications.map((n, i) => {
        const isNew = i < notiHighlight;
        let cardStyle = isNew ? "background:#fffdf2;" : "background:white;";
        if (n.includes('👍 [호평]')) cardStyle = "border-left: 4px solid #ff3b30;";
        else if (n.includes('🛡️ [무지개')) cardStyle = "border-left: 4px solid #34c759; background:#f4fbf7;";
        else if (n.includes('⏳ [자동 수락]') || n.includes('👎 [악평')) cardStyle = "border-left: 4px solid #3182f6;";
        const newTag = isNew ? '<span style="display:inline-block; background:#ff3b30; color:white; font-size:10px; font-weight:bold; padding:1px 6px; border-radius:8px; margin-right:6px; vertical-align:middle;">NEW</span>' : '';
        return `<div class="info-card" style="${cardStyle} text-align:left; font-size:14px; line-height:1.5;">${newTag}${escapeHtml(n)}</div>`;
    }).join('');
}

// 대기 중인 악평에 응답: 이의제기(반론 + 1,000p) 또는 승인
window.respondPending = async function(evalId, action) {
    let rebuttal = '';
    if (action === 'defend') {
        const input = prompt("⚖️ 이의제기 재판을 열어요. (소송 비용 1,000p)\n\n클럽 친구들이 '악평 사유'와 '내 반론'을 보고 투표해요.\n반론을 적어주세요 (최대 300자):");
        if (input === null) return;
        rebuttal = input.trim();
        if (!rebuttal) { alert("반론을 적어야 이의제기할 수 있어요."); return; }
        if (rebuttal.length > 300) { alert("반론은 300자까지 쓸 수 있어요."); return; }
    } else if (!confirm("이 악평을 받아들일까요? 주가가 바로 떨어져요.")) return;

    showLoading();
    let data;
    try {
        const res = await fetch(`${BACKEND_URL}/api/evaluate/respond`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` },
            body: JSON.stringify({ email: myEmail, eval_id: evalId, action: action, rebuttal: rebuttal })
        });
        data = await res.json();
    } catch(e) { hideLoading(); alert("통신 오류: 서버에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요."); return; }
    hideLoading();
    if (data.status !== 'success') { alert(data.message || "처리하지 못했어요."); return; }
    if (action === 'defend') triggerShake();  // 승인은 좋은 일이 아니라서 효과 없음
    alert(data.message);
    try { await forceSync(); switchTab('noti'); } catch(e) { console.error(e); }
};

function enterRoom(code) { currentRoomCode = code; const now = new Date(); calYear = now.getFullYear(); calMonth = now.getMonth(); calSelectedDate = getFormattedDate(now); renderHome(); forceSync(); }
function exitRoomView() { currentRoomCode = null; renderHome(); }

async function joinExistingRoom(codeParam = null) { 
    const code = codeParam || prompt("초대 코드를 입력하세요:"); 
    if(!code || code.trim() === "") return;
    // 초대 링크(?join=코드)는 성공·실패와 상관없이 한 번만 처리하도록 주소에서 지웁니다.
    if (codeParam) window.history.replaceState({}, document.title, window.location.pathname);
    showLoading();
    try {
        // 방 코드는 대소문자를 구분하므로 그대로 보냅니다.
        const res = await fetch(`${BACKEND_URL}/api/room/join`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` }, body: JSON.stringify({ email: myEmail, room_code: code.trim() }) });
        const data = await res.json();
        if(data.status === 'error') { alert(codeParam ? `초대 링크로 입장하지 못했어요.\n${data.message}` : data.message); return; }
        await forceSync();
        switchTab('home'); enterRoom(data.room_code || code.trim());
        showToast("🚪 클럽에 입장했어요!"); triggerConfetti();
    } catch(err) { alert("서버 오류"); } finally { hideLoading(); }
}

async function leaveCurrentRoom() { 
    if(!confirm("정말 이 클럽에서 나가시겠습니까?")) return; 
    showLoading(); 
    try { 
        const res = await fetch(`${BACKEND_URL}/api/room/leave`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` }, body: JSON.stringify({ email: myEmail, room_code: currentRoomCode }) }); 
        const data = await res.json(); 
        if(data.status === 'success') { showToast("클럽에서 퇴장했습니다."); currentRoomCode = null; await forceSync(); } else { alert(data.message); } 
    } catch(err) { alert("오류 발생"); } finally { hideLoading(); } 
}

async function sendChat() { 
    const input = document.getElementById('chat-input'); const text = input.value.trim(); 
    if(!text || !currentRoomCode) return; input.value = ''; 
    try { 
        await fetch(`${BACKEND_URL}/api/room/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` }, body: JSON.stringify({ room_code: currentRoomCode, sender_email: myEmail, sender_name: myProfile.name, message: text }) }); 
        await forceSync(); 
    } catch(err) { console.error(err); } 
}
async function refreshChat() { showLoading(); await forceSync(); hideLoading(); }

function openFriendDetail(friendEmail) {
    const room = myRooms.find(r => r.room_code === currentRoomCode); const friend = room.members.find(m => m.email === friendEmail); if (!friend) return; currentSelectedFriend = friend;
    if (friend.status === 'delisted') { proposeRevival(friend.email, friend.name); return; }
    let modal = document.getElementById('eval-modal'); if(!modal) { modal = document.createElement('div'); modal.id = 'eval-modal'; modal.style.cssText = "position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.5); z-index:9999; display:none; justify-content:center; align-items:center;"; document.body.appendChild(modal); }
    const evalPts = pct => Math.round(Math.max(friend.price, 0) * pct / 100); evalState.p1 = evalPts(1); evalState.p2 = evalPts(2); evalState.p3 = evalPts(3);  // 서버와 같은 계산: 그때의 주가 × %, 반올림 evalState.type = null; evalState.intensity = null;
    const yPrice = getDayOpenPrice(friend); const cAmt = friend.price - yPrice; const cRate = changeRateStr(cAmt, yPrice); const cColor = cAmt > 0 ? '#ff3b30' : (cAmt < 0 ? '#3182f6' : '#8b95a1'); const cSign = cAmt > 0 ? '+' : '';

    modal.innerHTML = `
        <div style="background:white; padding:30px 25px; border-radius:20px; width:85%; max-width:340px; text-align:center; box-shadow: 0 10px 25px rgba(0,0,0,0.2); max-height:90vh; overflow-y:auto;">
            <div style="margin-bottom:15px;">${getAvatarHtml(friend, 'large')}</div>
            <h2 style="margin:0 0 5px 0; color:${safeColor(friend.nameColor)};">${escapeHtml(friend.name)}</h2>
            <div style="font-size:26px; font-weight:bold; color:#333d4b; margin-bottom:5px;">${Math.floor(friend.price).toLocaleString()} p</div>
            <div style="font-size:14px; font-weight:bold; color:${cColor}; margin-bottom:15px;">${cSign}${Math.floor(cAmt).toLocaleString()} p (${cSign}${cRate}%)</div>
            <div style="background: #ffffff; padding: 10px; border-radius: 12px; margin-bottom: 15px; border: 1px solid #e5e8eb;"><canvas id="friendFriendChartCanvas" style="width:100%; height:110px;"></canvas></div>
            
            <div style="background:#f9fafb; padding:10px; border-radius:10px; font-size:12px; color:#8b95a1; margin-bottom:20px;">티켓은 무조건 1장 소모됩니다.<br>내 평가권: 👍 <b>${myProfile.goodTickets}장</b> | 👎 <b>${myProfile.badTickets}장</b></div>
            
            <div style="text-align:left; margin-bottom:15px;">
                <div style="font-weight:bold; margin-bottom:8px; font-size:13px; color:#4e5968;">1. 평가 종류 선택</div>
                <div style="display:flex; gap:10px;">
                    <button id="eval-type-good" onclick="selectEvalType('good')" style="flex:1; padding:12px; border:1px solid #ffdbdb; background:white; color:#ff3b30; border-radius:10px; font-weight:bold; cursor:pointer; transition:0.2s;">👍 호평하기</button>
                    <button id="eval-type-bad" onclick="selectEvalType('bad')" style="flex:1; padding:12px; border:1px solid #d6ebff; background:white; color:#3182f6; border-radius:10px; font-weight:bold; cursor:pointer; transition:0.2s;">👎 악평하기</button>
                </div>
            </div>
            
            <div id="eval-intensity-section" style="text-align:left; margin-bottom:15px; display:none;">
                <div style="font-weight:bold; margin-bottom:8px; font-size:13px; color:#4e5968;">2. 변동폭 선택</div>
                <div id="eval-event-note" style="display:none; font-size:12px; font-weight:bold; color:#e03158; margin-bottom:8px;"></div>
                <div style="display:flex; gap:8px;">
                    <button id="eval-int-1" onclick="selectEvalIntensity(1)" style="flex:1; padding:10px; border:1px solid #e5e8eb; background:white; border-radius:8px; font-weight:bold; cursor:pointer; transition:0.2s;"><span id="eval-int-1-pct">1%</span><br><span id="eval-int-1-pts" style="font-size:10px; font-weight:normal; color:#8b95a1;"></span></button>
                    <button id="eval-int-2" onclick="selectEvalIntensity(2)" style="flex:1; padding:10px; border:1px solid #e5e8eb; background:white; border-radius:8px; font-weight:bold; cursor:pointer; transition:0.2s;"><span id="eval-int-2-pct">2%</span><br><span id="eval-int-2-pts" style="font-size:10px; font-weight:normal; color:#8b95a1;"></span></button>
                    <button id="eval-int-3" onclick="selectEvalIntensity(3)" style="flex:1; padding:10px; border:1px solid #e5e8eb; background:white; border-radius:8px; font-weight:bold; cursor:pointer; transition:0.2s;"><span id="eval-int-3-pct">3%</span><br><span id="eval-int-3-pts" style="font-size:10px; font-weight:normal; color:#8b95a1;"></span></button>
                </div>
            </div>
            
            <div style="text-align:left; margin-bottom:20px;">
                <div style="font-weight:bold; margin-bottom:8px; font-size:13px; color:#4e5968;">3. 사유 작성</div>
                <textarea id="eval-reason-input" placeholder="이 코인을 평가하는 사유를 적어주세요 (필수)" style="width:100%; height:60px; padding:10px; border:1px solid #e5e8eb; border-radius:8px; box-sizing:border-box; resize:none; font-family:sans-serif; outline:none; font-size:13px;"></textarea>
                
                <div id="anon-section" style="display:none; margin-top:10px; padding:10px; background:#f3e5f5; border-radius:8px; border:1px solid #e1bee7;">
                    <label style="font-weight:bold; color:#6a1b9a; cursor:pointer; font-size:12px; display:flex; align-items:center; gap:5px;">
                        <input type="checkbox" id="use-anon-ticket"> 👻 익명 암살권 사용 (보유: ${myProfile.anonTickets || 0}개)
                    </label>
                </div>
            </div>
            
            <button onclick="submitEvaluationFinal()" style="width:100%; padding:15px; background:#333d4b; color:white; border:none; border-radius:12px; font-weight:bold; font-size:15px; cursor:pointer; margin-bottom:10px; transition:0.2s;">🚀 평가 보내기</button>
            <button onclick="kickUser('${friend.email}', '${escapeHtml(friend.name)}')" style="width:100%; padding:12px; background:#f2f4f6; color:#4e5968; border:1px solid #e5e8eb; border-radius:12px; font-weight:bold; cursor:pointer; font-size:13px; margin-bottom:10px;">🚪 이 유저 내보내기 투표 발의</button>
            <button onclick="document.getElementById('eval-modal').style.display='none'" style="width:100%; padding:12px; background:#f2f4f6; color:#8b95a1; border:none; border-radius:12px; font-weight:bold; cursor:pointer; font-size:14px;">취소</button>
        </div>
    `;
    modal.style.display = 'flex'; setTimeout(() => drawFriendPriceChart(friend), 50);
}

// 🌱 상장폐지된 친구의 재상장 투표 발의 (과반 찬성이면 10,000p로 복귀)
window.proposeRevival = async function(targetEmail, targetName) {
    if (targetEmail === myEmail) { alert("💀 상장폐지된 코인입니다. 클럽 친구가 재상장 투표를 열어줄 수 있어요."); return; }
    if (!confirm(`💀 [${targetName}] 님은 상장폐지된 코인이라 평가할 수 없습니다.\n\n🌱 재상장 투표를 열까요? 과반수가 찬성하면 10,000p로 다시 시작합니다.`)) return;
    const reason = prompt(`[${targetName}] 님을 다시 상장시키고 싶은 이유를 간단히 적어주세요:`);
    if (!reason || reason.trim() === "") return;

    showLoading();
    try {
        const res = await fetch(`${BACKEND_URL}/api/agenda/create`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` },
            body: JSON.stringify({ room_code: currentRoomCode, creator_email: myEmail, target_email: targetEmail, agenda_type: 'revival', reason: reason.trim() })
        });
        const data = await res.json();
        if (data.status === 'success') { showToast(data.message); await forceSync(); switchTab('meeting'); } else { alert(data.message); }
    } catch(e) { alert("통신 오류"); } finally { hideLoading(); }
}

window.kickUser = async function(targetEmail, targetName) {
    if (targetEmail === myEmail) { alert("자신을 내보낼 수 없습니다."); return; }
    const reason = prompt(`[${targetName}] 님을 클럽에서 내보내는 투표를 발의합니다.\n포인트 소모는 없습니다.\n\n내보내려는 사유를 간단히 적어주세요:`);
    if (!reason || reason.trim() === "") return;
    if(!confirm(`정말로 이 유저를 내보내는 투표를 시작하시겠습니까?`)) return;

    document.getElementById('eval-modal').style.display = 'none'; showLoading();
    try {
        const res = await fetch(`${BACKEND_URL}/api/agenda/create`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` },
            body: JSON.stringify({ room_code: currentRoomCode, creator_email: myEmail, target_email: targetEmail, agenda_type: 'kick', reason: reason.trim() })
        });
        const data = await res.json();
        if(data.status === 'success') { showToast(data.message); await forceSync(); switchTab('meeting'); triggerShake(); } else { alert(data.message); }
    } catch(e) { alert("통신 오류"); } finally { hideLoading(); }
}

// 변동폭 버튼에 실제 %와 예상 금액 표시 (서버와 같은 계산: 그때의 주가 × % × 오늘 이벤트 배수, 반올림)
function showEvalPreview(sign) {
    const mult = evalMultiplier(evalState.type);
    [1, 2, 3].forEach(i => {
        const pct = i * mult;
        document.getElementById(`eval-int-${i}-pct`).textContent = `${sign}${pct}%`;
        document.getElementById(`eval-int-${i}-pts`).textContent = `${sign}${Math.round(Math.max(currentSelectedFriend.price, 0) * pct / 100).toLocaleString()}p`;
    });
    const note = document.getElementById('eval-event-note');
    if (note) {
        note.style.display = mult > 1 ? 'block' : 'none';
        note.style.color = evalState.type === 'good' ? '#e03158' : '#1c64d9';
        note.textContent = evalState.type === 'good' ? '👼 오늘은 천사의 날! 호평이 1.5배로 올라가요' : '🐻 오늘은 베어 마켓! 악평이 1.5배로 깎여요';
    }
}
function selectEvalType(type) { 
    evalState.type = type; evalState.intensity = null; 
    const goodBtn = document.getElementById('eval-type-good'); const badBtn = document.getElementById('eval-type-bad'); const intSec = document.getElementById('eval-intensity-section'); 
    goodBtn.style.background = 'white'; goodBtn.style.color = '#ff3b30'; badBtn.style.background = 'white'; badBtn.style.color = '#3182f6'; 

    if (type === 'good') { 
        goodBtn.style.background = '#ff3b30'; goodBtn.style.color = 'white'; goodBtn.innerHTML = `👍 호평하기`; badBtn.innerHTML = `👎 악평하기`;
        showEvalPreview('+'); 
        const sec = document.getElementById('anon-section'); if(sec) { sec.style.display = 'none'; document.getElementById('use-anon-ticket').checked = false; }
    } else { 
        badBtn.style.background = '#3182f6'; badBtn.style.color = 'white'; badBtn.innerHTML = `👎 악평하기`; goodBtn.innerHTML = `👍 호평하기`;
        showEvalPreview('-'); 
        if (myProfile.anonTickets > 0) { document.getElementById('anon-section').style.display = 'block'; }
    } 
    intSec.style.display = 'block'; 
    [1, 2, 3].forEach(i => { const btn = document.getElementById(`eval-int-${i}`); btn.style.background = 'white'; btn.style.color = '#333d4b'; btn.style.borderColor = '#e5e8eb'; }); 
}
function selectEvalIntensity(intensity) { evalState.intensity = intensity; const color = evalState.type === 'good' ? '#ff3b30' : '#3182f6'; const bgColor = evalState.type === 'good' ? '#fff2f2' : '#f0f8ff'; [1, 2, 3].forEach(i => { const btn = document.getElementById(`eval-int-${i}`); if (i === intensity) { btn.style.background = bgColor; btn.style.color = color; btn.style.borderColor = color; } else { btn.style.background = 'white'; btn.style.color = '#333d4b'; btn.style.borderColor = '#e5e8eb'; } }); }

function submitEvaluationFinal() { if (!evalState.type) { alert("평가 종류(호평/악평)를 선택해주세요."); return; } if (!evalState.intensity) { alert("변동폭(1%, 2%, 3%)을 선택해주세요."); return; } submitEvaluation(evalState.type, evalState.intensity); }

async function submitEvaluation(evalType, intensity) {
    if (!currentSelectedFriend) return;
    if (evalType === 'good' && myProfile.goodTickets <= 0) { alert("남은 호평권이 없습니다!"); return; }
    if (evalType === 'bad' && myProfile.badTickets <= 0) { alert("남은 악평권이 없습니다!"); return; }
    const reasonInput = document.getElementById('eval-reason-input'); const reasonText = reasonInput ? reasonInput.value.trim() : "";
    if (!reasonText) { alert("평가 사유를 반드시 작성해 주세요!"); if(reasonInput) reasonInput.focus(); return; }
    
    const anonCheckbox = document.getElementById('use-anon-ticket');
    const isAnonymous = anonCheckbox && anonCheckbox.checked;

    if (evalType === 'bad') {
        const dropAmount = Math.round(Math.max(currentSelectedFriend.price, 0) * intensity * evalMultiplier('bad') / 100);  // 그때의 주가 × 오늘 이벤트 배수
        const expectedPrice = currentSelectedFriend.price - dropAmount;
        const maxPrice = currentSelectedFriend.maxPrice || 20000;
        if (expectedPrice <= maxPrice * 0.3) {
            const proceed = confirm(`🚨 [경고] 치명타 임박!\n\n이 악평이 수락되면 상대방은 최고가 대비 -70% 이하로 폭락하여 즉시 '상장폐지 심사' 위기에 빠집니다.\n\n정말로 쏘시겠습니까? 😈`);
            if (!proceed) return;
        }
    }

    document.getElementById('eval-modal').style.display = 'none'; showLoading();
    try {
        const res = await fetch(`${BACKEND_URL}/api/evaluate`, { 
            method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` }, 
            body: JSON.stringify({ evaluator_email: myEmail, target_email: currentSelectedFriend.email, eval_type: evalType, intensity: intensity, reason: reasonText, is_anonymous: isAnonymous, room_code: currentRoomCode || "" }) 
        });
        const data = await res.json(); 
        if (data.status === 'success') { 
            if (evalType === 'good') triggerConfetti();
            else triggerShake();
            alert(data.message); 
            await forceSync(); 
        } else { alert(data.message); }
    } catch(err) { alert("네트워크 오류 발생"); } finally { hideLoading(); }
}

async function submitVote(roomCode, agendaId, voteType) { 
    event.stopPropagation(); showLoading(); 
    try { 
        const res = await fetch(`${BACKEND_URL}/api/agenda/vote`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` }, body: JSON.stringify({ room_code: roomCode, agenda_id: agendaId, voter_email: myEmail, vote_type: voteType }) }); 
        const data = await res.json(); 
        if (data.status === 'resolved') { alert(`⚖️ [최종 판결]\n${data.message}`); await forceSync(); switchTab('meeting'); } else if (data.status === 'success') { showToast("📥 투표 완료"); await forceSync(); switchTab('meeting'); } else { alert(data.message); } 
    } catch(err) { alert("네트워크 오류"); } finally { hideLoading(); }
}

async function createNewRoom() { 
    const name = prompt("새 투자 클럽 이름을 입력하세요:"); 
    if(!name || name.trim() === "") return; 
    
    showLoading(); 
    try { 
        const res = await fetch(`${BACKEND_URL}/api/room/create`, { 
            method: 'POST', 
            headers: { 
                'Content-Type': 'application/json', 
                'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` 
            }, 
            body: JSON.stringify({ email: myEmail, room_name: name.trim() }) 
        }); 
        
        const data = await res.json(); 
        if(data.status === 'success') { 
            alert(`🎉 클럽 생성 완료!\n초대 코드: [ ${data.room_code} ]`); 
            await forceSync(); 
        } else {
            alert(data.message);
        }
    } catch(err) { 
        alert("서버 오류"); 
    } finally { 
        hideLoading(); 
    } 
}

async function doDailyAttendance() { 
    showLoading();
    try {
        const res = await fetch(`${BACKEND_URL}/api/reward`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` }, body: JSON.stringify({ email: myEmail, reward_type: 'attendance' }) });
        const data = await res.json(); if(data.status === 'success') { myProfile = data.profile; showToast(data.message); updateTicker(); renderProfile(); triggerConfetti(); } else { showToast(data.message); }
    } catch(err) { alert("서버 오류"); } finally { hideLoading(); }
}

function watchAd(type) {
    currentAdRewardType = type;
    document.getElementById('ad-modal').style.display = 'flex'; let timeLeft = 3; document.getElementById('ad-timer').textContent = `광고 준비 중... (${timeLeft}초)`;
    const btn = document.getElementById('ad-close-btn'); btn.textContent = "광고를 끝까지 시청해주세요"; btn.style.background = "#e5e8eb"; btn.style.color = "#8b95a1"; btn.disabled = true; btn.onclick = null;
    adInterval = setInterval(() => { timeLeft--; if (timeLeft > 0) { document.getElementById('ad-timer').textContent = `광고 시청 중... (${timeLeft}초)`; } else { clearInterval(adInterval); document.getElementById('ad-timer').textContent = "✅ 시청 완료!"; btn.textContent = "보상 받기 🎁"; btn.style.background = "#3182f6"; btn.style.color = "white"; btn.disabled = false; btn.onclick = () => claimAdReward(false); } }, 1000);
}

async function claimAdReward() { 
    document.getElementById('ad-modal').style.display = 'none'; showLoading();
    try {
        const res = await fetch(`${BACKEND_URL}/api/reward`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` }, body: JSON.stringify({ email: myEmail, reward_type: currentAdRewardType }) });
        const data = await res.json(); if(data.status === 'success') { myProfile = data.profile; showToast(data.message); updateTicker(); renderProfile(); triggerConfetti(); } else { showToast(data.message); }
    } catch(err) { alert("서버 오류"); } finally { hideLoading(); }
}

async function claimWeeklyTickets() { 
    showLoading();
    try {
        const res = await fetch(`${BACKEND_URL}/api/reward`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` }, body: JSON.stringify({ email: myEmail, reward_type: 'weekly' }) });
        const data = await res.json(); if(data.status === 'success') { myProfile = data.profile; showToast(data.message); updateTicker(); renderProfile(); triggerConfetti(); } else { showToast(data.message); }
    } catch(err) { alert("서버 오류"); } finally { hideLoading(); }
}


window.buyShopItem = async function(itemType, cost) {
    if (myProfile.price < cost) { alert("잔고가 부족합니다!"); return; }
    let extraData = "";
    
    // 🔥 포인트 상점에서도 글로벌 확성기 구매 시 메시지를 입력받습니다.
    if (itemType === 'megaphone') {
        extraData = prompt("전국구 뉴스 티커에 띄울 메시지를 입력하세요 (최대 30자, 1시간 유지):"); 
        if (!extraData || extraData.trim() === "") return; 
        if (extraData.length > 30) { alert("30자 이내로 입력해주세요."); return; } 
    } else if (itemType === 'nickname_color_ticket') {
        if (!confirm(`${cost}p를 지불하고 '닉네임 컬러 변경권'을 구매하시겠습니까?`)) return;
    } else if (itemType === 'club_megaphone') {
        if (!confirm(`${cost}p를 지불하고 '클럽 확성기'를 인벤토리에 추가하시겠습니까?`)) return;
    } else { 
        if (!confirm(`${cost}p를 지불하고 구매하시겠습니까?`)) return; 
    }
    
    showLoading();
    try {
        const res = await fetch(`${BACKEND_URL}/api/shop/buy`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` }, body: JSON.stringify({ email: myEmail, item_type: itemType, extra_data: extraData }) });
        const data = await res.json(); if (data.status === 'success') { showToast(data.message); await forceSync(); triggerConfetti(); } else { alert(data.message); }
    } catch(e) { alert("통신 오류"); } finally { hideLoading(); }
}

window.buyCashItem = async function(itemType) {
    let extraData = "";
    if (itemType === 'megaphone') { 
        extraData = prompt("전국구 뉴스 티커에 띄울 메시지를 입력하세요 (최대 30자, 1시간 유지):"); 
        if (!extraData || extraData.trim() === "") return; 
        if (extraData.length > 30) { alert("30자 이내로 입력해주세요."); return; } 
    }
    
    if (itemType !== 'theme_none') {
        if (!confirm("💳 테스트 환경이므로 실제 과금 없이 [무료 가상 결제]가 진행됩니다.\n계속하시겠습니까?")) return;
    }

    showLoading();
    try {
        const res = await fetch(`${BACKEND_URL}/api/cash-shop/buy`, { 
            method: 'POST', 
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` }, 
            body: JSON.stringify({ email: myEmail, item_type: itemType, extra_data: extraData }) 
        });
        const data = await res.json(); 
        if (data.status === 'success') { showToast(data.message); await forceSync(); triggerConfetti(); } 
        else { alert(data.message); }
    } catch(e) { alert("통신 오류"); } finally { hideLoading(); }
}

function openProfileModal() { 
    document.getElementById('profile-modal').style.display = 'flex';
    renderTitleSelect();
    
    const grid = document.getElementById('default-profiles-grid'); 
    grid.innerHTML = DEFAULT_AVATARS.map(url => {
        const isSelected = myProfile.profileImage === url;
        const boxStyle = isSelected ? 'border: 3px solid #3182f6;' : 'border: 3px solid transparent; box-shadow: 0 2px 4px rgba(0,0,0,0.05);';
        return `<div onclick="selectDefaultProfile('${url}')" style="cursor: pointer; border-radius: 12px; overflow: hidden; background: #f2f4f6; transition: transform 0.1s; ${boxStyle}"><img src="${url}" style="width: 100%; height: 100%; display: block; object-fit: cover;"></div>`;
    }).join(''); 

    const themeContainer = document.getElementById('owned-themes-container');
    if (themeContainer) {
        const owned = myProfile.ownedThemes || ['none'];
        
        const themes = [
            { id: 'none', name: '일반 테마 (기본)', emoji: '👤' },
            { id: 'neon', name: '홀로그램 네온', emoji: '✨', class: 'theme-neon' },
            { id: 'fire', name: '지옥의 불꽃', emoji: '🔥', class: 'theme-fire' }
        ];
        
        themeContainer.innerHTML = themes.map(t => {
            if (!owned.includes(t.id)) return '';
            const isEquipped = myProfile.profileTheme === t.id;
            return `
                <div onclick="selectTheme('${t.id}')" class="${t.id !== 'none' ? t.class : ''}" style="cursor:pointer; padding:12px; border-radius:12px; background:${isEquipped ? '#e8f5e9' : '#f9fafb'}; border:${isEquipped ? '2px solid #2e7d32' : '2px solid transparent'}; display:flex; justify-content:space-between; align-items:center;">
                    <div style="font-weight:bold; font-size:14px; color:#333d4b; display:flex; align-items:center; gap:8px;"><span style="font-size:16px;">${t.emoji}</span> ${t.name}</div>
                    ${isEquipped ? '<div style="font-size:12px; color:#2e7d32; font-weight:bold;">✅ 장착 중</div>' : '<div style="font-size:12px; color:#8b95a1; font-weight:bold;">장착하기</div>'}
                </div>
            `;
        }).join('');
    }

    // --- [신규 추가] 프로필 모달 내 닉네임 컬러 변경 UI 동적 생성 ---
    let colorContainer = document.getElementById('color-ticket-container');
    if (!colorContainer) {
        colorContainer = document.createElement('div');
        colorContainer.id = 'color-ticket-container';
        // 테마 컨테이너 바로 위에 삽입합니다.
        const themeContainer = document.getElementById('owned-themes-container');
        if (themeContainer && themeContainer.parentNode) {
            themeContainer.parentNode.insertBefore(colorContainer, themeContainer);
        }
    }
    
    // 남은 티켓 수 렌더링 및 색상 선택기 HTML
    const colorTicketCount = myProfile.nickname_color_tickets || 0;
    colorContainer.innerHTML = `
        <div style="background: #f9fafb; padding: 15px; border-radius: 12px; margin-bottom: 15px; border: 1px solid #e5e8eb; text-align: left;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
                <div style="font-weight: bold; font-size: 14px; color: #333d4b;">🎨 닉네임 컬러 변경권</div>
                <div style="font-size: 12px; color: #8b95a1; font-weight: bold;">보유: ${colorTicketCount}개</div>
            </div>
            <div style="display: flex; gap: 10px; align-items: center;">
                <input type="color" id="new-nickname-color" value="${safeColor(myProfile.nameColor)}" style="width: 40px; height: 40px; border: none; cursor: pointer; padding: 0; background: transparent; border-radius: 8px;">
                <button onclick="useColorTicket()" style="flex: 1; padding: 10px; background: #333d4b; color: white; border: none; border-radius: 8px; font-weight: bold; cursor: pointer;">변경권 1개 사용하기</button>
            </div>
        </div>
    `;
}

function closeProfileModal() { document.getElementById('profile-modal').style.display = 'none'; }
function selectDefaultProfile(url) { myProfile.profileImage = url; saveData(); showToast("프로필 아바타 변경!"); openProfileModal(); renderProfile(); }

window.selectTheme = function(themeId) {
    myProfile.profileTheme = themeId;
    saveData();
    showToast("테마 장착 완료!");
    openProfileModal(); 
    renderProfile();
    triggerConfetti();
};

async function changeNickname() { const newName = prompt("변경할 닉네임 (최대 8자):"); if(!newName || newName.trim() === "" || newName.trim() === myProfile.name) return; if (/[^a-zA-Z0-9가-힣]/.test(newName.trim())) { alert("특수문자 불가"); return; } try { const res = await fetch(`${BACKEND_URL}/api/check-nickname?nickname=${encodeURIComponent(newName.trim())}`); const data = await res.json(); if(!data.available) { alert(data.message); return; } myProfile.name = newName.trim(); myUsername = myProfile.name; localStorage.setItem('fc_username', myUsername); saveData(); showToast("변경 완료!"); renderProfile(); } catch(err) { alert("오류 발생"); } }

let fileInput = document.getElementById('custom-image-upload');
if(fileInput) { fileInput.addEventListener('change', async function(e) { const file = e.target.files[0]; if(!file) return; const formData = new FormData(); formData.append("image", file); try { const response = await fetch(`${BACKEND_URL}/api/upload`, { method: "POST", headers: { "Authorization": `Bearer ${localStorage.getItem('fc_id_token')}` }, body: formData }); const data = await response.json(); if (data.url) { myProfile.profileImage = data.url; saveData(); showToast("📸 업로드 완료!"); closeProfileModal(); renderProfile(); triggerConfetti(); } else { showToast("🚨 업로드 실패"); } } catch(err) { showToast("🚨 네트워크 오류"); } }); }

function decodeJwtResponse(token) { let base64Url = token.split('.')[1]; let base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/'); return JSON.parse(decodeURIComponent(atob(base64).split('').map(function(c) { return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2); }).join(''))); }

function showLoginScreen() {
    let loginDiv = document.getElementById('login-overlay'); if (!loginDiv) { loginDiv = document.createElement('div'); loginDiv.id = 'login-overlay'; loginDiv.style.cssText = "position:fixed; top:0; left:0; width:100%; height:100%; background:#f2f4f6; z-index:9999; display:flex; flex-direction:column; justify-content:center; align-items:center;"; document.body.appendChild(loginDiv); }
    loginDiv.innerHTML = `<div style="background:white; padding:40px 30px; border-radius:20px; box-shadow:0 10px 20px rgba(0,0,0,0.1); text-align:center; width:80%; max-width:350px;"><div style="font-size:60px; margin-bottom:15px;">💰</div><h1 style="margin:0 0 10px 0; color:#333d4b; font-size:24px;">친구 코인 접속</h1><button onclick="triggerGoogleIntent('login')" style="width:100%; padding:15px; background:#333d4b; color:white; border:none; border-radius:12px; font-size:16px; font-weight:bold; cursor:pointer; margin-bottom:10px;">기존 계정으로 로그인</button><button onclick="triggerGoogleIntent('signup')" style="width:100%; padding:15px; background:#e8f5e9; color:#2e7d32; border:none; border-radius:12px; font-size:16px; font-weight:bold; cursor:pointer; margin-bottom:25px;">새로 시작하기 (회원가입)</button><div id="google-btn-container" style="display:none; justify-content:center;"></div></div>`;
    if (!document.getElementById('google-jssdk')) { const script = document.createElement('script'); script.id = 'google-jssdk'; script.src = "https://accounts.google.com/gsi/client"; script.async = true; script.defer = true; script.onload = () => { google.accounts.id.initialize({ client_id: "837250448431-hrlfbnof2bf4acofs03e28t3qdpkun5g.apps.googleusercontent.com", callback: handleCredentialResponse }); google.accounts.id.renderButton(document.getElementById("google-btn-container"), { theme: "outline", size: "large", shape: "pill" }); }; document.head.appendChild(script); } 
    else { google.accounts.id.initialize({ client_id: "837250448431-hrlfbnof2bf4acofs03e28t3qdpkun5g.apps.googleusercontent.com", callback: handleCredentialResponse }); google.accounts.id.renderButton(document.getElementById("google-btn-container"), { theme: "outline", size: "large", shape: "pill" }); }
}
function triggerGoogleIntent(intent) { loginIntent = intent; document.getElementById('google-btn-container').style.display = 'flex'; }

async function handleCredentialResponse(response) {
    const responsePayload = decodeJwtResponse(response.credential); const tempEmail = responsePayload.email; const idToken = response.credential;
    localStorage.setItem('fc_id_token', idToken); localStorage.setItem('fc_email', tempEmail);
    const overlay = document.getElementById('login-overlay'); if(overlay) overlay.innerHTML = `<div style="font-size:20px; font-weight:bold; color:#333d4b;">서버 연결 중... ⏳</div>`; 
    try {
        const serverResponse = await fetch(`${BACKEND_URL}/api/data?t=${new Date().getTime()}`, { headers: { "Authorization": `Bearer ${idToken}`, "Cache-Control": "no-cache" } }); 
        const serverData = await serverResponse.json();
        readNotiState(serverData);
        if (loginIntent === 'login' && serverData.isNewUser) { alert("가입 정보가 없습니다. 새로 시작하기를 이용해 주세요."); localStorage.clear(); location.reload(); return; }
        myEmail = tempEmail;
        if (serverData.isNewUser) { showNicknameSetupScreen(responsePayload.picture); } 
        else { myProfile = serverData.profile; myUsername = myProfile.name; localStorage.setItem('fc_username', myUsername); myNotifications = serverData.noti || []; myRooms = serverData.my_rooms || []; globalRanking = serverData.global_ranking || []; clubRanking = serverData.club_ranking || []; myClubRanks = serverData.my_club_ranks || []; titleCatalog = serverData.title_catalog || []; globalMegaphone = serverData.megaphone_msg || ""; dailyEvent = { id: serverData.daily_event_id || "none", msg: serverData.daily_event_msg || "" }; if(overlay) overlay.remove(); finishSetup(); }
    } catch(err) { alert("연결 실패"); localStorage.clear(); location.reload(); }
}
function handleLogout() { localStorage.clear(); location.reload(); }
function showNicknameSetupScreen(googlePicture) { let overlay = document.getElementById('login-overlay'); overlay.innerHTML = `<div style="background:white; padding:40px 30px; border-radius:20px; text-align:center; width:80%; max-width:350px;"><div style="font-size:40px; margin-bottom:15px;">👋</div><h1 style="margin:0; font-size:22px;">닉네임 설정</h1><input type="text" id="new-nickname-input" placeholder="닉네임" style="width:100%; padding:15px; border:1px solid #e5e8eb; border-radius:12px; text-align:center; margin:15px 0 10px 0;"><p id="nickname-error" style="color:#ff3b30; font-size:12px; margin-bottom:20px; height:15px;"></p><button onclick="submitNewNickname('${googlePicture || ''}')" style="width:100%; padding:15px; background:#3182f6; color:white; border:none; border-radius:12px; font-weight:bold; cursor:pointer;">시작하기 🚀</button></div>`; }
async function submitNewNickname(googlePicture) { const inputEl = document.getElementById('new-nickname-input'); const errorEl = document.getElementById('nickname-error'); const newName = inputEl.value.trim(); if(!newName) { errorEl.textContent = "닉네임을 입력하세요."; return; } if (/[^a-zA-Z0-9가-힣]/.test(newName)) { errorEl.textContent = "특수문자 금지"; return; } try { const res = await fetch(`${BACKEND_URL}/api/check-nickname?nickname=${encodeURIComponent(newName)}`); const data = await res.json(); if(!data.available) { errorEl.textContent = data.message; return; } myProfile = JSON.parse(JSON.stringify(defaultProfile)); myProfile.name = newName; if (googlePicture) myProfile.profileImage = googlePicture; myUsername = newName; localStorage.setItem('fc_username', myUsername); saveData(); const overlay = document.getElementById('login-overlay'); if(overlay) overlay.remove(); finishSetup(); } catch(err) { errorEl.textContent = "서버 오류"; } }

async function initializeApp() { 
    try { 
        const token = localStorage.getItem('fc_id_token'); if(!token) { showLoginScreen(); return; }
        const homeView = document.getElementById('friend-list'); if(homeView && (!myProfile)) { homeView.innerHTML = `<div style="text-align:center; padding:60px 20px; color:#3182f6; font-weight:bold; font-size:16px;">💤 서버 데이터 불러오는 중...</div>`; }
        showLoading();
        const serverResponse = await fetch(`${BACKEND_URL}/api/data?t=${new Date().getTime()}`, { headers: { "Authorization": `Bearer ${token}`, "Cache-Control": "no-cache" } }); 
        const serverData = await serverResponse.json(); 
        readNotiState(serverData);
        if (serverData.status === 'unauthenticated' || serverData.isNewUser) { showLoginScreen(); return; } 
        myProfile = serverData.profile; myEmail = localStorage.getItem('fc_email'); myUsername = myProfile.name; myNotifications = serverData.noti || []; myRooms = serverData.my_rooms || []; globalRanking = serverData.global_ranking || []; clubRanking = serverData.club_ranking || []; myClubRanks = serverData.my_club_ranks || []; titleCatalog = serverData.title_catalog || []; globalMegaphone = serverData.megaphone_msg || ""; dailyEvent = { id: serverData.daily_event_id || "none", msg: serverData.daily_event_msg || "" };
        const overlay = document.getElementById('login-overlay'); if(overlay) overlay.remove(); finishSetup();
    } catch(err) { console.error(err); alert("서버 연결에 실패했습니다."); } finally { hideLoading(); }
}

async function forceSync() {
    if (!localStorage.getItem('fc_id_token') || isSyncing) return;
    isSyncing = true;
    const fetchStart = Date.now();
    try {
        const res = await fetch(`${BACKEND_URL}/api/data?t=${new Date().getTime()}`, { headers: { "Authorization": `Bearer ${localStorage.getItem('fc_id_token')}`, "Cache-Control": "no-cache" } });
        const text = await res.text();
        // 5초마다 받아오지만, 내용이 그대로면 1분에 한 번만 다시 그려요 (남은 시간 표시 갱신용)
        if (text === lastSyncText && Date.now() - lastSyncRender < 60000) { isSyncing = false; return; }
        lastSyncText = text; lastSyncRender = Date.now();
        const data = JSON.parse(text);
        readNotiState(data, fetchStart);
        if(data.status === 'unauthenticated' || data.isNewUser) { isSyncing = false; return; }
        myProfile = data.profile; myNotifications = data.noti || []; myRooms = data.my_rooms || []; globalRanking = data.global_ranking || []; clubRanking = data.club_ranking || []; myClubRanks = data.my_club_ranks || []; titleCatalog = data.title_catalog || []; globalMegaphone = data.megaphone_msg || ""; dailyEvent = { id: data.daily_event_id || "none", msg: data.daily_event_msg || "" };
        const activeView = document.querySelector('.view-active');
        if(activeView) {
            const chatInput = document.getElementById('chat-input'); const isChatFocused = chatInput && document.activeElement === chatInput; const currentChatText = chatInput ? chatInput.value : '';
            const chatBox = document.getElementById('chat-box'); const isAtBottom = chatBox ? (chatBox.scrollHeight - chatBox.scrollTop <= chatBox.clientHeight + 30) : true;
            refreshMinigameModal();
            if(activeView.id === 'home-view') renderHome(); if(activeView.id === 'meeting-view') renderMeeting(); if(activeView.id === 'ranking-view') renderRanking(); if(activeView.id === 'noti-view') renderNoti(); if(activeView.id === 'profile-view') renderProfile();
            if (isChatFocused && document.getElementById('chat-input')) { const newChatInput = document.getElementById('chat-input'); if(newChatInput) { newChatInput.focus(); newChatInput.value = currentChatText; } }
            const newChatBox = document.getElementById('chat-box'); if (newChatBox && isAtBottom) { newChatBox.scrollTop = newChatBox.scrollHeight; }
            updateTicker();
        }
    } catch(e) {}
    isSyncing = false;
}

// 🔋 자동 동기화: 화면을 보고 있을 때만 5초마다 받아와요.
// - 다른 탭·다른 앱으로 가거나 폰 화면을 끄면 멈추고, 돌아오면 바로 한 번 받아온 뒤 다시 시작해요.
// - 2분 넘게 아무 조작이 없으면 15초 간격으로 늦춰요 (배터리·서버 부하 줄이기).
const SYNC_ACTIVE_MS = 5000, SYNC_IDLE_MS = 15000, IDLE_AFTER_MS = 2 * 60 * 1000;
let lastUserActivity = Date.now(); let lastAutoSyncAt = 0;
['pointerdown', 'keydown', 'touchstart', 'scroll', 'wheel'].forEach(ev =>
    window.addEventListener(ev, () => { lastUserActivity = Date.now(); }, { passive: true, capture: true }));
function autoSyncTick() {
    if (document.hidden) return;
    const idle = Date.now() - lastUserActivity > IDLE_AFTER_MS;
    if (idle && Date.now() - lastAutoSyncAt < SYNC_IDLE_MS - 500) return;
    lastAutoSyncAt = Date.now();
    forceSync();
}
function stopAutoSync() { if (autoSyncInterval) { clearInterval(autoSyncInterval); autoSyncInterval = null; } }
function startAutoSync() { stopAutoSync(); if (document.hidden) return; autoSyncInterval = setInterval(autoSyncTick, SYNC_ACTIVE_MS); }
document.addEventListener('visibilitychange', () => {
    if (!myProfile) return;  // 로그인 전에는 아무것도 안 해요
    if (document.hidden) { stopAutoSync(); return; }
    lastUserActivity = Date.now(); lastAutoSyncAt = Date.now();
    forceSync(); startAutoSync();
});

function finishSetup() { 
    if (myProfile && !myProfile.roomAliases) myProfile.roomAliases = {}; 
    if (myProfile && myProfile.shieldCount === undefined) myProfile.shieldCount = 0;
    if (myProfile && myProfile.anonTickets === undefined) myProfile.anonTickets = 0;
    if (myProfile && !myProfile.profileTheme) myProfile.profileTheme = 'none';
    if (myProfile && !myProfile.ownedThemes) myProfile.ownedThemes = ['none'];
    if (myProfile && !myProfile.badges) myProfile.badges = []; 
    if (myProfile && !myProfile.stats) myProfile.stats = { goodGiven: 0, badGiven: 0, trialCount: 0 }; 
    if (myProfile && !myProfile.priceHistory) { myProfile.priceHistory = [myProfile.basePrice, myProfile.price]; myProfile.timeHistory = ["시작", getCurrentTime()]; } 
    else if (myProfile && !myProfile.timeHistory) { myProfile.timeHistory = myProfile.priceHistory.map(() => ""); }
    updateTicker(); switchTab('home'); 
    startAutoSync();
    
    const urlParams = new URLSearchParams(window.location.search); const joinCode = urlParams.get('join');
    if (joinCode) { setTimeout(() => joinExistingRoom(joinCode), 500); }
}

// 🌐 카톡·인스타 같은 앱 안의 브라우저(인앱 브라우저)는 구글이 로그인을 막아요 (400 오류).
//    로그인 전에 알아채서 외부 브라우저(크롬·사파리)로 같은 주소(초대 코드 포함)를 열어 줍니다.
function openInExternalBrowser() {
    const ua = navigator.userAgent || '';
    const url = location.href;
    if (/KAKAOTALK/i.test(ua)) { location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(url); return true; }
    if (/Line\//i.test(ua)) { location.href = url + (url.includes('?') ? '&' : '?') + 'openExternalBrowser=1'; return true; }
    // 아이폰에서 진짜 Safari·크롬은 주소 정보에 'Safari/'가 붙지만, 앱 안의 브라우저는 대부분 빠져 있어요 (홈 화면 앱은 제외)
    const iosWebView = /iPhone|iPad|iPod/i.test(ua) && !/Safari\//i.test(ua) && !navigator.standalone;
    const inApp = iosWebView || /Discord|Instagram|FBAN|FBAV|FB_IAB|NAVER\(inapp|DaumApps|everytimeApp|Twitter|Threads|SamsungBrowser\/[^ ]* CrossApp|; wv\)/i.test(ua);
    if (!inApp) return false;
    if (/Android/i.test(ua)) {
        location.href = 'intent://' + url.replace(/^https?:\/\//, '') + '#Intent;scheme=https;package=com.android.chrome;end';
        return true;
    }
    // 아이폰의 다른 앱은 강제로 열 방법이 없어서 안내 화면을 보여줘요
    document.body.innerHTML = `<div style="min-height:100vh; display:flex; flex-direction:column; justify-content:center; align-items:center; padding:30px; text-align:center; background:#f2f4f6; font-family:sans-serif;">
        <div style="font-size:50px; margin-bottom:15px;">🧭</div>
        <h2 style="margin:0 0 12px; color:#333d4b;">Safari에서 열어 주세요</h2>
        <p style="color:#6b7684; line-height:1.6; margin:0 0 20px;">이 앱 안의 브라우저에서는 구글 로그인이 막혀 있어요.<br>화면 위·아래의 <b>⋯ 메뉴, 공유 버튼, 🧭 나침반</b> 중 하나를 눌러<br><b>"Safari로 열기"</b>를 골라 주세요.</p>
        <button id="copy-url-btn" style="padding:14px 24px; border:none; border-radius:12px; background:#3182f6; color:white; font-size:16px; font-weight:bold;">🔗 주소 복사하기</button>
    </div>`;
    document.getElementById('copy-url-btn').onclick = () => {
        (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(
            () => alert('주소를 복사했어요! Safari 주소창에 붙여넣어 주세요.'),
            () => prompt('아래 주소를 복사해서 Safari에 붙여넣어 주세요', url));
    };
    return true;
}

window.onload = () => {
    if (!localStorage.getItem('fc_id_token')) {
        if (openInExternalBrowser()) return;
        showLoginScreen();
    } else { initializeApp(); }
};

let myChartInstance = null; let lastChartKey = ''; 
function drawPriceChart() {
    const ctx = document.getElementById('priceChart'); if (!ctx || !myProfile || !myProfile.priceHistory) return;
    if (myChartInstance) { myChartInstance.destroy(); }
    const history = myProfile.priceHistory; const labels = (myProfile.timeHistory && myProfile.timeHistory.length === history.length) ? myProfile.timeHistory : history.map(() => '');
    const isUp = history[history.length - 1] >= history[0]; const lineColor = isUp ? '#ff3b30' : '#3182f6'; const bgColor = isUp ? 'rgba(255, 59, 48, 0.1)' : 'rgba(49, 130, 246, 0.1)';
    const chartKey = JSON.stringify(history); const animate = chartKey !== lastChartKey; lastChartKey = chartKey;  // 같은 그래프면 다시 그릴 때 애니메이션 생략
    myChartInstance = new Chart(ctx, { type: 'line', data: { labels: labels, datasets: [{ label: '내 주가 흐름', data: history, borderColor: lineColor, backgroundColor: bgColor, borderWidth: 3, pointRadius: 0, pointHoverRadius: 6, fill: true, tension: 0.4 }] }, options: { responsive: true, maintainAspectRatio: false, layout: { padding: { bottom: 10 } }, animation: animate ? { duration: 1200, easing: 'easeOutQuart' } : false, plugins: { legend: { display: false } }, scales: { x: { display: true, grid: { display: false }, ticks: { font: { size: 9 }, color: '#8b95a1', maxTicksLimit: 5, maxRotation: 0, callback: function(val, index) { const label = this.getLabelForValue(val); if (label && label.includes(' ')) { return label.split(' ')[0]; } return label; } } }, y: { display: true, position: 'right', grid: { color: '#f2f4f6', drawBorder: false }, ticks: { font: { size: 10, family: 'sans-serif' }, color: '#8b95a1' } } }, interaction: { intersect: false, mode: 'index' } } });
}

let friendChartInstance = null; 
function drawFriendPriceChart(friend) {
    const ctx = document.getElementById('friendFriendChartCanvas'); if (!ctx) return;
    if (friendChartInstance) { friendChartInstance.destroy(); }
    let history = []; let labels = [];
    if (friend.priceHistory && friend.priceHistory.length > 0) { history = [...friend.priceHistory]; labels = (friend.timeHistory && friend.timeHistory.length === history.length) ? [...friend.timeHistory] : history.map(() => ''); if (history[history.length - 1] !== friend.price) { history.push(friend.price); labels.push(getCurrentTime()); } } 
    else { history = [friend.basePrice || 20000, friend.price]; labels = ["시작", getCurrentTime()]; }
    const isUp = history[history.length - 1] >= history[0]; const lineColor = isUp ? '#ff3b30' : '#3182f6'; const bgColor = isUp ? 'rgba(255, 59, 48, 0.1)' : 'rgba(49, 130, 246, 0.1)';
    friendChartInstance = new Chart(ctx, { type: 'line', data: { labels: labels, datasets: [{ label: '주가 흐름', data: history, borderColor: lineColor, backgroundColor: bgColor, borderWidth: 3, pointRadius: 0, pointHoverRadius: 6, fill: true, tension: 0.4 }] }, options: { responsive: true, maintainAspectRatio: false, layout: { padding: { bottom: 10 } }, animation: { duration: 1200, easing: 'easeOutQuart' }, plugins: { legend: { display: false } }, scales: { x: { display: true, grid: { display: false }, ticks: { font: { size: 9 }, color: '#8b95a1', maxTicksLimit: 5, maxRotation: 0, callback: function(val, index) { const label = this.getLabelForValue(val); if (label && label.includes(' ')) { return label.split(' ')[0]; } return label; } } }, y: { display: true, position: 'right', grid: { color: '#f2f4f6', drawBorder: false }, ticks: { font: { size: 10 }, color: '#8b95a1' } } }, interaction: { intersect: false, mode: 'index' } } });
}

// 🔥 변경됨: 알림을 켤 때 서버에 내 스마트폰 주소(구독 정보)를 전송하는 로직 추가
window.togglePushNotification = async function() {
    const isCurrentlyEnabled = localStorage.getItem('fc_push_enabled') === 'true';
    
    if (isCurrentlyEnabled) {
        localStorage.setItem('fc_push_enabled', 'false');
        showToast("🔕 푸시 알림이 꺼졌습니다.");
    } else {
        if (!('serviceWorker' in navigator) || !('Notification' in window)) { 
            alert("푸시 알림을 지원하지 않는 브라우저/기기입니다."); return; 
        }
        
        let permission = Notification.permission;
        if (permission !== 'granted') {
            permission = await Notification.requestPermission();
        }

        if (permission !== 'granted') { 
            alert("알림 권한이 거부되었습니다. 브라우저 설정에서 알림을 허용해주세요."); 
            return; 
        }
        
        localStorage.setItem('fc_push_enabled', 'true');
        try {
            const registration = await navigator.serviceWorker.ready;
            
            // 🔥 [핵심] 브라우저 푸시 매니저를 통해 내 기기 고유 주소(Subscription) 발급받기
            const subscription = await registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToUint8Array(PUBLIC_VAPID_KEY)
            });

            // 🔥 [핵심] 발급받은 주소를 백엔드(서버)로 전송하여 DB에 저장
            await fetch(`${BACKEND_URL}/api/push/subscribe`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` },
                body: JSON.stringify(subscription)
            });

            registration.showNotification('🔔 친구 코인', {
                body: '서버와 푸시 알림 연결이 완료되었습니다!',
                icon: 'https://api.dicebear.com/7.x/bottts/svg?seed=Felix&backgroundColor=b6e3f4'
            });
            showToast("🔔 알림이 켜졌습니다!");
        } catch (e) {
            console.error(e);
            showToast("🚨 푸시 알림 설정 중 오류가 발생했습니다.");
        }
    }
    
    if (window.drawSettingsContent) window.drawSettingsContent();
};

// 🔥 변경됨: iOS/안드로이드 스타일의 원형 스위치(토글) UI 적용
window.openSettingsModal = function() {
    let modal = document.getElementById('settings-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'settings-modal';
        modal.style.cssText = "position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.5); z-index:99999; display:none; justify-content:center; align-items:center;";
        document.body.appendChild(modal);
    }

    // 창을 그리는 부분을 별도 함수로 분리하여 즉시 갱신 가능하게 만듦
    function drawSettingsContent() {
        const isPushEnabled = localStorage.getItem('fc_push_enabled') === 'true';

        modal.innerHTML = `
            <div style="background:white; padding:25px; border-radius:20px; width:85%; max-width:340px; text-align:left; box-shadow: 0 10px 25px rgba(0,0,0,0.2);">
                <h3 style="margin-top:0; color:#333d4b; text-align:center;">⚙️ 앱 설정</h3>
                
                <div style="margin-bottom: 20px;">
                    <label style="font-size:12px; font-weight:bold; color:#4e5968; display:block; margin-bottom:8px;">알림 설정</label>
                    <!-- 🔥 원이 좌우로 움직이는 스위치 UI 적용 -->
                    <div onclick="togglePushNotification(); drawSettingsContent();" style="display:flex; justify-content:space-between; align-items:center; padding:12px; border:1px solid #e5e8eb; border-radius:12px; background:#f9fafb; cursor:pointer;">
                        <span style="font-weight:bold; color:#333d4b; font-size:14px;">🚨 잠금화면 푸시 알림</span>
                        <div style="width:48px; height:28px; background:${isPushEnabled ? '#3182f6' : '#d1d6db'}; border-radius:14px; position:relative; transition:background 0.3s ease;">
                            <div style="width:24px; height:24px; background:white; border-radius:50%; position:absolute; top:2px; left:${isPushEnabled ? '22px' : '2px'}; box-shadow:0 2px 4px rgba(0,0,0,0.2); transition:left 0.3s ease;"></div>
                        </div>
                    </div>
                </div>

                <div style="margin-bottom: 20px;">
                    <label style="font-size:12px; font-weight:bold; color:#4e5968; display:block; margin-bottom:8px;">계정 관리</label>
                    <button onclick="handleLogout()" style="width:100%; padding:12px; background:#ffebee; color:#c62828; border:none; border-radius:12px; font-weight:bold; cursor:pointer; display:flex; align-items:center; justify-content:center; gap:6px;">🚪 로그아웃 (계정 전환)</button>
                </div>

                <button onclick="document.getElementById('settings-modal').style.display='none'" style="width:100%; padding:12px; background:#333d4b; color:white; border:none; border-radius:12px; font-weight:bold; cursor:pointer;">닫기</button>
            </div>
        `;
    }

    drawSettingsContent(); // 초기 창 그리기
    window.drawSettingsContent = drawSettingsContent; // 전역 스코프에 등록하여 버튼에서 사용 가능하게 함
    modal.style.display = 'flex';
};

// 🔥 [신규 추가] VAPID 키 변환 함수 및 공개키 설정
const PUBLIC_VAPID_KEY = "BPll-SjWR6p8HDTuUEJTUREqvjSCQn8kfLbfZMwRVR59FGf2onwcOvvqw-7zZR-EGeJ4gVXnnBtsU3TRj7Ja1q0";

function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const base64 = (base64String + padding).replace(/\-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) { outputArray[i] = rawData.charCodeAt(i); }
    return outputArray;
}

// 🔥 달력 일정 추가 기능 (폭죽 제거 버전)
window.submitNewEvent = async function() {
    const titleInput = document.getElementById('event-title-input');
    const startInput = document.getElementById('event-start-input');
    const endInput = document.getElementById('event-end-input');
    
    if (!titleInput || !startInput || !endInput) return;
    
    const title = titleInput.value.trim();
    const start_date = startInput.value;
    const end_date = endInput.value;
    
    if (!title) { alert("일정 내용을 입력해주세요!"); return; }
    if (!start_date || !end_date) { alert("날짜를 올바르게 선택해주세요!"); return; }
    
    document.getElementById('event-modal').style.display = 'none';
    showLoading();
    
    try {
        const res = await fetch(`${BACKEND_URL}/api/room/event/add`, {
            method: 'POST',
            headers: { 
                'Content-Type': 'application/json', 
                'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` 
            },
            body: JSON.stringify({
                room_code: currentRoomCode,
                start_date: start_date,
                end_date: end_date,
                title: title,
                creator_name: myProfile.name,
                creator_email: myEmail
            })
        });
        const data = await res.json();
        if (data.status === 'success') {
            showToast("📅 새 일정이 클럽에 공유되었습니다!");
            await forceSync(); 
            // triggerConfetti(); <-- 이 줄이 삭제되었습니다!
        } else {
            alert("일정 등록 실패: " + data.message);
        }
    } catch (err) {
        alert("일정 등록 중 서버 통신 오류가 발생했습니다.");
    } finally {
        hideLoading();
    }
};

// 🔥 [신규 추가] 달력 일정 삭제 기능 구현부
window.deleteEvent = async function(eventId) {
    if (!confirm("정말 이 공유 일정을 삭제하시겠습니까?")) return;
    
    showLoading();
    try {
        const res = await fetch(`${BACKEND_URL}/api/room/event/delete`, {
            method: 'POST',
            headers: { 
                'Content-Type': 'application/json', 
                'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` 
            },
            body: JSON.stringify({
                room_code: currentRoomCode,
                event_id: eventId,
                deleter_email: myEmail
            })
        });
        const data = await res.json();
        if (data.status === 'success') {
            showToast("❌ 일정을 삭제했습니다.");
            await forceSync(); // 화면 실시간 갱신
        } else {
            alert(data.message || "일정 삭제에 실패했습니다.");
        }
    } catch (err) {
        alert("일정 삭제 중 서버 통신 오류가 발생했습니다.");
    } finally {
        hideLoading();
    }
};

// 🔥 1. 칭호 적용 버튼을 눌렀을 때 실행되는 함수
window.changeEquippedTitle = async function() {
    const selectedTitle = document.getElementById('title-select').value;
    
    showLoading();
    try {
        const res = await fetch(`${BACKEND_URL}/api/title/equip`, {
            method: 'POST',
            headers: { 
                'Content-Type': 'application/json', 
                'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` 
            },
            body: JSON.stringify({ title: selectedTitle })
        });
        const data = await res.json();
        if (data.status === 'success') {
            showToast("🏷️ 칭호가 장착되었습니다!");
            await forceSync(); // 데이터 동기화로 화면 즉시 업데이트
        } else {
            alert(data.message);
        }
    } catch (err) {
        alert("통신 오류가 발생했습니다.");
    } finally {
        hideLoading();
    }
};

// 🔥 2. 프로필 모달창이 열릴 때 드롭다운에 내가 가진 칭호 목록을 채워주는 함수
window.renderTitleSelect = function() {
    const titleSelect = document.getElementById('title-select');
    if (!titleSelect || !myProfile) return;

    // 서버가 정리한 내 칭호 (도감에서 없어진 칭호는 빼고 보여줘요)
    const ownedTitles = (myProfile.titles || ["초보 투자자", "눈팅족", "주린이"]).filter(t => TITLE_DATA[t]);
    const currentTitle = myProfile.equippedTitle || "";

    // 드롭다운 초기화
    titleSelect.innerHTML = '<option value="">(칭호 없음)</option>';

    // 내가 가진 칭호들을 옵션으로 추가
    ownedTitles.forEach(title => {
        const option = document.createElement('option');
        option.value = title;
        
        // TITLE_DATA에서 이모티콘을 가져옵니다. (데이터에 없는 칭호일 경우 빈 문자열 처리)
        const icon = TITLE_DATA[title] ? TITLE_DATA[title].icon : ''; 
        option.text = `${icon} [${title}]`;
        
        if (title === currentTitle) option.selected = true; // 현재 장착 중인 칭호 자동 선택
        titleSelect.appendChild(option);
    });
    renderTitleBook();
};

// 🔥 3. 칭호 도감: 모든 칭호와 조건, 아직 못 딴 칭호는 🔒 + 진행도
function renderTitleBook() {
    const box = document.getElementById('title-book');
    if (!box) return;
    if (!titleCatalog.length) { box.innerHTML = '<div style="font-size:12px; color:#8b95a1;">칭호 정보를 불러오는 중이에요.</div>'; return; }
    const ownedCount = titleCatalog.filter(t => t.owned).length;
    const cats = [...new Set(titleCatalog.map(t => t.cat))];
    const fmt = n => Number(n).toLocaleString();
    let html = `<div style="font-size:12px; color:#4e5968; margin-bottom:8px;">모은 칭호 <b>${ownedCount}</b> / ${titleCatalog.length}</div>`;
    cats.forEach(cat => {
        html += `<div style="font-size:12px; font-weight:bold; color:#333d4b; margin:12px 0 6px;">${escapeHtml(cat)}</div>`;
        titleCatalog.filter(t => t.cat === cat).forEach(t => {
            const d = TITLE_DATA[t.name] || { icon: '🏅', color: '#333d4b', tier: t.tier };
            const tier = TITLE_TIER[t.tier] || TITLE_TIER.basic;
            let progress = '';
            if (!t.owned && t.goal > 1) {
                if (t.lower) progress = `<div style="font-size:11px; color:#8b95a1; margin-top:4px;">지금 ${fmt(t.cur)}p</div>`;
                else {
                    const pct = Math.min(100, Math.floor(t.cur / t.goal * 100));
                    progress = `<div style="display:flex; align-items:center; gap:6px; margin-top:5px;"><div style="flex:1; background:#e5e8eb; height:6px; border-radius:3px; overflow:hidden;"><div style="background:${d.color}; width:${pct}%; height:100%;"></div></div><span style="font-size:11px; color:#8b95a1;">${fmt(Math.min(t.cur, t.goal))}/${fmt(t.goal)}</span></div>`;
                }
            }
            html += `<div style="background:${t.owned ? '#ffffff' : '#f2f4f6'}; border:1px solid #e5e8eb; border-radius:10px; padding:8px 10px; margin-bottom:6px; ${t.owned ? '' : 'opacity:0.75;'}">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                    <span class="${t.owned ? tier.cls : ''}" style="color:${t.owned ? d.color : '#8b95a1'}; font-weight:${tier.bold ? 'bold' : 'normal'}; font-size:13px;">${t.owned ? d.icon : '🔒'} ${escapeHtml(t.name)}</span>
                    <span style="font-size:10px; color:#8b95a1;">${tier.label}</span>
                </div>
                <div style="font-size:11px; color:#6b7684; margin-top:2px;">${escapeHtml(t.desc)}</div>${progress}
            </div>`;
        });
    });
    box.innerHTML = html;
}

window.sendMegaphoneChat = async function() { 
    if (!myProfile.clubMegaphones || myProfile.clubMegaphones <= 0) { 
        alert("보유한 클럽 확성기가 없습니다. 포인트 상점에서 구매해 주세요!"); 
        return; 
    }
    
    // 🔥 하단 채팅창이 아닌, 팝업(prompt)을 띄워 확성기 전용 메시지를 입력받습니다.
    const text = prompt("📢 클럽 라운지에 띄울 확성기 메시지를 입력하세요:"); 
    if(!text || text.trim() === "") {
        return; // 입력을 취소하거나 비워두면 종료
    }
    
    showLoading();
    try { 
        const res = await fetch(`${BACKEND_URL}/api/room/chat`, { 
            method: 'POST', 
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` }, 
            body: JSON.stringify({ room_code: currentRoomCode, sender_email: myEmail, sender_name: myProfile.name, message: text.trim(), is_megaphone: true }) 
        }); 
        
        // 전송 성공 시 화면을 즉시 동기화하여 채팅 말풍선과 확성기 남은 개수를 갱신합니다.
        await forceSync(); 
    } catch(err) { 
        console.error(err); 
    } finally {
        hideLoading();
    }
}

// --- [신규 추가] 닉네임 컬러 변경권 사용 함수 ---
window.useColorTicket = async function() {
    if (!myProfile.nickname_color_tickets || myProfile.nickname_color_tickets <= 0) {
        alert("보유한 닉네임 컬러 변경권이 없습니다. 상점에서 구매해주세요!");
        return;
    }
    
    const newColor = document.getElementById('new-nickname-color').value;
    if (newColor === myProfile.nameColor) {
        alert("현재 색상과 동일합니다. 다른 색상을 선택해 주세요."); 
        return;
    }
    
    if (!confirm(`변경권 1개를 사용하여 닉네임 색상을 변경하시겠습니까?`)) return;

    showLoading();
    try {
        const res = await fetch(`${BACKEND_URL}/api/profile/change-color`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` },
            body: JSON.stringify({ email: myEmail, color: newColor })
        });
        
        const data = await res.json();
        if (data.status === 'success') {
            showToast("🎨 닉네임 색상이 성공적으로 변경되었습니다!");
            triggerConfetti();
            await forceSync(); // 변경된 프로필 색상을 로비 화면 전체에 즉시 동기화
            openProfileModal(); // 모달 창 내의 티켓 개수 새로고침
        } else {
            alert(data.message);
        }
    } catch (e) {
        alert("서버 통신 오류가 발생했습니다.");
    } finally {
        hideLoading();
    }
};

// ===================== 🎮 클럽 미니게임 (사다리타기 · 제비뽑기 · N빵 룰렛) =====================
// 결과(랜덤)는 서버가 정하고, 화면은 보여주기만 합니다.
const MG_INFO = {
    dice:   { icon: '🎲', name: '홀짝 도박', desc: '500p를 걸고 주사위 홀/짝을 맞혀요. 맞히면 +500p, 틀리면 -500p.' },
    ladder: { icon: '🪜', name: '사다리타기', desc: '참가자와 결과 칸을 적으면 사다리를 타고 결과가 나와요.' },
    draw:   { icon: '🎟️', name: '제비뽑기', desc: '당첨 제비를 섞어두면 각자 들어와서 한 장씩 뽑아요.' },
    split:  { icon: '🍽️', name: 'N빵 룰렛', desc: '총 금액을 넣으면 각자 낼 돈을 랜덤으로 정해줘요.' }
};
let mgView = null;   // 지금 열린 게임 창 { mode: 'menu' | 'form' | 'game', type, gameId }

function currentRoom() { return myRooms.find(r => r.room_code === currentRoomCode); }
function mgModal() {
    let el = document.getElementById('mg-modal');
    if (!el) {
        el = document.createElement('div'); el.id = 'mg-modal';
        el.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,0.5); z-index:9000; display:flex; align-items:center; justify-content:center; padding:16px;';
        el.addEventListener('click', (e) => { if (e.target === el) closeMinigame(); });
        document.body.appendChild(el);
    }
    return el;
}
function mgShell(inner) {
    return `<div style="background:white; border-radius:18px; width:100%; max-width:420px; max-height:88vh; overflow-y:auto; padding:20px; box-sizing:border-box;">${inner}</div>`;
}
window.closeMinigame = function() { mgView = null; const el = document.getElementById('mg-modal'); if (el) el.remove(); };

// 라운지 아래 '최근 미니게임' 목록
function renderMinigameList(room) {
    const games = room.minigames || [];
    const myTurn = (g) => g.type === 'draw' && g.status === 'open' && g.participants.includes(myEmail) && !(g.drawn || []).some(d => d.email === myEmail);
    const rows = games.slice(0, 5).map(g => {
        const info = MG_INFO[g.type] || { icon: '🎮', name: '게임' };
        const status = g.type === 'draw' ? (g.status === 'open' ? `<span style="color:#5e35b1;">진행 중 ${g.draw_count || 0}/${g.participants.length}</span>` : '<span style="color:#8b95a1;">마감</span>') : '';
        return `<div style="display:flex; justify-content:space-between; align-items:center; padding:10px 0; border-bottom:1px solid #f2f4f6; gap:8px;">
            <div style="font-size:13px; color:#333d4b; min-width:0;">
                <b>${info.icon} ${info.name}</b>${g.title ? ` · ${escapeHtml(g.title)}` : ''}${g.prize ? ` · '${escapeHtml(g.prize)}'` : ''}
                <div style="font-size:11px; color:#8b95a1;">${escapeHtml(g.creator_name || '')} · ${g.participants.length}명 ${status}</div>
            </div>
            ${myTurn(g) ? `<button onclick="drawLot('${g.id}')" style="flex-shrink:0; background:#5e35b1; color:white; border:none; padding:8px 12px; border-radius:8px; font-weight:bold; font-size:12px; cursor:pointer;">🎟️ 뽑기</button>`
                        : `<button onclick="openMinigame('${g.id}')" style="flex-shrink:0; background:#f2f4f6; color:#4e5968; border:none; padding:8px 12px; border-radius:8px; font-weight:bold; font-size:12px; cursor:pointer;">결과 보기</button>`}
        </div>`;
    }).join('');
    return `<div style="background:white; border-radius:16px; padding:15px; margin-bottom:20px; border:1px solid #eee;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
            <div style="font-size:14px; font-weight:bold; color:#333d4b;">🎮 클럽 미니게임</div>
            <button onclick="openMinigameMenu()" style="background:#ede7f6; color:#5e35b1; border:none; padding:6px 10px; border-radius:8px; font-weight:bold; font-size:12px; cursor:pointer;">🎮 게임하기</button>
        </div>
        ${rows || '<div style="font-size:12px; color:#8b95a1; padding:10px 0;">홀짝 도박부터 밥값 내기·벌칙 정하기까지! 🎮 게임하기를 눌러보세요.</div>'}
    </div>`;
}

window.openMinigameMenu = function() {
    mgView = { mode: 'menu' };
    const cards = Object.entries(MG_INFO).map(([type, i]) => `
        <button onclick="openMinigameForm('${type}')" style="width:100%; text-align:left; background:#f9fafb; border:1px solid #eee; border-radius:14px; padding:14px; margin-bottom:10px; cursor:pointer;">
            <div style="font-size:16px; font-weight:bold; color:#333d4b;">${i.icon} ${i.name}</div>
            <div style="font-size:12px; color:#8b95a1; margin-top:4px;">${i.desc}</div>
        </button>`).join('');
    mgModal().innerHTML = mgShell(`<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;"><h3 style="margin:0; color:#333d4b;">🎮 어떤 게임을 할까요?</h3><button onclick="closeMinigame()" style="background:none; border:none; font-size:20px; cursor:pointer;">✕</button></div>${cards}`);
};

window.openMinigameForm = function(type) {
    if (type === 'dice') { showDiceGame(null); return; }
    const room = currentRoom(); if (!room) return;
    mgView = { mode: 'form', type };
    const info = MG_INFO[type];
    const people = room.members.map(m => `
        <label style="display:flex; align-items:center; gap:6px; background:#f2f4f6; padding:6px 10px; border-radius:10px; font-size:13px; cursor:pointer;">
            <input type="checkbox" class="mg-player" value="${escapeHtml(m.email)}" checked onchange="updateMinigameFields()"> ${escapeHtml(m.name)}
        </label>`).join('');
    const extra = type === 'split'
        ? `<div style="margin-top:14px; font-size:13px; font-weight:bold; color:#333d4b;">총 금액 (원)</div><input id="mg-total" type="text" inputmode="numeric" autocomplete="off" placeholder="예: 54,320" oninput="formatMoneyInput(this)" style="width:100%; box-sizing:border-box; padding:10px; border:1px solid #e5e8eb; border-radius:8px; margin-top:6px;">`
        : type === 'draw'
        ? `<div style="margin-top:14px; font-size:13px; font-weight:bold; color:#333d4b;">당첨 제비에 쓸 말</div><input id="mg-prize" maxlength="20" value="밥값" style="width:100%; box-sizing:border-box; padding:10px; border:1px solid #e5e8eb; border-radius:8px; margin-top:6px;">
           <div style="margin-top:10px; font-size:13px; font-weight:bold; color:#333d4b;">당첨 장수</div><select id="mg-count" style="width:100%; padding:10px; border:1px solid #e5e8eb; border-radius:8px; margin-top:6px;"></select>`
        : `<div style="margin-top:14px; font-size:13px; font-weight:bold; color:#333d4b;">결과 칸 <span style="font-weight:normal; color:#8b95a1; font-size:12px;">(참가자 수만큼 · 비운 칸은 '통과' · 모두 비우면 무작위 1칸 '당첨')</span></div><div id="mg-results"></div>`;
    mgModal().innerHTML = mgShell(`
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;"><h3 style="margin:0; color:#333d4b;">${info.icon} ${info.name}</h3><button onclick="openMinigameMenu()" style="background:none; border:none; color:#3182f6; font-weight:bold; cursor:pointer;">← 게임 선택</button></div>
        <div style="font-size:12px; color:#8b95a1; margin-bottom:14px;">${info.desc}</div>
        ${type !== 'draw' ? `<input id="mg-title" maxlength="20" placeholder="제목 (선택) 예: 오늘 저녁" style="width:100%; box-sizing:border-box; padding:10px; border:1px solid #e5e8eb; border-radius:8px; margin-bottom:14px;">` : ''}
        <div style="font-size:13px; font-weight:bold; color:#333d4b; margin-bottom:8px;">참가자 (2~10명)</div>
        <div style="display:flex; flex-wrap:wrap; gap:6px;">${people}</div>
        ${extra}
        <button onclick="createMinigame()" style="width:100%; margin-top:18px; background:#5e35b1; color:white; border:none; padding:14px; border-radius:12px; font-weight:bold; font-size:15px; cursor:pointer;">${type === 'draw' ? '🎟️ 제비 섞고 시작하기' : '🎲 결과 정하기'}</button>`);
    updateMinigameFields();
};

// 🎲 홀짝 도박 창: 홀/짝을 누르면 바로 배팅, 결과를 보여주고 한 판 더 할 수 있어요
function showDiceGame(last) {
    mgView = { mode: 'dice' };
    const btn = (g, bg) => `<button onclick="rollDice('${g}')" style="flex:1; background:${bg}; color:white; border:none; padding:18px 0; border-radius:14px; font-weight:bold; font-size:20px; cursor:pointer;">${g}</button>`;
    const result = last ? `<div style="background:${last.win ? '#e8f5e9' : '#ffebee'}; color:${last.win ? '#2e7d32' : '#c62828'}; border-radius:12px; padding:12px; font-size:14px; font-weight:bold; text-align:center; margin-bottom:14px;">${escapeHtml(last.message)}</div>` : '';
    mgModal().innerHTML = mgShell(`
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;"><h3 style="margin:0; color:#333d4b;">🎲 홀짝 도박</h3><button onclick="openMinigameMenu()" style="background:none; border:none; color:#3182f6; font-weight:bold; cursor:pointer;">← 게임 선택</button></div>
        <div style="font-size:12px; color:#8b95a1; margin-bottom:14px;">${MG_INFO.dice.desc}<br>결과는 라운지에 공개돼요.</div>
        ${result}
        <div style="font-size:13px; color:#4e5968; text-align:center; margin-bottom:12px;">내 포인트 <b>${Math.floor(myProfile.price || 0).toLocaleString()}p</b> · ${last ? '한 판 더?' : '어디에 걸까요?'}</div>
        <div style="display:flex; gap:10px;">${btn('홀', '#ff6b6b')}${btn('짝', '#3182f6')}</div>`);
}

window.updateMinigameFields = function() {
    const n = document.querySelectorAll('.mg-player:checked').length;
    const box = document.getElementById('mg-results');
    if (box) {
        const old = [...box.querySelectorAll('input')].map(i => i.value);
        box.innerHTML = Array.from({ length: n }, (_, i) =>
            `<input class="mg-result" maxlength="20" value="${escapeHtml(old[i] ?? '')}" placeholder="${i + 1}번 칸 (비우면 통과)" style="width:100%; box-sizing:border-box; padding:9px; border:1px solid #e5e8eb; border-radius:8px; margin-top:6px;">`).join('');
    }
    const sel = document.getElementById('mg-count');
    if (sel) {
        const cur = parseInt(sel.value || '1', 10);
        sel.innerHTML = Array.from({ length: Math.max(1, n - 1) }, (_, i) => `<option value="${i + 1}" ${i + 1 === cur ? 'selected' : ''}>${i + 1}장</option>`).join('');
    }
};

async function mgPost(path, body) {
    const res = await fetch(`${BACKEND_URL}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${localStorage.getItem('fc_id_token')}` },
        body: JSON.stringify(body)
    });
    return res.json();
}

window.createMinigame = async function() {
    const type = mgView && mgView.type; if (!type) return;
    const participants = [...document.querySelectorAll('.mg-player:checked')].map(i => i.value);
    if (participants.length < 2) { alert("참가자를 2명 이상 골라주세요."); return; }
    const body = { room_code: currentRoomCode, type, participants, title: (document.getElementById('mg-title') || {}).value || '' };
    if (type === 'ladder') body.results = [...document.querySelectorAll('.mg-result')].map(i => i.value);
    if (type === 'draw') { body.prize = document.getElementById('mg-prize').value; body.prize_count = parseInt(document.getElementById('mg-count').value, 10); }
    if (type === 'split') {
        body.total = parseInt((document.getElementById('mg-total').value || '').replace(/[^0-9]/g, ''), 10) || 0;
        if (body.total < 1 || body.total > 10000000) { alert("총 금액은 1원 ~ 1,000만 원까지 넣을 수 있어요."); return; }
    }
    showLoading();
    try {
        const data = await mgPost('/api/room/minigame/create', body);
        if (data.status !== 'success') { alert(data.message); return; }
        const room = currentRoom();
        if (room) room.minigames = [data.game, ...(room.minigames || [])];
        showMinigame(data.game, true);
        forceSync();
    } catch (e) { alert("통신 오류"); } finally { hideLoading(); }
};

window.drawLot = async function(gameId) {
    showLoading();
    try {
        const data = await mgPost('/api/room/minigame/draw', { room_code: currentRoomCode, game_id: gameId });
        if (data.status !== 'success') { alert(data.message); return; }
        if (data.win) triggerShake(); else triggerConfetti();
        showToast(data.message);
        await forceSync();
        openMinigame(gameId);
    } catch (e) { alert("통신 오류"); } finally { hideLoading(); }
};

window.openMinigame = function(gameId) {
    const room = currentRoom(); const g = room && (room.minigames || []).find(x => x.id === gameId);
    if (g) showMinigame(g, false);
};

// 동기화(몇 초마다) 후 열려 있는 제비뽑기 창은 새 결과로 다시 그립니다. (사다리 애니메이션은 다시 그리지 않음)
function refreshMinigameModal() {
    if (!mgView || mgView.mode !== 'game' || mgView.type !== 'draw') return;
    const room = currentRoom(); const g = room && (room.minigames || []).find(x => x.id === mgView.gameId);
    if (g) showMinigame(g, false);
}

function showMinigame(g, fresh) {
    mgView = { mode: 'game', type: g.type, gameId: g.id };
    const info = MG_INFO[g.type];
    const names = g.participants.map(e => (g.names || {})[e] || '?');
    let body = '';
    if (g.type === 'ladder') body = ladderSvg(g, names) + `<div id="mg-ladder-result" style="margin-top:12px;"></div>
        <button onclick="playLadder()" style="width:100%; margin-top:12px; background:#5e35b1; color:white; border:none; padding:12px; border-radius:12px; font-weight:bold; cursor:pointer;">▶️ 사다리 타기</button>`;
    if (g.type === 'split') {
        const max = Math.max(...g.shares, 1);
        body = `<div style="font-size:13px; color:#4e5968; margin-bottom:10px;">총 <b>${g.total.toLocaleString()}원</b></div>` + names.map((nm, i) => `
            <div style="margin-bottom:10px;">
                <div style="display:flex; justify-content:space-between; font-size:13px; font-weight:bold; color:#333d4b;"><span>${escapeHtml(nm)}</span><span>${g.shares[i].toLocaleString()}원</span></div>
                <div style="background:#f2f4f6; height:10px; border-radius:5px; overflow:hidden; margin-top:4px;"><div class="mg-bar" data-w="${Math.round(g.shares[i] / max * 100)}" style="background:${g.shares[i] === max ? '#ff3b30' : '#5e35b1'}; height:100%; width:${fresh ? 0 : Math.round(g.shares[i] / max * 100)}%; transition:width 1.2s ease-out;"></div></div>
            </div>`).join('');
    }
    if (g.type === 'draw') {
        const drawn = Object.fromEntries((g.drawn || []).map(d => [d.email, d]));
        const mineLeft = g.status === 'open' && g.participants.includes(myEmail) && !drawn[myEmail];
        body = `<div style="font-size:13px; color:#4e5968; margin-bottom:12px;">'${escapeHtml(g.prize)}' 제비 <b>${g.prize_count}장</b> / 전체 ${g.participants.length}장 · ${g.status === 'open' ? `남은 제비 ${g.participants.length - (g.draw_count || 0)}장` : '마감'}</div>` +
            g.participants.map((e, i) => {
                const d = drawn[e];
                const tag = !d ? '<span style="color:#8b95a1;">아직 안 뽑음</span>' : d.win ? `<span style="color:#ff3b30; font-weight:bold;">🎉 ${escapeHtml(g.prize)}${d.auto ? ' (자동)' : ''}</span>` : `<span style="color:#2e7d32;">😮‍💨 통과${d.auto ? ' (자동)' : ''}</span>`;
                return `<div style="display:flex; justify-content:space-between; padding:10px 12px; background:#f9fafb; border-radius:10px; margin-bottom:6px; font-size:13px;"><b>${escapeHtml(names[i])}</b>${tag}</div>`;
            }).join('') +
            (mineLeft ? `<button onclick="drawLot('${g.id}')" style="width:100%; margin-top:10px; background:#5e35b1; color:white; border:none; padding:14px; border-radius:12px; font-weight:bold; font-size:15px; cursor:pointer;">🎟️ 제비 뽑기</button>` : '') +
            (g.status === 'open' ? `<div style="font-size:11px; color:#8b95a1; margin-top:10px; text-align:center;">24시간 안에 안 뽑으면 남은 제비가 자동으로 정해져요.</div>` : '');
    }
    mgModal().innerHTML = mgShell(`
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;"><h3 style="margin:0; color:#333d4b;">${info.icon} ${info.name}${g.title ? ` · ${escapeHtml(g.title)}` : ''}</h3><button onclick="closeMinigame()" style="background:none; border:none; font-size:20px; cursor:pointer;">✕</button></div>
        ${body}`);
    if (g.type === 'split' && fresh) setTimeout(() => document.querySelectorAll('.mg-bar').forEach(b => b.style.width = b.dataset.w + '%'), 50);
    if (g.type === 'ladder' && fresh) setTimeout(playLadder, 300);
}

// 사다리 그리기: 세로줄 + 서버가 정한 가로줄, 참가자별 경로는 애니메이션으로
const LADDER_COLORS = ['#ff3b30', '#3182f6', '#2e7d32', '#f39c12', '#8e24aa', '#00acc1', '#e91e63', '#6d4c41', '#546e7a', '#c0ca33'];
function ladderGeometry(g) {
    const n = g.participants.length, W = 340, colGap = W / n, rowH = 22, top = 34;
    const x = (c) => colGap * (c + 0.5);
    const y = (r) => top + 10 + r * rowH;
    const bottom = y(g.ladder.rows - 1) + 20;
    return { n, W, x, y, top, bottom, H: bottom + 34 };
}
function ladderSvg(g, names) {
    const G = ladderGeometry(g);
    const cut = (s) => s.length > 5 ? s.slice(0, 5) + '…' : s;
    let svg = `<svg id="mg-ladder" viewBox="0 0 ${G.W} ${G.H}" style="width:100%; background:#fafafa; border-radius:12px;">`;
    for (let c = 0; c < G.n; c++) {
        svg += `<line x1="${G.x(c)}" y1="${G.top}" x2="${G.x(c)}" y2="${G.bottom}" stroke="#c7ccd1" stroke-width="3"/>`;
        svg += `<text x="${G.x(c)}" y="22" text-anchor="middle" font-size="12" font-weight="bold" fill="${LADDER_COLORS[c % 10]}">${escapeHtml(cut(names[c]))}</text>`;
        svg += `<text x="${G.x(c)}" y="${G.bottom + 22}" text-anchor="middle" font-size="12" font-weight="bold" fill="#333d4b">${escapeHtml(cut(g.results[c]))}</text>`;
    }
    g.ladder.rungs.forEach(([r, c]) => { svg += `<line x1="${G.x(c)}" y1="${G.y(r)}" x2="${G.x(c + 1)}" y2="${G.y(r)}" stroke="#c7ccd1" stroke-width="3"/>`; });
    g.participants.forEach((_, i) => { svg += `<polyline class="mg-path" data-i="${i}" points="${ladderPath(g, i, G)}" fill="none" stroke="${LADDER_COLORS[i % 10]}" stroke-width="4" stroke-linejoin="round" opacity="0"/>`; });
    return svg + '</svg>';
}
function ladderPath(g, start, G) {
    const rungs = new Set(g.ladder.rungs.map(([r, c]) => `${r},${c}`));
    let col = start; const pts = [[G.x(col), G.top]];
    for (let r = 0; r < g.ladder.rows; r++) {
        if (rungs.has(`${r},${col}`)) { pts.push([G.x(col), G.y(r)]); col += 1; pts.push([G.x(col), G.y(r)]); }
        else if (rungs.has(`${r},${col - 1}`)) { pts.push([G.x(col), G.y(r)]); col -= 1; pts.push([G.x(col), G.y(r)]); }
    }
    pts.push([G.x(col), G.bottom]);
    return pts.map(p => p.join(',')).join(' ');
}
window.playLadder = function() {
    const room = currentRoom(); const g = room && mgView && (room.minigames || []).find(x => x.id === mgView.gameId);
    const paths = [...document.querySelectorAll('#mg-ladder .mg-path')];
    const out = document.getElementById('mg-ladder-result');
    if (!g || !out) return;
    out.innerHTML = '';
    paths.forEach(p => { const len = p.getTotalLength(); p.style.transition = 'none'; p.style.strokeDasharray = len; p.style.strokeDashoffset = len; p.style.opacity = 1; });
    paths.forEach((p, i) => setTimeout(() => {
        p.style.transition = 'stroke-dashoffset 1.1s ease-in-out'; p.style.strokeDashoffset = 0;
        setTimeout(() => {
            const nm = (g.names || {})[g.participants[i]] || '?';
            out.insertAdjacentHTML('beforeend', `<div style="display:flex; justify-content:space-between; padding:8px 12px; background:#f9fafb; border-radius:10px; margin-bottom:6px; font-size:13px;"><b style="color:${LADDER_COLORS[i % 10]};">${escapeHtml(nm)}</b><b>${escapeHtml(g.outcome[i])}</b></div>`);
        }, 1100);
    }, i * 900));
};
