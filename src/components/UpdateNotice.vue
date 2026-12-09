<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { APP_VERSION, checkForUpdate, snooze, openDownload } from '../lib/updates';

const info = ref(null);
const opening = ref(false);
let timer = null;

const notes = computed(() => {
  const text = info.value?.notes?.en || info.value?.notes?.bn || '';
  return text.split('\n').map((l) => l.replace(/^[-•*]\s*/, '').trim()).filter(Boolean);
});

async function check() {
  try {
    info.value = await checkForUpdate();
  } catch {
    // Offline or the server is down: try again later, quietly.
  }
}

async function update() {
  opening.value = true;
  try {
    await openDownload(info.value.download_url);
  } finally {
    setTimeout(() => (opening.value = false), 1500);
  }
}

function later() {
  snooze(info.value.latest_version);
  info.value = null;
}

onMounted(() => {
  setTimeout(check, 3000);
  timer = setInterval(check, 6 * 60 * 60 * 1000);
});
onBeforeUnmount(() => clearInterval(timer));
</script>

<template>
  <transition name="upd">
    <div v-if="info" class="upd-backdrop" role="dialog" aria-modal="true" aria-labelledby="upd-title">
      <div class="upd-card">
        <div class="upd-head">
          <img src="../assets/mark.png" alt="" class="upd-icon" />
          <div>
            <p class="upd-kicker">{{ info.required ? 'Update required' : 'Update available' }}</p>
            <h2 id="upd-title" class="upd-title">PingoLine {{ info.latest_version }} is ready</h2>
          </div>
        </div>

        <div class="upd-versions num-font">
          <span>v{{ APP_VERSION }}</span>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
          <span class="upd-new">v{{ info.latest_version }}</span>
        </div>

        <div v-if="notes.length" class="upd-notes">
          <p class="upd-notes-title">What's new</p>
          <ul>
            <li v-for="(n, i) in notes" :key="i">{{ n }}</li>
          </ul>
        </div>

        <p v-if="info.required" class="upd-warning">This version is no longer supported. Please install the update to keep making calls.</p>
        <p class="upd-help">The installer opens in your browser. Close PingoLine, run it, and your login stays saved.</p>

        <div class="upd-actions">
          <button v-if="!info.required" type="button" class="upd-btn upd-later" @click="later">Later</button>
          <button type="button" class="upd-btn upd-primary" :disabled="opening" @click="update">
            {{ opening ? 'Opening…' : 'Download update' }}
          </button>
        </div>
      </div>
    </div>
  </transition>
</template>

<style scoped>
.upd-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  background: rgba(11, 26, 43, 0.55);
  backdrop-filter: blur(3px);
}
.upd-card {
  width: 100%;
  max-width: 330px;
  background: var(--color-card, #fff);
  border-radius: 16px;
  padding: 20px;
  box-shadow: 0 20px 50px rgba(11, 26, 43, 0.3);
  position: relative;
  overflow: hidden;
  user-select: text;
}
.upd-card::before {
  content: '';
  position: absolute;
  inset: 0 0 auto 0;
  height: 4px;
  background: linear-gradient(90deg, #ffc21a, #ff7000);
}
.upd-head {
  display: flex;
  align-items: center;
  gap: 12px;
}
.upd-icon {
  width: 46px;
  height: 46px;
  border-radius: 12px;
}
.upd-kicker {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: #ff7000;
}
.upd-title {
  font-size: 16px;
  font-weight: 800;
  color: var(--color-ink, #0b1a2b);
  line-height: 1.3;
}
.upd-versions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 14px 0 0;
  font-size: 13px;
  color: #6b7280;
}
.upd-new {
  color: #0b1a2b;
  font-weight: 700;
  background: #fff4e5;
  padding: 2px 8px;
  border-radius: 6px;
}
.upd-notes {
  margin-top: 14px;
  padding: 10px 12px;
  background: #f7f8fa;
  border-radius: 10px;
  max-height: 160px;
  overflow: auto;
}
.upd-notes-title {
  font-size: 12px;
  font-weight: 700;
  margin-bottom: 4px;
}
.upd-notes ul {
  padding-left: 16px;
  font-size: 12.5px;
  line-height: 1.6;
  color: #374151;
}
.upd-warning {
  margin-top: 12px;
  font-size: 12px;
  color: #b91c1c;
  font-weight: 600;
}
.upd-help {
  margin-top: 10px;
  font-size: 11.5px;
  color: #6b7280;
  line-height: 1.5;
}
.upd-actions {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
  margin-top: 16px;
}
.upd-btn {
  border: 0;
  border-radius: 10px;
  padding: 9px 14px;
  font-weight: 700;
  font-size: 13px;
  cursor: pointer;
  font-family: inherit;
}
.upd-later {
  background: transparent;
  color: #6b7280;
}
.upd-later:hover {
  background: #f3f4f6;
}
.upd-primary {
  background: linear-gradient(135deg, #ffb000, #ff6a00);
  color: #fff;
  box-shadow: 0 6px 16px rgba(255, 112, 0, 0.3);
}
.upd-primary:disabled {
  opacity: 0.7;
  cursor: default;
}
.upd-enter-active,
.upd-leave-active {
  transition: opacity 0.2s ease;
}
.upd-enter-from,
.upd-leave-to {
  opacity: 0;
}
</style>
