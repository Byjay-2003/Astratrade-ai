(function (root) {
  'use strict';

  const DB_NAME = 'system_pro_v40_db';
  const DB_VERSION = 1;
  const LEGACY_KEY = 'byjay_systeme_pro_v3';
  const SYNC_CHANNEL = 'system_pro_v40_sync';
  const DEFAULT_SETTINGS = Object.freeze({
    id: 'app_settings',
    business: '',
    shopSubtitle: '',
    shopPhone: '',
    shopAddress: '',
    shopExtra: '',
    thanks: 'Merci pour votre confiance !',
    lastType: 'detail',
    saleModeScope: 'both',
    lastCategory: '',
    paperFormat: '58mm',
    receiptBg: '',
    receiptBgOpacity: 25,
    receiptLogoPos: 'left',
    notaBene: '',
    printerMode: 'auto',
    autoPrint: false,
    printerName: '',
    customCategories: [],
    weekStartDay: null,
    salesResetAt: '',
    updatedAt: ''
  });

  function nowIso() {
    return new Date().toISOString();
  }

  function toMs(iso) {
    if (!iso) return 0;
    const t = Date.parse(iso);
    return Number.isFinite(t) ? t : 0;
  }

  function uid(prefix) {
    const base = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    return prefix ? prefix + '_' + base : base;
  }

  function getOrCreateDeviceId(metaMap) {
    if (metaMap && metaMap.deviceId) return metaMap.deviceId;
    return uid('dev');
  }

  function normalizeSettings(raw) {
    const s = Object.assign({}, DEFAULT_SETTINGS, raw || {});
    s.id = 'app_settings';
    const bUp = String(s.business || '').trim().toUpperCase();
    if (!bUp || bUp === 'BYJAY SYSTÈME PRO' || bUp === 'SYSTEM PRO') {
      s.business = '';
    } else {
      s.business = String(s.business).trim();
    }
    s.shopSubtitle = String(s.shopSubtitle || '').trim();
    s.shopPhone = String(s.shopPhone || '').trim();
    s.shopAddress = String(s.shopAddress || '').trim();
    s.shopExtra = String(s.shopExtra || '').trim();
    s.thanks = String(s.thanks || DEFAULT_SETTINGS.thanks);
    s.lastType = s.lastType === 'gros' ? 'gros' : 'detail';
    s.saleModeScope = ['detail', 'gros', 'both'].includes(s.saleModeScope) ? s.saleModeScope : 'both';
    s.lastCategory = String(s.lastCategory || '').trim();
    s.paperFormat = ['58mm', '80mm', 'a4'].includes(s.paperFormat) ? s.paperFormat : '58mm';
    s.printerMode = ['auto', 'bluetooth', 'usb', 'rawbt', 'pos', 'system'].includes(s.printerMode) ? s.printerMode : 'auto';
    s.autoPrint = Boolean(s.autoPrint);
    s.receiptBg = typeof s.receiptBg === 'string' && /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(s.receiptBg) && s.receiptBg.length <= 180000 ? s.receiptBg : '';
    var rbo = Number(s.receiptBgOpacity);
    s.receiptBgOpacity = Number.isFinite(rbo) ? Math.min(60, Math.max(8, Math.round(rbo))) : 25;
    s.receiptLogoPos = s.receiptLogoPos === 'right' ? 'right' : 'left';
    s.notaBene = String(s.notaBene || '').trim();
    s.printerName = String(s.printerName || '').trim();
    const rawCats = Array.isArray(s.customCategories) ? s.customCategories : [];
    const catSeen = new Set();
    s.customCategories = [];
    rawCats.forEach(function (c) {
      const clean = String(c || '').trim();
      const key = clean.toLowerCase();
      if (clean && !catSeen.has(key)) {
        catSeen.add(key);
        s.customCategories.push(clean);
      }
    });
    const wsd = s.weekStartDay === null || s.weekStartDay === undefined || s.weekStartDay === '' ? null : Number(s.weekStartDay);
    s.weekStartDay = Number.isInteger(wsd) && wsd >= 0 && wsd <= 6 ? wsd : null;
    s.salesResetAt = String(s.salesResetAt || '').trim();
    s.updatedAt = s.updatedAt || '';
    return s;
  }

  function normalizeProduct(raw, fallbackTime) {
    const p = Object.assign({}, raw || {});
    p.id = String(p.id || uid('prod'));
    p.name = String(p.name || '').trim();
    p.code = String(p.code || ('SP-' + Date.now().toString().slice(-7)));
    p.category = String(p.category || '');
    p.caseCost = Math.max(0, Number(p.caseCost) || 0);
    p.perCase = Math.max(1, Math.floor(Number(p.perCase) || 1));
    p.casePrice = Math.max(0, Number(p.casePrice) || 0);
    p.unitPrice = Math.max(0, Number(p.unitPrice) || 0);
    p.stock = Math.max(0, Number(p.stock) || 0);
    p.min = Math.max(0, Number(p.min) || 0);
    p.photo = typeof p.photo === 'string' && /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(p.photo) && p.photo.length <= 220000 ? p.photo : '';
    p.version = Math.max(1, Math.floor(Number(p.version) || 1));
    p.updatedAt = p.updatedAt || fallbackTime || '';
    return p;
  }

  function normalizeSale(raw, fallbackTime) {
    const s = Object.assign({}, raw || {});
    s.id = String(s.id || uid('sale'));
    s.number = String(s.number || ('SP-' + Date.now().toString().slice(-8)));
    s.createdAt = s.createdAt || fallbackTime || nowIso();
    s.date = s.date || new Date(toMs(s.createdAt) || Date.now()).toLocaleString('fr-FR');
    s.client = String(s.client || '').trim();
    s.type = s.type === 'gros' ? 'gros' : 'detail';
    s.items = Array.isArray(s.items) ? s.items.map(function (i) { return Object.assign({}, i); }) : [];
    s.total = Math.max(0, Number(s.total) || 0);
    s.paid = Math.max(0, Number(s.paid) || 0);
    s.balance = Math.max(0, Number(s.balance) || Math.max(0, s.total - s.paid));
    s.change = Math.max(0, Number(s.change) || Math.max(0, s.paid - s.total));
    s.opId = String(s.opId || ('sale:' + s.id + ':' + s.number));
    s.synced = Boolean(s.synced);
    return s;
  }

  function deduplicateSales(salesA, salesB) {
    const byKey = new Map();
    const numToKey = new Map();

    function ingest(raw) {
      if (!raw) return;
      const s = normalizeSale(raw);
      const existingKey = numToKey.get(s.number) || (byKey.has(s.id) ? s.id : null);
      if (existingKey && byKey.has(existingKey)) {
        const cur = byKey.get(existingKey);
        const keepIncoming = (s.synced && !cur.synced) || toMs(s.updatedAt) > toMs(cur.updatedAt);
        if (keepIncoming) {
          byKey.set(existingKey, Object.assign({}, cur, s, { id: cur.id }));
        }
        return;
      }
      byKey.set(s.id, s);
      numToKey.set(s.number, s.id);
    }

    (Array.isArray(salesA) ? salesA : []).forEach(ingest);
    (Array.isArray(salesB) ? salesB : []).forEach(ingest);

    return Array.from(byKey.values()).sort(function (a, b) {
      return toMs(b.createdAt) - toMs(a.createdAt);
    });
  }

  function mergeStates(localState, incomingState) {
    const local = localState || {};
    const remote = incomingState || {};

    const tombstoneMap = new Map();
    function addTombstone(t) {
      if (!t || !t.id) return;
      const prev = tombstoneMap.get(t.id);
      if (!prev || toMs(t.deletedAt) > toMs(prev.deletedAt)) {
        tombstoneMap.set(t.id, { id: String(t.id), deletedAt: t.deletedAt || nowIso() });
      }
    }
    (local.deletedProducts || []).forEach(addTombstone);
    (remote.deletedProducts || []).forEach(addTombstone);

    const prodMap = new Map();
    function ingestProduct(raw) {
      if (!raw || !raw.id) return;
      const p = normalizeProduct(raw);
      const tomb = tombstoneMap.get(p.id);
      if (tomb && toMs(tomb.deletedAt) >= toMs(p.updatedAt)) {
        return;
      }
      if (tomb && toMs(p.updatedAt) > toMs(tomb.deletedAt)) {
        tombstoneMap.delete(p.id);
      }
      const cur = prodMap.get(p.id);
      if (!cur) {
        prodMap.set(p.id, p);
        return;
      }
      const pMs = toMs(p.updatedAt);
      const cMs = toMs(cur.updatedAt);
      if (pMs > cMs || (pMs === cMs && p.version > cur.version)) {
        prodMap.set(p.id, p);
      }
    }

    (local.products || []).forEach(ingestProduct);
    (remote.products || []).forEach(ingestProduct);

    const localSet = normalizeSettings(local.settings);
    const remoteSet = normalizeSettings(remote.settings);
    const remoteIsNewer = toMs(remoteSet.updatedAt) > toMs(localSet.updatedAt);
    const primarySet = remoteIsNewer ? remoteSet : localSet;
    const secondarySet = remoteIsNewer ? localSet : remoteSet;
    const mergedRaw = Object.assign({}, secondarySet, primarySet);
    ['business', 'shopSubtitle', 'shopPhone', 'shopAddress', 'shopExtra', 'thanks', 'receiptBg', 'notaBene', 'lastCategory'].forEach(function (field) {
      if (!String(primarySet[field] || '').trim() && String(secondarySet[field] || '').trim()) {
        mergedRaw[field] = secondarySet[field];
      }
    });
    mergedRaw.customCategories = [].concat(primarySet.customCategories || [], secondarySet.customCategories || []);
    const resetMs = Math.max(toMs(localSet.salesResetAt), toMs(remoteSet.salesResetAt));
    if (resetMs > 0) {
      mergedRaw.salesResetAt = toMs(remoteSet.salesResetAt) >= toMs(localSet.salesResetAt)
        ? remoteSet.salesResetAt
        : localSet.salesResetAt;
    }
    const mergedSettings = normalizeSettings(mergedRaw);
    const mergedSales = deduplicateSales(local.sales, remote.sales).filter(function (s) {
      return !resetMs || toMs(s.createdAt) > resetMs;
    });

    return {
      products: Array.from(prodMap.values()),
      sales: mergedSales,
      settings: mergedSettings,
      deletedProducts: Array.from(tombstoneMap.values())
    };
  }

  function hasIndexedDB() {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  }

  function openDatabase(idbFactory) {
    const factory = idbFactory || (hasIndexedDB() ? indexedDB : null);
    if (!factory) {
      return Promise.reject(new Error('IndexedDB indisponible'));
    }
    return new Promise(function (resolve, reject) {
      const req = factory.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function (event) {
        const db = event.target.result;
        if (!db.objectStoreNames.contains('products')) {
          const ps = db.createObjectStore('products', { keyPath: 'id' });
          ps.createIndex('updatedAt', 'updatedAt', { unique: false });
          ps.createIndex('code', 'code', { unique: false });
        }
        if (!db.objectStoreNames.contains('sales')) {
          const ss = db.createObjectStore('sales', { keyPath: 'id' });
          ss.createIndex('createdAt', 'createdAt', { unique: false });
          ss.createIndex('number', 'number', { unique: false });
          ss.createIndex('opId', 'opId', { unique: false });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('syncQueue')) {
          const qs = db.createObjectStore('syncQueue', { keyPath: 'opId' });
          qs.createIndex('status', 'status', { unique: false });
          qs.createIndex('createdAt', 'createdAt', { unique: false });
        }
        if (!db.objectStoreNames.contains('deletedProducts')) {
          const ds = db.createObjectStore('deletedProducts', { keyPath: 'id' });
          ds.createIndex('deletedAt', 'deletedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('Erreur ouverture IndexedDB')); };
    });
  }

  function reqToPromise(req) {
    return new Promise(function (resolve, reject) {
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function txDone(tx) {
    return new Promise(function (resolve, reject) {
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () { reject(tx.error || new Error('Transaction IndexedDB échouée')); };
      tx.onabort = function () { reject(tx.error || new Error('Transaction IndexedDB annulée')); };
    });
  }

  function readLegacyLocalStorage() {
    try {
      if (typeof localStorage === 'undefined') return null;
      const raw = localStorage.getItem(LEGACY_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.products) || !Array.isArray(parsed.sales)) return null;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function writeLegacyMirror(state) {
    try {
      if (typeof localStorage === 'undefined') return;
      const payload = {
        products: state.products || [],
        sales: state.sales || [],
        settings: normalizeSettings(state.settings)
      };
      localStorage.setItem(LEGACY_KEY, JSON.stringify(payload));
    } catch (_) {
      // Ignore quota errors in mirror; IndexedDB remains authoritative
    }
  }

  function createController(options) {
    const opts = options || {};
    let dbPromise = null;
    let remoteAdapter = opts.remoteAdapter || null;
    let syncInFlight = null;
    let retryTimer = null;
    let retryAttempt = 0;
    let statusListeners = [];
    let stateListeners = [];
    let bc = null;

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel(SYNC_CHANNEL);
      } catch (_) {
        bc = null;
      }
    }

    function getDb() {
      if (!dbPromise) {
        dbPromise = openDatabase(opts.indexedDB).catch(function (err) {
          dbPromise = null;
          throw err;
        });
      }
      return dbPromise;
    }

    function isOnline() {
      if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
        return navigator.onLine;
      }
      return true;
    }

    function notifyStatus(info) {
      statusListeners.forEach(function (fn) {
        try { fn(info); } catch (_) {}
      });
    }

    function notifyState(state) {
      stateListeners.forEach(function (fn) {
        try { fn(state); } catch (_) {}
      });
    }

    async function readMetaMap(db) {
      const tx = db.transaction('meta', 'readonly');
      const items = await reqToPromise(tx.objectStore('meta').getAll());
      const map = {};
      (items || []).forEach(function (item) {
        map[item.key] = item.value;
      });
      return map;
    }

    async function readAllFromDb(db) {
      const tx = db.transaction(
        ['products', 'sales', 'settings', 'syncQueue', 'deletedProducts', 'meta'],
        'readonly'
      );
      const [products, sales, settingsRows, queue, deletedProducts, metaRows] = await Promise.all([
        reqToPromise(tx.objectStore('products').getAll()),
        reqToPromise(tx.objectStore('sales').getAll()),
        reqToPromise(tx.objectStore('settings').getAll()),
        reqToPromise(tx.objectStore('syncQueue').getAll()),
        reqToPromise(tx.objectStore('deletedProducts').getAll()),
        reqToPromise(tx.objectStore('meta').getAll())
      ]);
      const meta = {};
      (metaRows || []).forEach(function (m) { meta[m.key] = m.value; });
      return {
        products: (products || []).map(function (p) { return normalizeProduct(p); }),
        sales: deduplicateSales(sales || [], []),
        settings: normalizeSettings((settingsRows && settingsRows[0]) || null),
        deletedProducts: deletedProducts || [],
        queue: (queue || []).sort(function (a, b) { return toMs(a.createdAt) - toMs(b.createdAt); }),
        meta: meta
      };
    }

    async function writeSnapshotToDb(db, state, queuedOps, metaPatch) {
      const tx = db.transaction(
        ['products', 'sales', 'settings', 'syncQueue', 'deletedProducts', 'meta'],
        'readwrite'
      );
      const pStore = tx.objectStore('products');
      const sStore = tx.objectStore('sales');
      const cfgStore = tx.objectStore('settings');
      const qStore = tx.objectStore('syncQueue');
      const dStore = tx.objectStore('deletedProducts');
      const mStore = tx.objectStore('meta');

      pStore.clear();
      (state.products || []).forEach(function (p) { pStore.put(normalizeProduct(p)); });

      sStore.clear();
      deduplicateSales(state.sales || [], []).forEach(function (s) { sStore.put(normalizeSale(s)); });

      cfgStore.put(normalizeSettings(state.settings));

      dStore.clear();
      (state.deletedProducts || []).forEach(function (d) {
        if (d && d.id) dStore.put({ id: String(d.id), deletedAt: d.deletedAt || nowIso() });
      });

      if (Array.isArray(queuedOps) && queuedOps.length) {
        const existingQueue = await reqToPromise(qStore.getAll());
        queuedOps.forEach(function (rawOp) {
          const op = Object.assign({
            opId: uid('op'),
            status: 'pending',
            attempts: 0,
            createdAt: nowIso(),
            updatedAt: nowIso()
          }, rawOp);

          // If deleting a product, drop any pending upsert for that product so sync won't resurrect it
          if (op.type === 'DELETE_PRODUCT') {
            (existingQueue || []).forEach(function (q) {
              if (q.status === 'pending' && q.type === 'UPSERT_PRODUCT' && q.entityId === op.entityId) {
                qStore.delete(q.opId);
              }
            });
          }
          qStore.put(op);
        });
      }

      if (metaPatch && typeof metaPatch === 'object') {
        Object.keys(metaPatch).forEach(function (k) {
          mStore.put({ key: k, value: metaPatch[k] });
        });
      }

      await txDone(tx);
    }

    async function getStatus() {
      const online = isOnline();
      if (!hasIndexedDB() && !opts.indexedDB) {
        return {
          online: online,
          engine: 'localStorage',
          pendingCount: 0,
          localSyncedCount: 0,
          lastSyncedAt: null,
          productCount: 0,
          saleCount: 0,
          syncing: Boolean(syncInFlight),
          hasRemoteAdapter: Boolean(remoteAdapter)
        };
      }
      const db = await getDb();
      const snapshot = await readAllFromDb(db);
      const pending = snapshot.queue.filter(function (q) { return q.status === 'pending' || q.status === 'error'; });
      const localCheckpoints = snapshot.queue.filter(function (q) { return q.status === 'synced_local'; });
      return {
        online: online,
        engine: 'IndexedDB',
        deviceId: snapshot.meta.deviceId || null,
        pendingCount: pending.length,
        localSyncedCount: localCheckpoints.length,
        lastSyncedAt: snapshot.meta.lastSyncedAt || null,
        productCount: snapshot.products.length,
        saleCount: snapshot.sales.length,
        syncing: Boolean(syncInFlight),
        hasRemoteAdapter: Boolean(remoteAdapter)
      };
    }

    async function emitStatus() {
      try {
        const status = await getStatus();
        notifyStatus(status);
        return status;
      } catch (_) {
        return null;
      }
    }

    async function init() {
      if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persist) {
        navigator.storage.persist().catch(function () {});
      }

      const legacy = readLegacyLocalStorage();
      if (!hasIndexedDB() && !opts.indexedDB) {
        const fallback = legacy
          ? mergeStates(legacy, {})
          : { products: [], sales: [], settings: normalizeSettings(null), deletedProducts: [] };
        await emitStatus();
        return fallback;
      }

      const db = await getDb();
      const current = await readAllFromDb(db);
      const metaPatch = {};
      if (!current.meta.deviceId) {
        metaPatch.deviceId = getOrCreateDeviceId(current.meta);
      }

      let merged = {
        products: current.products,
        sales: current.sales,
        settings: current.settings,
        deletedProducts: current.deletedProducts
      };

      const idbIsEmpty = current.products.length === 0 && current.sales.length === 0;
      const legacyHasData = legacy && (legacy.products.length > 0 || legacy.sales.length > 0 || (legacy.settings && (legacy.settings.shopPhone || legacy.settings.shopAddress || legacy.settings.business !== 'SYSTEM PRO')));

      if (legacyHasData && (idbIsEmpty || !current.meta.migratedFromLegacyAt)) {
        merged = mergeStates(merged, legacy);
        metaPatch.migratedFromLegacyAt = nowIso();
        await writeSnapshotToDb(db, merged, [], metaPatch);
      } else if (Object.keys(metaPatch).length > 0) {
        await writeSnapshotToDb(db, merged, [], metaPatch);
      }

      writeLegacyMirror(merged);
      await emitStatus();
      return merged;
    }

    async function persistState(nextState, ops) {
      const normalized = {
        products: (nextState.products || []).map(function (p) { return normalizeProduct(p); }),
        sales: deduplicateSales(nextState.sales || [], []),
        settings: normalizeSettings(nextState.settings),
        deletedProducts: Array.isArray(nextState.deletedProducts) ? nextState.deletedProducts : []
      };

      // Always mirror synchronously so abrupt reloads/power cuts never lose data
      writeLegacyMirror(normalized);

      if (hasIndexedDB() || opts.indexedDB) {
        const db = await getDb();
        await writeSnapshotToDb(db, normalized, ops || [], { lastLocalWriteAt: nowIso() });
      }

      if (bc) {
        try {
          bc.postMessage({ type: 'STATE_UPDATED', at: nowIso() });
        } catch (_) {}
      }

      if (isOnline() && Array.isArray(ops) && ops.length) {
        scheduleAutoSync(150);
      } else if (typeof navigator !== 'undefined' && navigator.serviceWorker && navigator.serviceWorker.ready) {
        navigator.serviceWorker.ready.then(function (reg) {
          if (reg && 'sync' in reg) {
            reg.sync.register('system-pro-sync').catch(function () {});
          }
        }).catch(function () {});
      }

      await emitStatus();
      return normalized;
    }

    function scheduleAutoSync(delayMs) {
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = setTimeout(function () {
        retryTimer = null;
        flushSync().catch(function () {});
      }, Math.max(50, delayMs || 300));
    }

    async function markOperationsProcessed(db, opsToMark, targetStatus, errorMsg) {
      const tx = db.transaction(['syncQueue', 'meta'], 'readwrite');
      const qStore = tx.objectStore('syncQueue');
      const mStore = tx.objectStore('meta');
      const ledgerRow = await reqToPromise(mStore.get('processedOpIds'));
      const ledger = Array.isArray(ledgerRow && ledgerRow.value) ? ledgerRow.value.slice() : [];
      const ledgerSet = new Set(ledger);

      opsToMark.forEach(function (op) {
        if (targetStatus === 'synced') {
          if (!ledgerSet.has(op.opId)) {
            ledgerSet.add(op.opId);
            ledger.push(op.opId);
          }
          qStore.delete(op.opId);
        } else if (targetStatus === 'synced_local') {
          qStore.put(Object.assign({}, op, {
            status: 'synced_local',
            updatedAt: nowIso(),
            lastError: ''
          }));
        } else {
          qStore.put(Object.assign({}, op, {
            status: 'error',
            attempts: (op.attempts || 0) + 1,
            updatedAt: nowIso(),
            lastError: errorMsg || 'Erreur réseau'
          }));
        }
      });

      const trimmed = ledger.slice(-2000);
      mStore.put({ key: 'processedOpIds', value: trimmed });
      if (targetStatus === 'synced' || targetStatus === 'synced_local') {
        mStore.put({ key: 'lastSyncedAt', value: nowIso() });
      }
      await txDone(tx);
    }

    async function flushSync(customAdapter) {
      const adapter = customAdapter || remoteAdapter;
      if (!isOnline()) {
        await emitStatus();
        return { ok: false, reason: 'offline', synced: 0 };
      }
      if (syncInFlight) return syncInFlight;

      syncInFlight = (async function () {
        await emitStatus();
        if (!hasIndexedDB() && !opts.indexedDB) {
          return { ok: true, reason: 'localStorage_only', synced: 0 };
        }
        const db = await getDb();
        const snapshot = await readAllFromDb(db);
        const processedSet = new Set(Array.isArray(snapshot.meta.processedOpIds) ? snapshot.meta.processedOpIds : []);

        // Deduplicate any queued operations already in the idempotency ledger
        const runnableOps = [];
        const dupOps = [];
        snapshot.queue.forEach(function (op) {
          if (op.status === 'synced') return;
          if (processedSet.has(op.opId)) {
            dupOps.push(op);
          } else {
            runnableOps.push(op);
          }
        });

        if (dupOps.length) {
          await markOperationsProcessed(db, dupOps, 'synced');
        }

        if (!adapter || typeof adapter.pushAndPull !== 'function') {
          // Local PWA checkpoint sync (reconciles legacy mirror + marks queue locally verified until cloud adapter is attached)
          const pendingOnly = runnableOps.filter(function (op) { return op.status === 'pending' || op.status === 'error'; });
          if (pendingOnly.length) {
            await markOperationsProcessed(db, pendingOnly, 'synced_local');
          } else {
            await writeSnapshotToDb(db, snapshot, [], { lastSyncedAt: nowIso() });
          }
          writeLegacyMirror(snapshot);
          retryAttempt = 0;
          await emitStatus();
          return { ok: true, mode: 'local_checkpoint', synced: pendingOnly.length, deduplicated: dupOps.length };
        }

        // Cloud / Supabase remote sync with idempotent opIds + smart conflict merge
        const opsToSend = runnableOps.filter(function (op) {
          return op.status === 'pending' || op.status === 'error' || op.status === 'synced_local';
        });

        try {
          const remoteResult = await adapter.pushAndPull({
            deviceId: snapshot.meta.deviceId,
            operations: opsToSend,
            lastSyncedAt: snapshot.meta.lastSyncedAt || null,
            localState: {
              products: snapshot.products,
              sales: snapshot.sales,
              settings: snapshot.settings,
              deletedProducts: snapshot.deletedProducts
            }
          });

          if (remoteResult && remoteResult.missingTable) {
            await emitStatus();
            return { ok: true, mode: 'local_only_missing_table', missingTable: true, synced: 0 };
          }

          if (opsToSend.length) {
            await markOperationsProcessed(db, opsToSend, 'synced');
          }

          if (remoteResult && remoteResult.remoteState) {
            const latestLocal = await readAllFromDb(db);
            const merged = mergeStates(latestLocal, remoteResult.remoteState);
            merged.sales = merged.sales.map(function (s) {
              return Object.assign({}, s, { synced: true });
            });
            await writeSnapshotToDb(db, merged, [], { lastSyncedAt: nowIso() });
            writeLegacyMirror(merged);
            notifyState(merged);
          } else {
            await writeSnapshotToDb(db, snapshot, [], { lastSyncedAt: nowIso() });
          }

          retryAttempt = 0;
          await emitStatus();
          return { ok: true, mode: 'remote', synced: opsToSend.length, deduplicated: dupOps.length };
        } catch (err) {
          if (opsToSend.length) {
            await markOperationsProcessed(db, opsToSend, 'error', err && err.message ? err.message : String(err));
          }
          retryAttempt = Math.min(retryAttempt + 1, 5);
          const backoff = Math.min(30000, 1500 * Math.pow(2, retryAttempt));
          if (isOnline()) scheduleAutoSync(backoff);
          await emitStatus();
          return { ok: false, reason: 'error', error: err && err.message ? err.message : String(err) };
        }
      })().finally(function () {
        syncInFlight = null;
        emitStatus();
      });

      return syncInFlight;
    }

    function setRemoteAdapter(adapter) {
      remoteAdapter = adapter || null;
      if (isOnline() && remoteAdapter) {
        scheduleAutoSync(100);
      }
      emitStatus();
    }

    function onStatus(fn) {
      if (typeof fn === 'function') statusListeners.push(fn);
      return function () {
        statusListeners = statusListeners.filter(function (f) { return f !== fn; });
      };
    }

    function onExternalStateChange(fn) {
      if (typeof fn === 'function') stateListeners.push(fn);
      return function () {
        stateListeners = stateListeners.filter(function (f) { return f !== fn; });
      };
    }

    if (bc) {
      bc.onmessage = async function (ev) {
        if (ev && ev.data && ev.data.type === 'STATE_UPDATED') {
          try {
            const db = await getDb();
            const fresh = await readAllFromDb(db);
            notifyState(fresh);
            await emitStatus();
          } catch (_) {}
        }
      };
    }

    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('online', function () {
        emitStatus();
        flushSync().catch(function () {});
      });
      window.addEventListener('offline', function () {
        emitStatus();
      });
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', function () {
          if (document.visibilityState === 'visible' && isOnline()) {
            flushSync().catch(function () {});
          }
        });
      }
    }

    if (typeof navigator !== 'undefined' && navigator.serviceWorker && navigator.serviceWorker.addEventListener) {
      navigator.serviceWorker.addEventListener('message', function (ev) {
        if (ev && ev.data && ev.data.type === 'SYNC_TRIGGER') {
          flushSync().catch(function () {});
        }
      });
    }

    return {
      init: init,
      persistState: persistState,
      flushSync: flushSync,
      getStatus: getStatus,
      setRemoteAdapter: setRemoteAdapter,
      onStatus: onStatus,
      onExternalStateChange: onExternalStateChange,
      readAll: async function () {
        const db = await getDb();
        return readAllFromDb(db);
      },
      saveMeta: async function (key, value) {
        if (!hasIndexedDB() && !opts.indexedDB) return;
        const db = await getDb();
        const tx = db.transaction('meta', 'readwrite');
        tx.objectStore('meta').put({ key: String(key), value: value });
        await txDone(tx);
      },
      readMeta: async function (key) {
        if (!hasIndexedDB() && !opts.indexedDB) return null;
        const db = await getDb();
        const tx = db.transaction('meta', 'readonly');
        const row = await reqToPromise(tx.objectStore('meta').get(String(key)));
        return row ? row.value : null;
      },
      clearSalesHistory: async function (nextSettings) {
        const cleanSettings = normalizeSettings(nextSettings);
        if (hasIndexedDB() || opts.indexedDB) {
          const db = await getDb();
          const tx = db.transaction(['sales', 'settings'], 'readwrite');
          tx.objectStore('sales').clear();
          tx.objectStore('settings').put(cleanSettings);
          await txDone(tx);
        }
        emitStatus();
      },
      clearAllBusinessData: async function (nextSettings, tombstones) {
        const cleanSettings = normalizeSettings(nextSettings);
        const tombs = Array.isArray(tombstones) ? tombstones : [];
        writeLegacyMirror({ products: [], sales: [], settings: cleanSettings });
        if (hasIndexedDB() || opts.indexedDB) {
          const db = await getDb();
          const tx = db.transaction(['products', 'sales', 'deletedProducts', 'settings'], 'readwrite');
          tx.objectStore('products').clear();
          tx.objectStore('sales').clear();
          const dStore = tx.objectStore('deletedProducts');
          tombs.forEach(function (t) {
            if (t && t.id) dStore.put({ id: String(t.id), deletedAt: t.deletedAt || nowIso() });
          });
          tx.objectStore('settings').put(cleanSettings);
          await txDone(tx);
        }
        emitStatus();
      },
      clearWorkspaceForAccountSwitch: async function () {
        const empty = {
          products: [],
          sales: [],
          deletedProducts: [],
          settings: normalizeSettings(null)
        };
        writeLegacyMirror(empty);
        if (hasIndexedDB() || opts.indexedDB) {
          const db = await getDb();
          const tx = db.transaction(['products', 'sales', 'settings', 'syncQueue', 'deletedProducts'], 'readwrite');
          tx.objectStore('products').clear();
          tx.objectStore('sales').clear();
          tx.objectStore('settings').clear();
          tx.objectStore('syncQueue').clear();
          tx.objectStore('deletedProducts').clear();
          await txDone(tx);
        }
        await emitStatus();
        return empty;
      }
    };
  }

  const exported = {
    DB_NAME: DB_NAME,
    DB_VERSION: DB_VERSION,
    LEGACY_KEY: LEGACY_KEY,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    normalizeSettings: normalizeSettings,
    normalizeProduct: normalizeProduct,
    normalizeSale: normalizeSale,
    deduplicateSales: deduplicateSales,
    mergeStates: mergeStates,
    createController: createController
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  if (root) {
    root.SystemProDB = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
