<script setup>
import { ref, reactive, computed, onMounted, onBeforeUnmount } from 'vue';
import { createSipPhone } from './lib/sipPhone';
import UpdateNotice from './components/UpdateNotice.vue';
import { createTones } from './lib/tones';
import {
  Phone,
  PhoneCall,
  PhoneForwarded,
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
  PhoneOff,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Pause,
  Play,
  Delete,
  Grid,
  Settings,
  Clock,
  Disc,
  Users,
  X,
  Check,
  ArrowRightLeft,
  RefreshCw
} from 'lucide-vue-next';

const tones = createTones();
const STORAGE_KEY = 'pingoline_credentials';

// Auth State
const serverUrl = ref('https://pingoline.com');
const username = ref('');
const password = ref('');
const rememberMe = ref(true);
const isLoggingIn = ref(false);
const loginError = ref('');
const isLoggedIn = ref(false);

// Dialer State
const activeTab = ref('dialer'); // 'dialer' | 'history' | 'settings'
const dialTarget = ref('');
const audioElement = ref(null);
const showDtmfPad = ref(false);
const showTransferModal = ref(false);
const transferTarget = ref('');
const isRecording = ref(false);
const callDuration = ref('00:00');
let timerInterval = null;

// SIP Phone instance
let phone = null;
const phoneState = reactive({
  status: 'idle',
  error: null,
  extension: null,
  call: null,
  history: []
});

function handleGlobalKeydown(e) {
  if (!isLoggedIn.value || showTransferModal.value) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  const tag = document.activeElement?.tagName?.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    return;
  }

  // Only capture keypad typing when on Dialer tab or in an active call (DTMF)
  if (activeTab.value !== 'dialer' && phoneState.call?.state !== 'active') {
    return;
  }

  const validKeys = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '#', '+'];
  if (validKeys.includes(e.key)) {
    e.preventDefault();
    handleKeyPress(e.key);
  } else if (e.key === 'Backspace' && !phoneState.call) {
    e.preventDefault();
    handleBackspace();
  } else if ((e.key === 'Escape' || e.key === 'Delete') && !phoneState.call) {
    e.preventDefault();
    dialTarget.value = '';
  } else if (e.key === 'Enter' && !phoneState.call) {
    e.preventDefault();
    startCall();
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleGlobalKeydown);
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const data = JSON.parse(saved);
      serverUrl.value = data.serverUrl || 'https://pingoline.com';
      username.value = data.username || '';
      password.value = data.password || '';
      if (username.value && password.value) {
        handleLogin();
      }
    }
  } catch (e) {
    console.error('Failed to parse saved credentials', e);
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGlobalKeydown);
  if (timerInterval) clearInterval(timerInterval);
  if (phone) phone.disconnect();
});

// "+880 1711-000000" copied from anywhere becomes a number we can dial.
function pasteNumber(e) {
  const text = (e.clipboardData?.getData('text') || '').trim();
  const clean = (text.startsWith('+') ? '+' : '') + text.replace(/[^0-9*#]/g, '');
  if (!clean || clean === '+') return;
  const el = e.target;
  const from = el.selectionStart ?? dialTarget.value.length;
  const to = el.selectionEnd ?? from;
  dialTarget.value = dialTarget.value.slice(0, from) + clean + dialTarget.value.slice(to);
}

function updateCallTimer() {
  if (phoneState.call?.state === 'active' && phoneState.call?.startedAt) {
    const diff = Math.floor((Date.now() - phoneState.call.startedAt) / 1000);
    const m = Math.floor(diff / 60).toString().padStart(2, '0');
    const s = (diff % 60).toString().padStart(2, '0');
    callDuration.value = `${m}:${s}`;
  } else {
    callDuration.value = '00:00';
  }
}

function normalizeServer(input) {
  let url = (input || '').trim().replace(/\/+$/, '');
  if (!url) return 'https://pingoline.com';
  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    url = url.includes('.') ? `https://${url}` : `https://${url}.pingoline.com`;
  }
  return url;
}

async function handleLogin() {
  loginError.value = '';
  if (!username.value || !password.value) {
    loginError.value = 'Extension and password required';
    return;
  }

  isLoggingIn.value = true;
  try {
    const cleanUrl = normalizeServer(serverUrl.value);
    const res = await fetch(`${cleanUrl}/api/mobile/v1/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify({
        username: username.value.trim(),
        password: password.value.trim()
      })
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || data.error?.message || 'Login failed');
    }

    if (rememberMe.value) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        serverUrl: cleanUrl,
        username: username.value,
        password: password.value
      }));
    }

    phone = createSipPhone({
      wsUrl: data.sip.ws_url,
      domain: data.sip.domain,
      iceServers: data.sip.ice_servers,
      audioElement: () => audioElement.value
    });

    Object.assign(phoneState, phone.state);

    if (timerInterval) clearInterval(timerInterval);
    timerInterval = setInterval(() => {
      Object.assign(phoneState, phone.state);
      updateCallTimer();
    }, 500);

    phone.unlockAudio();
    phone.connect({
      username: data.username,
      password: password.value,
      displayName: data.display_name || data.extension,
      extension: data.extension
    });

    isLoggedIn.value = true;
  } catch (err) {
    loginError.value = err.message || 'Could not connect to PBX server';
  } finally {
    isLoggingIn.value = false;
  }
}

function handleLogout() {
  if (phone) {
    phone.disconnect();
    phone = null;
  }
  if (timerInterval) clearInterval(timerInterval);
  localStorage.removeItem(STORAGE_KEY);
  isLoggedIn.value = false;
  phoneState.status = 'idle';
  phoneState.call = null;
}

const keyMap = [
  { key: '1', sub: '' },
  { key: '2', sub: 'ABC' },
  { key: '3', sub: 'DEF' },
  { key: '4', sub: 'GHI' },
  { key: '5', sub: 'JKL' },
  { key: '6', sub: 'MNO' },
  { key: '7', sub: 'PQRS' },
  { key: '8', sub: 'TUV' },
  { key: '9', sub: 'WXYZ' },
  { key: '*', sub: '' },
  { key: '0', sub: '+' },
  { key: '#', sub: '' },
];

function handleKeyPress(k) {
  tones.playDtmf(k);
  if (phone && phoneState.call?.state === 'active') {
    phone.dtmf(k);
  } else {
    dialTarget.value += k;
  }
}

function handleBackspace() {
  dialTarget.value = dialTarget.value.slice(0, -1);
}

function startCall(num = null) {
  const number = (num || dialTarget.value).replace(/[^0-9*#+]/g, '');
  if (!number) return;
  phone.unlockAudio();
  phone.call(number);
  Object.assign(phoneState, phone.state);
  dialTarget.value = number;
  showDtmfPad.value = false;
  showTransferModal.value = false;
}

function answerCall() {
  if (phoneState.call?.state === 'incoming') {
    phone.unlockAudio();
    phone.answer();
  }
}

function hangupCall() {
  if (phone) {
    phone.hangup();
  }
  showDtmfPad.value = false;
  showTransferModal.value = false;
}

function toggleMute() {
  if (phone) phone.toggleMute();
}

function toggleHold() {
  if (phone) phone.toggleHold();
}

function executeTransfer(ext) {
  const target = ext || transferTarget.value;
  if (!target || !phone) return;
  phone.transfer(target);
  showTransferModal.value = false;
  transferTarget.value = '';
}

function toggleRecord() {
  isRecording.value = !isRecording.value;
}

const statusText = computed(() => {
  switch (phoneState.status) {
    case 'registered': return 'Online';
    case 'connecting': return 'Connecting...';
    case 'failed': return 'Registration Failed';
    default: return 'Offline';
  }
});

function formatTime(isoStr) {
  if (!isoStr) return '';
  try {
    const d = new Date(isoStr);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function formatDuration(sec) {
  if (!sec || sec <= 0) return '0s';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}
</script>

<template>
  <div class="app-root">
    <UpdateNotice :in-call="!!phoneState.call" />
    <audio ref="audioElement" autoplay class="hidden-audio" />

    <!-- 1. LOGIN SCREEN -->
    <div v-if="!isLoggedIn" class="login-view">
      <div class="login-card">
        <div class="brand-badge-row">
          <img src="./assets/mark.png" alt="PingoLine" class="brand-logo-img" />
          <div>
            <h1 class="brand-name">PingoLine</h1>
            <p class="brand-tag">Cloud Business Softphone</p>
          </div>
        </div>

        <form @submit.prevent="handleLogin" class="login-form">
          <div v-if="loginError" class="alert-error">
            {{ loginError }}
          </div>

          <div class="form-group">
            <label class="form-label">PBX Domain / Server</label>
            <input v-model="serverUrl" type="text" placeholder="https://pingoline.com or company.pingoline.com" required class="form-input" />
          </div>

          <div class="form-group">
            <label class="form-label">Extension Username</label>
            <input v-model="username" type="text" placeholder="e.g. 1001" required class="form-input" />
          </div>

          <div class="form-group">
            <label class="form-label">SIP Password</label>
            <input v-model="password" type="password" placeholder="••••••••" required class="form-input" />
          </div>

          <div class="remember-box">
            <label class="remember-label">
              <input v-model="rememberMe" type="checkbox" class="accent-checkbox" />
              <span>Remember credentials</span>
            </label>
          </div>

          <button type="submit" :disabled="isLoggingIn" class="btn-primary w-full">
            <span v-if="isLoggingIn">Connecting to PBX...</span>
            <span v-else>Connect Extension</span>
          </button>
        </form>
      </div>
    </div>

    <!-- 2. MAIN DIALER INTERFACE -->
    <div v-else class="dialer-view">
      
      <!-- Top Brand & Extension Header -->
      <header class="app-header">
        <div class="header-left">
          <img src="./assets/mark.png" alt="PingoLine" class="header-logo-mark" />
          <span class="header-title">PingoLine</span>
        </div>

        <div class="status-pill" :class="phoneState.status">
          <span class="status-dot" :class="phoneState.status" />
          <span>Ext {{ phoneState.extension || username }} · {{ statusText }}</span>
        </div>
      </header>

      <!-- 3. IN-CALL SCREEN (Calling -> Ringing -> Connected with 6 Tiles & Transfer) -->
      <div v-if="phoneState.call" class="active-call-overlay">
        
        <!-- Call Status Pill -->
        <div class="call-top-status">
          <div v-if="phoneState.call.state === 'calling'" class="status-badge calling">
            <span class="dot-ping"></span>
            <span>Calling...</span>
          </div>
          <div v-else-if="phoneState.call.state === 'ringing'" class="status-badge ringing">
            <span class="dot-pulse"></span>
            <span>Ringing...</span>
          </div>
          <div v-else-if="phoneState.call.state === 'incoming'" class="status-badge incoming">
            <span class="dot-ping"></span>
            <span>Incoming Call...</span>
          </div>
          <div v-else class="status-badge connected">
            <span class="dot-online"></span>
            <span>Connected · HD Voice</span>
          </div>
        </div>

        <!-- Caller Avatar & Remote Number -->
        <div class="call-identity-box">
          <div class="caller-avatar">
            <Users v-if="phoneState.call.state === 'active'" :size="32" class="text-slate-300" />
            <PhoneCall v-else :size="32" class="text-slate-300" />
          </div>
          <div class="caller-number">{{ phoneState.call.remote || 'Unknown' }}</div>
          <div class="caller-timer">
            <span v-if="phoneState.call.state === 'calling'">Routing PBX call...</span>
            <span v-else-if="phoneState.call.state === 'ringing'">Ringing remote party...</span>
            <span v-else-if="phoneState.call.state === 'incoming'">Incoming call on Ext {{ phoneState.extension }}</span>
            <span v-else class="timer-active">{{ callDuration }}</span>
          </div>
        </div>

        <!-- POPUP: In-Call DTMF Pad -->
        <div v-if="showDtmfPad" class="dtmf-popup-overlay">
          <div class="dtmf-popup-header">
            <span>DTMF Keypad</span>
            <button @click="showDtmfPad = false" class="btn-close-dtmf"><X :size="16" /></button>
          </div>
          <div class="dtmf-grid-popup">
            <button v-for="k in keyMap" :key="k.key" @click="handleKeyPress(k.key)" class="dtmf-popup-btn">
              {{ k.key }}
            </button>
          </div>
        </div>

        <!-- POPUP: Transfer Call Modal -->
        <div v-if="showTransferModal" class="transfer-popup-overlay">
          <div class="transfer-popup-header">
            <span>Transfer Call</span>
            <button @click="showTransferModal = false" class="btn-close-dtmf"><X :size="16" /></button>
          </div>
          <p class="transfer-help">Select an extension or enter a number:</p>
          <div class="transfer-quick-grid">
            <button @click="executeTransfer('102')" class="btn-ext-quick">Ext 102</button>
            <button @click="executeTransfer('103')" class="btn-ext-quick">Ext 103</button>
            <button @click="executeTransfer('104')" class="btn-ext-quick">Ext 104</button>
          </div>
          <div class="transfer-input-row">
            <input v-model="transferTarget" type="text" placeholder="Or enter extension..." class="transfer-input" />
            <button @click="executeTransfer()" class="btn-transfer-action">Transfer</button>
          </div>
        </div>

        <!-- 6 IN-CALL ACTION TILES (2 Rows x 3 Cols: only active once call is answered/connected) -->
        <div v-if="phoneState.call.state === 'active'" class="incall-action-grid">
          
          <!-- 1. Mute -->
          <button @click="toggleMute" :class="{ 'tile-active': phoneState.call.muted }" class="action-tile">
            <MicOff v-if="phoneState.call.muted" :size="20" class="text-orange-400" />
            <Mic v-else :size="20" class="text-slate-200" />
            <span>{{ phoneState.call.muted ? 'Unmute' : 'Mute' }}</span>
          </button>

          <!-- 2. Keypad -->
          <button @click="showDtmfPad = !showDtmfPad" :class="{ 'tile-active': showDtmfPad }" class="action-tile">
            <Grid :size="20" class="text-slate-200" />
            <span>Keypad</span>
          </button>

          <!-- 3. Speaker -->
          <button class="action-tile">
            <Volume2 :size="20" class="text-slate-200" />
            <span>Speaker</span>
          </button>

          <!-- 4. Hold -->
          <button @click="toggleHold" :class="{ 'tile-active': phoneState.call.held }" class="action-tile">
            <Play v-if="phoneState.call.held" :size="20" class="text-orange-400" />
            <Pause v-else :size="20" class="text-slate-200" />
            <span>{{ phoneState.call.held ? 'Unhold' : 'Hold' }}</span>
          </button>

          <!-- 5. Transfer -->
          <button @click="showTransferModal = !showTransferModal" class="action-tile">
            <ArrowRightLeft :size="20" class="text-slate-200" />
            <span>Transfer</span>
          </button>

          <!-- 6. Record -->
          <button @click="toggleRecord" :class="{ 'tile-active': isRecording }" class="action-tile">
            <Disc :size="20" :class="isRecording ? 'text-red-500 animate-pulse' : 'text-slate-200'" />
            <span>{{ isRecording ? 'Recording' : 'Record' }}</span>
          </button>
        </div>

        <!-- Call Actions Bottom -->
        <div class="call-bottom-action">
          <template v-if="phoneState.call.state === 'incoming'">
            <button @click="answerCall" class="btn-answer-full">
              <Phone :size="20" />
              <span>Answer</span>
            </button>
            <button @click="hangupCall" class="btn-hangup-full">
              <PhoneOff :size="20" />
              <span>Decline</span>
            </button>
          </template>
          <template v-else>
            <button @click="hangupCall" class="btn-hangup-full">
              <PhoneOff :size="20" />
              <span>End Call</span>
            </button>
          </template>
        </div>

      </div>

      <!-- 4. NORMAL NAVIGATION VIEW (Dialer, History, Settings) -->
      <div v-else class="content-body">
        
        <!-- 1. KEYPAD VIEW -->
        <div v-if="activeTab === 'dialer'" class="keypad-panel">
          
          <!-- Call / Registration Error Banner -->
          <div v-if="phoneState.error" style="margin: 6px 16px 0; padding: 6px 10px; border-radius: 8px; background: #fdf2f0; border: 1px solid #f5c2b8; color: #c4452a; font-size: 11px; display: flex; align-items: center; justify-content: space-between; gap: 8px;">
            <span>{{ phoneState.error }}</span>
            <button type="button" @click="phoneState.error = null" style="background: none; border: none; color: #c4452a; cursor: pointer; font-weight: 700;">×</button>
          </div>

          <!-- Number Input Area -->
          <div class="display-container">
            <div class="display-row">
              <input
                v-model="dialTarget"
                type="text"
                placeholder="—"
                class="phone-input num-font"
                inputmode="tel"
                @keydown.enter.prevent="startCall()"
                @paste.prevent="pasteNumber"
              />
              <button
                v-if="dialTarget"
                @click="handleBackspace"
                class="btn-delete"
                title="Delete"
              >
                <Delete :size="20" />
              </button>
            </div>
          </div>

          <!-- 3x4 Keypad Grid (rounded-xl) -->
          <div class="keypad-grid">
            <button
              v-for="k in keyMap"
              :key="k.key"
              type="button"
              @click="handleKeyPress(k.key)"
              class="dial-key"
            >
              <span class="key-digit num-font">{{ k.key }}</span>
              <span class="key-letters" v-if="k.sub">{{ k.sub }}</span>
            </button>
          </div>

          <!-- Call Action Button -->
          <div class="call-action-box">
            <button
              type="button"
              @click="startCall()"
              :disabled="phoneState.status !== 'registered' || !dialTarget"
              class="btn-call-primary"
            >
              <Phone :size="18" />
              <span>Call</span>
            </button>
          </div>
        </div>

        <!-- 2. CALL HISTORY VIEW -->
        <div v-else-if="activeTab === 'history'" class="history-panel">
          <div class="panel-header">
            <span class="panel-title">Recent Calls</span>
          </div>

          <div v-if="!phoneState.history.length" class="empty-state">
            <Clock :size="32" class="text-slate-400 mb-2" />
            <p class="text-sm font-semibold text-slate-800">No recent calls</p>
            <p class="text-xs text-slate-500 mt-0.5">Calls made or received will appear here</p>
          </div>

          <div v-else class="history-list">
            <div
              v-for="(h, idx) in phoneState.history"
              :key="idx"
              class="history-card"
              @click="startCall(h.remote)"
            >
              <div class="history-icon" :class="h.direction">
                <PhoneOutgoing v-if="h.direction === 'outbound'" :size="16" class="text-[#EA580C]" />
                <PhoneIncoming v-else-if="h.outcome === 'answered'" :size="16" class="text-emerald-600" />
                <PhoneMissed v-else :size="16" class="text-rose-500" />
              </div>

              <div class="history-info">
                <div class="history-num num-font">{{ h.remote }}</div>
                <div class="history-meta">
                  <span class="capitalize">{{ h.outcome || 'Completed' }}</span>
                  <span>·</span>
                  <span>{{ formatDuration(h.seconds) }}</span>
                  <span>·</span>
                  <span>{{ formatTime(h.at) }}</span>
                </div>
              </div>

              <button class="btn-call-back" title="Call Back">
                <Phone :size="14" class="text-[#EA580C]" />
              </button>
            </div>
          </div>
        </div>

        <!-- 3. SETTINGS & ACCOUNT VIEW -->
        <div v-else-if="activeTab === 'settings'" class="settings-panel">
          <div class="panel-header">
            <span class="panel-title">Extension Settings</span>
          </div>

          <!-- Account Card -->
          <div class="settings-box">
            <div class="flex items-center gap-3">
              <div class="settings-avatar">
                <Users :size="20" class="text-[#EA580C]" />
              </div>
              <div class="flex-1 min-w-0">
                <div class="text-sm font-bold text-slate-900">Ext {{ phoneState.extension || username }}</div>
                <div class="text-xs text-slate-500 truncate">{{ username }}@pingoline.com</div>
              </div>
              <span class="status-chip">{{ statusText }}</span>
            </div>
          </div>

          <!-- PBX Connection Details -->
          <div class="settings-box space-y-2 text-xs">
            <div class="settings-section-title">PBX Network</div>
            <div class="settings-row">
              <span class="text-slate-500">PBX Server</span>
              <span class="font-semibold text-slate-900 font-mono">{{ serverUrl }}</span>
            </div>
            <div class="settings-row">
              <span class="text-slate-500">Signaling</span>
              <span class="font-semibold text-emerald-700">WSS (TLS Encrypted)</span>
            </div>
            <div class="settings-row">
              <span class="text-slate-500">Audio Codec</span>
              <span class="font-semibold text-slate-900">Opus HD / PCMU</span>
            </div>
            <div class="settings-row">
              <span class="text-slate-500">NAT Relay</span>
              <span class="font-semibold text-slate-900">STUN/TURN Active</span>
            </div>
          </div>

          <!-- Disconnect Button -->
          <div class="pt-2">
            <button @click="handleLogout" class="btn-disconnect">
              <PhoneOff :size="16" />
              <span>Disconnect Extension</span>
            </button>
          </div>
        </div>

        <!-- Minimal Bottom Navigation Bar -->
        <nav class="bottom-nav">
          <button @click="activeTab = 'dialer'" :class="{ active: activeTab === 'dialer' }" class="nav-item">
            <Grid :size="18" />
            <span>Keypad</span>
          </button>
          <button @click="activeTab = 'history'" :class="{ active: activeTab === 'history' }" class="nav-item">
            <Clock :size="18" />
            <span>Recents</span>
          </button>
          <button @click="activeTab = 'settings'" :class="{ active: activeTab === 'settings' }" class="nav-item">
            <Settings :size="18" />
            <span>Settings</span>
          </button>
        </nav>

      </div>
    </div>
  </div>
</template>

<style>
/* PingoLine "Signal" Theme Tokens */
:root {
  --color-canvas: #f4f6f7;
  --color-card: #ffffff;
  --color-subtle: #f8fafb;
  --color-line: #e3e8ec;
  --color-field: #d5dde3;
  --color-ink: #0b1a2b;
  --color-accent: #ea580c;
  --color-accent-strong: #c2410c;
  --color-ok: #0f8a5f;
  --color-bad: #ef4444;
}

* {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
  user-select: none;
}

body {
  font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
  background-color: var(--color-canvas);
  color: var(--color-ink);
  height: 100vh;
  overflow: hidden;
  font-size: 14px;
}

.num-font {
  font-family: 'IBM Plex Mono', monospace;
}

.app-root {
  display: flex;
  flex-direction: column;
  height: 100vh;
  background: var(--color-canvas);
}

.hidden-audio {
  display: none;
}

/* Login View */
.login-view {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  padding: 20px;
}

.login-card {
  width: 100%;
  max-width: 330px;
  background: var(--color-card);
  border: 1px solid var(--color-line);
  border-radius: 14px;
  padding: 24px;
  box-shadow: 0 4px 16px rgba(11, 26, 43, 0.05);
}

.brand-badge-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 20px;
}

.brand-logo-img {
  width: 44px;
  height: 44px;
  border-radius: 10px;
  object-fit: contain;
  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.08);
}

.header-logo-mark {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  object-fit: contain;
}

.logo-box {
  width: 44px;
  height: 44px;
  background: var(--color-accent);
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 3px 10px rgba(234, 88, 12, 0.35);
}

.brand-name {
  font-size: 18px;
  font-weight: 700;
  color: var(--color-ink);
}

.brand-tag {
  font-size: 11px;
  color: #5b6b78;
}

.login-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.form-label {
  font-size: 11px;
  font-weight: 600;
  color: #3b4c59;
}

.form-input {
  height: 38px;
  background: var(--color-subtle);
  border: 1px solid var(--color-field);
  border-radius: 8px;
  padding: 0 12px;
  font-size: 13px;
  color: var(--color-ink);
  outline: none;
  transition: border-color 0.15s;
}

.form-input:focus {
  background: #ffffff;
  border-color: var(--color-accent);
}

.remember-box {
  margin-top: 2px;
}

.remember-label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: #5b6b78;
  cursor: pointer;
}

.accent-checkbox {
  accent-color: var(--color-accent);
}

.alert-error {
  background: #fdf2f0;
  border: 1px solid #c4452a;
  color: #c4452a;
  padding: 8px 12px;
  border-radius: 8px;
  font-size: 12px;
  text-align: center;
}

.btn-primary {
  height: 42px;
  background: var(--color-accent);
  color: #ffffff;
  border: none;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.15s;
}

.btn-primary:hover:not(:disabled) {
  background: var(--color-accent-strong);
}

.btn-primary:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

/* Dialer Layout */
.dialer-view {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.app-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  background: var(--color-card);
  border-bottom: 1px solid var(--color-line);
}

.header-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.header-logo-icon {
  width: 24px;
  height: 24px;
  background: var(--color-accent);
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.header-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--color-ink);
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0;
  border-radius: 0;
  background: transparent;
  font-size: 12px;
  font-weight: 500;
  color: #5B6B78;
}

.status-pill.connecting {
  background: transparent;
  color: #c27803;
}

.status-pill.failed {
  background: transparent;
  color: #c4452a;
}

.status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-ok);
}

.status-dot.connecting {
  background: #c27803;
}

.status-dot.failed {
  background: #c4452a;
}

.content-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* Keypad Panel */
.keypad-panel {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 12px 16px 14px;
}

.display-container {
  padding: 4px 8px;
}

.display-row {
  display: flex;
  align-items: center;
  position: relative;
}

.phone-input {
  width: 100%;
  user-select: text;
  -webkit-user-select: text;
  border: none;
  background: transparent;
  outline: none;
  font-size: 26px;
  font-weight: 700;
  text-align: center;
  color: var(--color-ink);
  letter-spacing: 1.5px;
}

.phone-input::placeholder {
  color: #8a98a3;
  font-weight: 400;
}

.btn-delete {
  position: absolute;
  right: 0;
  background: none;
  border: none;
  color: #8a98a3;
  cursor: pointer;
  padding: 6px;
  display: flex;
  align-items: center;
  border-radius: 6px;
  transition: color 0.15s;
}

.btn-delete:hover {
  color: var(--color-bad);
}

.keypad-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 9px;
  margin-bottom: 12px;
}

.dial-key {
  height: 48px;
  background: var(--color-card);
  border: 1px solid var(--color-line);
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: all 0.1s;
}

.dial-key:hover {
  border-color: rgba(234, 88, 12, 0.4);
  background: #fff8f5;
}

.dial-key:active {
  transform: scale(0.96);
  background: #ffede6;
}

.key-digit {
  font-size: 19px;
  font-weight: 700;
  color: var(--color-ink);
  line-height: 1.1;
}

.key-letters {
  font-size: 9px;
  font-weight: 600;
  color: #8a98a3;
  letter-spacing: 1.1px;
}

.call-action-box {
  display: flex;
}

.btn-call-primary {
  width: 100%;
  height: 44px;
  background: var(--color-accent);
  color: #ffffff;
  border: none;
  border-radius: 10px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  box-shadow: 0 2px 6px rgba(234, 88, 12, 0.25);
  transition: background-color 0.15s, transform 0.1s;
}

.btn-call-primary:hover:not(:disabled) {
  background: var(--color-accent-strong);
}

.btn-call-primary:active:not(:disabled) {
  transform: scale(0.99);
}

.btn-call-primary:disabled {
  background: var(--color-field);
  color: #8a98a3;
  box-shadow: none;
  cursor: not-allowed;
}

/* Bottom Nav */
.bottom-nav {
  display: flex;
  align-items: center;
  justify-content: space-around;
  padding: 8px 16px;
  background: var(--color-card);
  border-top: 1px solid var(--color-line);
}

.nav-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  background: none;
  border: none;
  color: #5b6b78;
  font-size: 10px;
  font-weight: 600;
  cursor: pointer;
  transition: color 0.15s;
}

.nav-item:hover {
  color: var(--color-ink);
}

.nav-item.active {
  color: var(--color-accent);
}

/* History Panel */
.history-panel {
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: 12px 14px;
  overflow-y: auto;
}

.panel-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 10px;
  padding: 0 2px;
}

.panel-title {
  font-size: 12px;
  font-weight: 700;
  text-transform: uppercase;
  color: #5b6b78;
  letter-spacing: 0.5px;
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1;
  padding: 32px 16px;
  text-align: center;
}

.history-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.history-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  background: var(--color-card);
  border: 1px solid var(--color-line);
  border-radius: 10px;
  cursor: pointer;
  transition: all 0.12s;
}

.history-card:hover {
  border-color: var(--color-accent);
}

.history-icon {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #f8fafb;
}

.history-info {
  flex: 1;
  min-width: 0;
}

.history-num {
  font-size: 13px;
  font-weight: 700;
  color: var(--color-ink);
}

.history-meta {
  display: flex;
  gap: 4px;
  font-size: 11px;
  color: #8a98a3;
  margin-top: 1px;
}

.btn-call-back {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  background: #fff3ec;
  border: 1px solid #ffd4bd;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

/* Settings Panel */
.settings-panel {
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: 12px 14px;
  overflow-y: auto;
  gap: 12px;
}

.settings-box {
  background: var(--color-card);
  border: 1px solid var(--color-line);
  border-radius: 12px;
  padding: 12px;
}

.settings-avatar {
  width: 38px;
  height: 38px;
  border-radius: 10px;
  background: #fff3ec;
  display: flex;
  align-items: center;
  justify-content: center;
}

.status-chip {
  padding: 2px 8px;
  border-radius: 6px;
  background: #e6f7ef;
  color: #067647;
  font-size: 10px;
  font-weight: 700;
}

.settings-section-title {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  color: #5b6b78;
  letter-spacing: 0.5px;
  margin-bottom: 4px;
}

.settings-row {
  display: flex;
  justify-content: space-between;
  padding: 4px 0;
  border-bottom: 1px solid #f1f5f9;
}

.settings-row:last-child {
  border-bottom: none;
}

.btn-disconnect {
  width: 100%;
  height: 40px;
  background: #fdf2f0;
  color: #c4452a;
  border: 1px solid #fca5a5;
  border-radius: 10px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  transition: background-color 0.15s;
}

.btn-disconnect:hover {
  background: #fee2e2;
}

/* IN-CALL OVERLAY (Full dark screen with 6 tiles) */
.active-call-overlay {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 18px 16px;
  background: #0b1a2b;
  color: #ffffff;
}

.call-top-status {
  display: flex;
  justify-content: center;
}

.status-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 12px;
  border-radius: 14px;
  font-size: 12px;
  font-weight: 600;
}

.status-badge.calling {
  background: rgba(245, 158, 11, 0.2);
  color: #fbbf24;
}

.status-badge.ringing {
  background: rgba(99, 102, 241, 0.2);
  color: #a5b4fc;
}

.status-badge.incoming {
  background: rgba(16, 185, 129, 0.2);
  color: #6ee7b7;
}

.status-badge.connected {
  background: rgba(16, 185, 129, 0.2);
  color: #34d399;
}

.dot-ping {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  animation: ping 1.5s cubic-bezier(0, 0, 0.2, 1) infinite;
}

.dot-pulse {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  animation: pulse 1.5s cubic-bezier(0.4, 0, 0.6, 1) infinite;
}

.dot-online {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #10b981;
}

.call-identity-box {
  text-align: center;
  margin: auto 0;
}

.caller-avatar {
  width: 68px;
  height: 68px;
  border-radius: 50%;
  background: #15273d;
  border: 2px solid #203a5a;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0 auto 12px;
}

.caller-number {
  font-family: 'IBM Plex Mono', monospace;
  font-size: 24px;
  font-weight: 700;
  letter-spacing: 0.5px;
}

.caller-timer {
  font-size: 13px;
  color: #94a3b8;
  margin-top: 4px;
}

.timer-active {
  color: #34d399;
  font-family: 'IBM Plex Mono', monospace;
  font-weight: 600;
}

/* 6 In-Call Tiles Grid */
.incall-action-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
  margin-bottom: 16px;
}

.action-tile {
  height: 58px;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.06);
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  color: #cbd5e1;
  font-size: 10px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.1s;
}

.action-tile:hover {
  background: rgba(255, 255, 255, 0.14);
}

.action-tile.tile-active {
  background: var(--color-accent);
  border-color: var(--color-accent);
  color: #ffffff;
}

/* In-Call DTMF Popup */
.dtmf-popup-overlay {
  background: #112338;
  border: 1px solid #1e3a5f;
  border-radius: 14px;
  padding: 10px;
  margin-bottom: 12px;
}

.dtmf-popup-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 11px;
  font-weight: 700;
  color: #94a3b8;
  margin-bottom: 8px;
}

.btn-close-dtmf {
  background: none;
  border: none;
  color: #fca5a5;
  cursor: pointer;
}

.dtmf-grid-popup {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
}

.dtmf-popup-btn {
  height: 34px;
  background: #172c45;
  border: 1px solid #234268;
  border-radius: 8px;
  color: #fff;
  font-weight: 700;
  font-size: 13px;
  cursor: pointer;
}

/* In-Call Transfer Popup */
.transfer-popup-overlay {
  background: #112338;
  border: 1px solid #1e3a5f;
  border-radius: 14px;
  padding: 12px;
  margin-bottom: 12px;
}

.transfer-popup-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 11px;
  font-weight: 700;
  color: #94a3b8;
  margin-bottom: 6px;
}

.transfer-help {
  font-size: 10px;
  color: #94a3b8;
  margin-bottom: 8px;
}

.transfer-quick-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
  margin-bottom: 8px;
}

.btn-ext-quick {
  height: 32px;
  background: #172c45;
  border: 1px solid #234268;
  border-radius: 8px;
  color: #fff;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.transfer-input-row {
  display: flex;
  gap: 6px;
}

.transfer-input {
  flex: 1;
  height: 34px;
  background: #0f1d2f;
  border: 1px solid #234268;
  border-radius: 8px;
  color: #fff;
  padding: 0 8px;
  font-size: 12px;
  outline: none;
}

.btn-transfer-action {
  height: 34px;
  padding: 0 12px;
  background: var(--color-accent);
  color: #fff;
  border: none;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

/* Call Bottom Actions */
.call-bottom-action {
  display: flex;
  gap: 10px;
}

.btn-hangup-full {
  flex: 1;
  height: 48px;
  background: var(--color-bad);
  color: #ffffff;
  border: none;
  border-radius: 12px;
  font-size: 14px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  cursor: pointer;
  transition: background-color 0.15s;
}

.btn-hangup-full:hover {
  background: #dc2626;
}

.btn-answer-full {
  flex: 1;
  height: 48px;
  background: var(--color-ok);
  color: #ffffff;
  border: none;
  border-radius: 12px;
  font-size: 14px;
  font-weight: 700;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  cursor: pointer;
}

@keyframes ping {
  75%, 100% {
    transform: scale(2);
    opacity: 0;
  }
}

@keyframes pulse {
  50% {
    opacity: 0.5;
  }
}
</style>
