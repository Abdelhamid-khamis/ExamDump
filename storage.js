/**
 * storage.js — Persistent storage layer using localStorage + IndexedDB for large question banks
 */
const Storage = (() => {
  const PREFIX = 'examdump_';
  const DB_NAME = 'ExamDumpDB';
  const DB_VERSION = 1;
  let db = null;

  // ── IndexedDB init ──────────────────────────────────────────────────────────
  function initDB() {
    return new Promise((resolve, reject) => {
      if (db) return resolve(db);
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = e => {
        const d = e.target.result;
        if (!d.objectStoreNames.contains('questions')) {
          const qs = d.createObjectStore('questions', { keyPath: 'id' });
          qs.createIndex('type', 'type', { unique: false });
          qs.createIndex('sourcePage', 'sourcePage', { unique: false });
        }
        if (!d.objectStoreNames.contains('sessions')) {
          d.createObjectStore('sessions', { keyPath: 'id', autoIncrement: true });
        }
        if (!d.objectStoreNames.contains('attempts')) {
          const as = d.createObjectStore('attempts', { keyPath: 'id', autoIncrement: true });
          as.createIndex('questionId', 'questionId', { unique: false });
        }
      };
      req.onsuccess = e => { db = e.target.result; resolve(db); };
      req.onerror = () => reject(req.error);
    });
  }

  async function idbPut(store, data) {
    const d = await initDB();
    return new Promise((resolve, reject) => {
      const tx = d.transaction(store, 'readwrite');
      const st = tx.objectStore(store);
      const req = Array.isArray(data)
        ? (() => { data.forEach(item => st.put(item)); return tx; })()
        : st.put(data);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbGetAll(store, indexName, value) {
    const d = await initDB();
    return new Promise((resolve, reject) => {
      const tx = d.transaction(store, 'readonly');
      const st = tx.objectStore(store);
      const req = indexName ? st.index(indexName).getAll(value) : st.getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbClear(store) {
    const d = await initDB();
    return new Promise((resolve, reject) => {
      const tx = d.transaction(store, 'readwrite');
      tx.objectStore(store).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbCount(store) {
    const d = await initDB();
    return new Promise((resolve, reject) => {
      const tx = d.transaction(store, 'readonly');
      const req = tx.objectStore(store).count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  // ── localStorage helpers ────────────────────────────────────────────────────
  function lsSet(key, value) {
    try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch (e) { console.warn('localStorage write failed:', e); }
  }
  function lsGet(key, def = null) {
    try {
      const v = localStorage.getItem(PREFIX + key);
      return v !== null ? JSON.parse(v) : def;
    } catch { return def; }
  }
  function lsRemove(key) { localStorage.removeItem(PREFIX + key); }

  // ── Public API ──────────────────────────────────────────────────────────────
  return {
    // Questions (stored in IndexedDB for large datasets)
    async saveQuestions(questions) {
      await idbClear('questions');
      // batch insert in chunks for performance
      const CHUNK = 200;
      for (let i = 0; i < questions.length; i += CHUNK) {
        await idbPut('questions', questions.slice(i, i + CHUNK));
      }
      lsSet('questionCount', questions.length);
      lsSet('lastUpload', Date.now());
    },
    async getQuestions() { return idbGetAll('questions'); },
    async getQuestionCount() { return idbCount('questions'); },

    // Attempts
    async saveAttempt(attempt) { return idbPut('attempts', attempt); },
    async getAttemptsForQuestion(questionId) { return idbGetAll('attempts', 'questionId', questionId); },
    async getAllAttempts() { return idbGetAll('attempts'); },

    // Session / progress (small objects → localStorage)
    saveSession(session) { lsSet('session', session); },
    getSession() { return lsGet('session'); },
    clearSession() { lsRemove('session'); },

    // Flags
    saveFlags(flags) { lsSet('flags', flags); },
    getFlags() { return lsGet('flags', {}); },

    // Statistics
    saveStats(stats) { lsSet('stats', stats); },
    getStats() { return lsGet('stats', null); },

    // Settings
    saveSettings(settings) { lsSet('settings', settings); },
    getSettings() { return lsGet('settings', { theme: 'light', timerEnabled: true, autoAdvance: false, apiKey: '' }); },

    // Spaced repetition weak question IDs
    saveWeakQuestions(ids) { lsSet('weakQuestions', ids); },
    getWeakQuestions() { return lsGet('weakQuestions', []); },

    // Metadata
    getLastUpload() { return lsGet('lastUpload'); },
    getQuestionCountSync() { return lsGet('questionCount', 0); },

    // Full reset
    async clearAll() {
      await idbClear('questions');
      await idbClear('attempts');
      await idbClear('sessions');
      ['session', 'flags', 'stats', 'settings', 'weakQuestions', 'questionCount', 'lastUpload']
        .forEach(k => lsRemove(k));
    }
  };
})();
