const http = require('http');
const https = require('https');
const { mapLimit } = require('./concurrency');
const { loadHistoryMap, scheduleSaveHistoryMap, historyStorageMaxPoints, appendHistoryPoint } = require('./historyStore');


const UNIFI_HISTORY_MAX = historyStorageMaxPoints(30);
const uniHistory = loadHistoryMap('unifi-history', UNIFI_HISTORY_MAX);

const STATS_EVERY_N = 4;
const DETAILS_EVERY_N = 20;
const COOLDOWN_CYCLES = 4;
const LEGACY_MAX_FAILS = 3;
const MAX_PAGES = 40;
const PAGE_LIMIT = 200;

const ALERTABLE_STATES = new Set(['OFFLINE']);
const WARN_STATES = new Set(['UPDATING', 'ADOPTING', 'GETTING_READY', 'PENDING_ADOPTION', 'PROVISIONING']);

const runtime = new Map();

function rtKeyOf(inst) {
  return inst._rtKey || `${cleanBaseUrl(inst.url)}|${String(inst.site || '').trim().toLowerCase()}`;
}

function rt(inst) {
  const key = rtKeyOf(inst);
  if (!runtime.has(key)) {
    runtime.set(key, {
      basePath: null,
      unifiOs: null,
      siteId: null,
      legacySiteName: null,
      tick: 0,
      statsCache: new Map(),
      detailsCache: new Map(),
      detailsSupported: null,
      detailsNextTick: 1,
      cooldown: 0,
      lastGood: null,
      legacy: { cookie: '', csrf: '', fails: 0 },
      agent: null,
    });
  }
  return runtime.get(key);
}

function agentFor(inst) {
  const state = rt(inst);
  if (!state.agent) {
    const lib = cleanBaseUrl(inst.url).startsWith('https:') ? https : http;
    state.agent = new lib.Agent({ keepAlive: true, maxSockets: 4 });
  }
  return state.agent;
}

function cleanBaseUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
  return withScheme.replace(/\/+$/, '');
}

function instanceName(config = {}, idx = 0) {
  return String(config.name || config.label || config.url || `UniFi ${idx + 1}`).trim();
}

function configuredInstances(config = {}) {
  config = config || {};
  const rows = Array.isArray(config.instances) && config.instances.length
    ? config.instances
    : (config.url ? [config] : []);
  return rows
    .filter(row => row && row.url)
    .map((row, idx) => ({ ...row, name: instanceName(row, idx) }));
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function timeoutMs(inst = {}) {
  const n = Number(inst.timeoutMs || inst.timeout || 10000);
  return Math.max(2000, Math.min(60000, Number.isFinite(n) ? n : 10000));
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function httpJson(url, inst = {}, opts = {}) {
  return new Promise((resolve, reject) => {
    let parsed;
    try { parsed = new URL(url); } catch { return reject(new Error('Invalid URL')); }
    if (!['http:', 'https:'].includes(parsed.protocol)) return reject(new Error('Only HTTP(S) URLs are supported'));
    const lib = parsed.protocol === 'https:' ? https : http;
    const headers = { Accept: 'application/json', ...(opts.headers || {}) };
    const req = lib.request(parsed, {
      method: opts.method || 'GET',
      headers,
      agent: opts.agent,
      rejectUnauthorized: inst.insecureTLS ? false : undefined,
      timeout: timeoutMs(inst),
    }, res => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', chunk => {
        data += chunk;
        if (data.length > Number(opts.maxBytes || 4 * 1024 * 1024)) req.destroy(new Error('Response too large'));
      });
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new HttpError(res.statusCode, `HTTP ${res.statusCode}: ${data.slice(0, 180) || res.statusMessage}`));
        }
        let body = {};
        if (data.trim()) {
          try { body = JSON.parse(data); }
          catch { return reject(new Error('Invalid JSON from UniFi API')); }
        }
        resolve({ body, headers: res.headers });
      });
    });
    req.on('timeout', () => req.destroy(new Error('Timeout')));
    req.on('error', reject);
    if (opts.body) req.write(typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body));
    req.end();
  });
}

function apiHeaders(inst) {
  return { 'X-API-KEY': inst.apiKey || inst.apiToken || '' };
}

async function apiGet(inst, path) {
  const state = rt(inst);
  const { body } = await httpJson(`${cleanBaseUrl(inst.url)}${state.basePath}${path}`, inst, {
    headers: apiHeaders(inst),
    agent: agentFor(inst),
  });
  return body;
}

async function apiGetAll(inst, path) {
  const rows = [];
  let offset = 0;
  let totalCount = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const sep = path.includes('?') ? '&' : '?';
    const body = await apiGet(inst, `${path}${sep}offset=${offset}&limit=${PAGE_LIMIT}`);
    const data = Array.isArray(body) ? body : (Array.isArray(body.data) ? body.data : []);
    rows.push(...data);
    totalCount = num(body.totalCount) != null ? num(body.totalCount) : totalCount;
    if (totalCount == null) {
      return { rows, complete: true };
    }
    if (rows.length >= totalCount || data.length === 0) break;
    offset = rows.length;
  }
  return { rows, complete: totalCount == null || rows.length >= totalCount };
}

async function detectBasePath(inst) {
  const state = rt(inst);
  if (state.basePath) return;
  const probes = inst.basePath
    ? [{ base: String(inst.basePath).replace(/\/+$/, ''), unifiOs: String(inst.basePath).includes('/proxy/') }]
    : [
      { base: '/proxy/network/integration/v1', unifiOs: true },
      { base: '/v1', unifiOs: false },
    ];
  const errors = [];
  for (const probe of probes) {
    try {
      const { body } = await httpJson(`${cleanBaseUrl(inst.url)}${probe.base}/sites?offset=0&limit=1`, inst, {
        headers: apiHeaders(inst),
        agent: agentFor(inst),
      });
      state.basePath = probe.base;
      state.unifiOs = probe.unifiOs;
      return body;
    } catch (err) {
      if (err instanceof HttpError && [401, 403].includes(err.status)) {
        state.basePath = probe.base;
        state.unifiOs = probe.unifiOs;
        throw err;
      }
      errors.push(`${probe.base}: ${err.message}`);
    }
  }
  throw new Error(`Integration API not reachable (${errors.join('; ')})`);
}

async function resolveSite(inst) {
  const state = rt(inst);
  if (state.siteId) return state.siteId;
  const { rows } = await apiGetAll(inst, '/sites');
  if (!rows.length) throw new Error('Controller reports no sites');
  const want = String(inst.site || '').trim().toLowerCase();
  const site = want
    ? rows.find(s => [s.id, s.name, s.internalReference].some(v => String(v || '').toLowerCase() === want)) || rows[0]
    : rows[0];
  state.siteId = site.id;
  state.legacySiteName = String(inst.legacy?.site || site.internalReference || 'default');
  return state.siteId;
}

function normalizeState(raw) {
  const s = String(raw || '').toUpperCase();
  if (s === 'ONLINE') return { state: 'online', alertable: false, warn: false };
  if (ALERTABLE_STATES.has(s)) return { state: 'offline', alertable: true, warn: false };
  if (WARN_STATES.has(s)) return { state: s.toLowerCase().replace(/_/g, ' '), alertable: false, warn: true };
  return { state: s ? s.toLowerCase() : 'unknown', alertable: false, warn: s !== '' };
}

function isGatewayDevice(dev = {}) {
  const featureNames = value => Array.isArray(value)
    ? value.map(String)
    : (value && typeof value === 'object' ? Object.keys(value) : []);
  const feats = [...featureNames(dev.features), ...featureNames(dev.capabilities)].map(f => String(f).toLowerCase());
  if (feats.some(f => f.includes('gateway'))) return true;
  return /gateway|cloud\s*gateway|dream\s*(machine|router|wall)|\budm|\budr|\bucg|\buxg|\busg/i.test(String(dev.model || dev.type || ''));
}

function deviceKind(dev = {}) {
  if (isGatewayDevice(dev)) return 'gateway';
  const features = dev.features && typeof dev.features === 'object' ? dev.features : {};
  const featureNames = Array.isArray(dev.features) ? dev.features.map(v => String(v).toLowerCase()) : Object.keys(features).map(v => v.toLowerCase());
  const source = `${dev.model || ''} ${dev.type || ''}`.toLowerCase();
  if (/\busw[-\s]|switch/i.test(source)) return 'switch';
  if (/access\s*point|\bu[67][\s-]|\buap[-\s]/i.test(source)) return 'access-point';
  const hasAccessPoint = featureNames.some(name => /access.?point|wireless|wifi/.test(name));
  const hasSwitching = featureNames.some(name => /switch/.test(name));
  if (Array.isArray(dev.interfaces?.radios) && dev.interfaces.radios.length) return 'access-point';
  if (hasAccessPoint && !hasSwitching) return 'access-point';
  if (hasSwitching && !hasAccessPoint) return 'switch';
  return 'device';
}

function unwrapDeviceDetail(body = {}) {
  if (body && !Array.isArray(body) && body.data && !Array.isArray(body.data) && typeof body.data === 'object') return body.data;
  return body && typeof body === 'object' ? body : {};
}

function applyDetails(dev, body = {}) {
  const detail = unwrapDeviceDetail(body);
  const merged = { ...dev, ...detail, macAddress: detail.macAddress || dev.mac, ipAddress: detail.ipAddress || dev.ip };
  dev.kind = deviceKind(merged);
  dev.uplinkDeviceId = String(detail.uplink?.deviceId || detail.uplinkDeviceId || dev.uplinkDeviceId || '').trim() || null;
  return dev;
}

function normalizeDevice(row = {}) {
  const st = normalizeState(row.state);
  return {
    id: row.id || row.macAddress || row.name,
    name: row.name || row.model || row.macAddress || 'device',
    model: row.model || '',
    mac: String(row.macAddress || '').toLowerCase(),
    ip: row.ipAddress || '',
    state: st.state,
    stateRaw: String(row.state || ''),
    alertable: st.alertable,
    warn: st.warn,
    online: st.state === 'online',
    firmware: row.firmwareVersion || '',
    firmwareUpdatable: row.firmwareUpdatable === true,
    isGateway: isGatewayDevice(row),
    kind: deviceKind(row),
    uplinkDeviceId: String(row.uplink?.deviceId || row.uplinkDeviceId || '').trim() || null,
    cpu: null,
    ram: null,
    uptimeSeconds: null,
  };
}

async function refreshDeviceDetails(inst, devices, complete) {
  const state = rt(inst);
  const wantDetails = state.tick >= state.detailsNextTick;
  if (wantDetails && devices.length) {
    state.detailsNextTick = state.tick + DETAILS_EVERY_N;
    let remaining = devices;
    if (state.detailsSupported !== true) {
      const probe = devices[0];
      try {
        const body = await apiGet(inst, `/sites/${state.siteId}/devices/${probe.id}`);
        state.detailsCache.set(probe.id, unwrapDeviceDetail(body));
        state.detailsSupported = true;
        remaining = devices.slice(1);
      } catch (err) {
        if (err instanceof HttpError && err.status === 429) throw err;
        if (err instanceof HttpError && [404, 405].includes(err.status)) state.detailsSupported = false;
        remaining = [];
      }
    }

    if (state.detailsSupported === true && remaining.length) {
      await mapLimit(remaining, Number(inst.detailsConcurrency || 4), async dev => {
        try {
          const body = await apiGet(inst, `/sites/${state.siteId}/devices/${dev.id}`);
          state.detailsCache.set(dev.id, unwrapDeviceDetail(body));
        } catch (err) {
          if (err instanceof HttpError && err.status === 429) throw err;
        }
      });
    }
  }

  if (complete) {
    const present = new Set(devices.map(dev => String(dev.id)));
    for (const id of state.detailsCache.keys()) {
      if (!present.has(String(id))) state.detailsCache.delete(id);
    }
  }
  for (const dev of devices) {
    if (state.detailsCache.has(dev.id)) applyDetails(dev, state.detailsCache.get(dev.id));
  }
  return state.detailsSupported === true;
}

function applyStats(dev, stats = {}) {
  dev.cpu = num(stats.cpuUtilizationPct);
  dev.ram = num(stats.memoryUtilizationPct) != null ? { percent: num(stats.memoryUtilizationPct) } : null;
  dev.uptimeSeconds = num(stats.uptimeSec);
  const uplink = stats.uplink || {};
  dev.uplink = {
    rxBps: num(uplink.rxRateBps),
    txBps: num(uplink.txRateBps),
  };
  return dev;
}


function legacyConfigured(inst) {
  return !!(inst.legacy && inst.legacy.username && inst.legacy.password);
}

async function legacyLogin(inst) {
  const state = rt(inst);
  const loginPath = state.unifiOs ? '/api/auth/login' : '/api/login';
  const { headers } = await httpJson(`${cleanBaseUrl(inst.url)}${loginPath}`, inst, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    agent: agentFor(inst),
    body: { username: inst.legacy.username, password: inst.legacy.password },
  });
  const cookies = [].concat(headers['set-cookie'] || []).map(c => c.split(';')[0]);
  state.legacy.cookie = cookies.join('; ');
  state.legacy.csrf = headers['x-csrf-token'] || '';
  if (!state.legacy.cookie) throw new Error('Legacy login returned no session cookie');
}

async function legacyGet(inst, path) {
  const state = rt(inst);
  const prefix = state.unifiOs ? '/proxy/network' : '';
  const headers = { Cookie: state.legacy.cookie };
  if (state.legacy.csrf) headers['X-Csrf-Token'] = state.legacy.csrf;
  const { body } = await httpJson(`${cleanBaseUrl(inst.url)}${prefix}${path}`, inst, {
    headers,
    agent: agentFor(inst),
  });
  return body;
}

function normalizeHealth(body = {}) {
  const rows = Array.isArray(body.data) ? body.data : [];
  const www = rows.find(r => r.subsystem === 'www') || {};
  const wan = rows.find(r => r.subsystem === 'wan') || {};
  return {
    latencyMs: num(www.latency),
    lossPct: num(www.drops) != null ? num(www.drops) : num(www.packet_loss),
    wanStatus: String(wan.status || www.status || '').toLowerCase() || null,
  };
}

async function fetchWanQuality(inst) {
  const state = rt(inst);
  if (!legacyConfigured(inst)) return { quality: 'unconfigured' };
  try {
    if (!state.legacy.cookie) await legacyLogin(inst);
    let body;
    try {
      body = await legacyGet(inst, `/api/s/${state.legacySiteName}/stat/health`);
    } catch (err) {
      if (err instanceof HttpError && err.status === 401) {
        await legacyLogin(inst);
        body = await legacyGet(inst, `/api/s/${state.legacySiteName}/stat/health`);
      } else {
        throw err;
      }
    }
    state.legacy.fails = 0;
    return { quality: 'ok', ...normalizeHealth(body) };
  } catch (err) {
    state.legacy.cookie = '';
    state.legacy.fails += 1;
    return {
      quality: 'unavailable',
      error: state.legacy.fails >= LEGACY_MAX_FAILS
        ? `legacy auth failing (${state.legacy.fails} attempts): ${err.message}`
        : err.message,
    };
  }
}


function pushHistory(key, point) {
  const rows = appendHistoryPoint(uniHistory.get(key) || [], point);
  uniHistory.set(key, rows);
  return rows;
}

function recordHistory(inst, devices, wan, statsUpdated) {
  const now = Date.now();
  let changed = false;
  if (statsUpdated) {
    for (const dev of devices) {
      if (!dev.online || (dev.cpu == null && !dev.ram)) continue;
      dev.history = pushHistory(`dev:${dev.mac || dev.id}`, {
        time: now, cpu: dev.cpu, ram: dev.ram?.percent ?? null,
      });
      changed = true;
    }
  } else {
    for (const dev of devices) {
      dev.history = uniHistory.get(`dev:${dev.mac || dev.id}`) || [];
    }
  }
  if (wan) {
    const wanKey = `wan:${rtKeyOf(inst)}`;
    const legacyKey = `wan:${cleanBaseUrl(inst.url)}`;
    if (!uniHistory.has(wanKey) && uniHistory.has(legacyKey)) {
      uniHistory.set(wanKey, uniHistory.get(legacyKey));
      uniHistory.delete(legacyKey);
    }
    wan.history = pushHistory(wanKey, {
      time: now,
      up: wan.state === 'down' ? 0 : 1,
      latency: wan.latencyMs,
      loss: wan.lossPct,
      rxBps: wan.rxBps,
      txBps: wan.txBps,
    });
    changed = true;
    const edges = [];
    const rows = wan.history;
    for (let i = 1; i < rows.length; i++) {
      if (rows[i - 1].up === 1 && rows[i].up === 0) edges.push(rows[i].time);
    }
    wan.downEvents = { count: edges.length, recent: edges.slice(-5) };
  }
  if (changed) scheduleSaveHistoryMap('unifi-history', uniHistory, UNIFI_HISTORY_MAX);
}

function summarize(instances) {
  const devices = instances.flatMap(i => i.devices || []);
  return {
    instances: instances.length,
    up: instances.filter(i => i.online).length,
    down: instances.filter(i => !i.online).length,
    devices: devices.length,
    devicesOnline: devices.filter(d => d.online).length,
    devicesOffline: devices.filter(d => d.alertable).length,
    devicesWarn: devices.filter(d => d.warn).length,
    wanDown: instances.filter(i => i.wan && i.wan.state === 'down').length,
  };
}

function offlineInstance(inst, error, extra = {}) {
  return {
    online: false,
    name: inst.name,
    url: inst.url || '',
    error,
    devices: [],
    devicesComplete: false,
    wan: null,
    wanQuality: legacyConfigured(inst) ? 'unavailable' : 'unconfigured',
    ...extra,
  };
}

async function getUnifiInstance(inst, idx) {
  const state = rt(inst);
  state.tick += 1;

  if (state.cooldown > 0) {
    state.cooldown -= 1;
    if (state.lastGood) {
      return { ...state.lastGood, stale: true, staleReason: `rate limited — retrying in ${state.cooldown + 1} cycle(s)` };
    }
    return offlineInstance(inst, 'rate limited (HTTP 429), backing off');
  }

  try {
    await detectBasePath(inst);
    await resolveSite(inst);

    const { rows, complete } = await apiGetAll(inst, `/sites/${state.siteId}/devices`);
    const devices = rows.map(normalizeDevice);
    const topologyDetailsAvailable = await refreshDeviceDetails(inst, devices, complete);

    const wantStats = state.tick % STATS_EVERY_N === 1 || state.statsCache.size === 0;
    if (wantStats) {
      await mapLimit(devices.filter(d => d.online), Number(inst.statsConcurrency || 4), async dev => {
        try {
          const body = await apiGet(inst, `/sites/${state.siteId}/devices/${dev.id}/statistics/latest`);
          state.statsCache.set(dev.id, body || {});
        } catch (err) {
          if (err instanceof HttpError && err.status === 429) throw err;
          state.statsCache.delete(dev.id);
        }
      });
    }
    for (const dev of devices) {
      if (state.statsCache.has(dev.id)) applyStats(dev, state.statsCache.get(dev.id));
    }

    const gateway = devices.find(d => d.isGateway) || null;
    if (gateway) {
      try {
        const urlHost = new URL(cleanBaseUrl(inst.url)).hostname;
        if (urlHost && urlHost !== gateway.ip) gateway.aliases = [urlHost];
      } catch {}
    }
    const quality = await fetchWanQuality(inst);
    let wan = null;
    if (gateway) {
      wan = {
        state: gateway.alertable ? 'down' : gateway.online ? 'up' : 'unknown',
        rxBps: gateway.uplink?.rxBps ?? null,
        txBps: gateway.uplink?.txBps ?? null,
        latencyMs: quality.quality === 'ok' ? quality.latencyMs : null,
        lossPct: quality.quality === 'ok' ? quality.lossPct : null,
      };
      if (quality.quality === 'ok' && ['error', 'critical'].includes(quality.wanStatus)) wan.state = 'down';
      else if (quality.quality === 'ok' && quality.wanStatus === 'warning' && wan.state === 'up') wan.state = 'degraded';
    }

    recordHistory(inst, devices, wan, wantStats);

    const row = {
      online: true,
      name: inst.name,
      url: inst.url,
      site: state.legacySiteName || undefined,
      unifiOs: state.unifiOs,
      devices,
      devicesComplete: complete,
      topologyDetailsAvailable,
      wan,
      wanQuality: quality.quality,
      wanQualityError: quality.quality === 'unavailable' && rt(inst).legacy.fails >= LEGACY_MAX_FAILS ? quality.error : undefined,
      stale: false,
    };
    state.lastGood = row;
    return row;
  } catch (err) {
    if (err instanceof HttpError && err.status === 429) {
      state.cooldown = COOLDOWN_CYCLES;
      if (state.lastGood) {
        return { ...state.lastGood, stale: true, staleReason: 'rate limited — backing off' };
      }
      return offlineInstance(inst, 'rate limited (HTTP 429), backing off');
    }
    if (err instanceof HttpError && [404].includes(err.status)) {
      state.basePath = null;
      state.siteId = null;
    }
    return offlineInstance(inst, err.message);
  }
}

async function getAllUnifiData(config = {}) {
  config = config || {};
  const instances = configuredInstances(config);
  if (!instances.length) {
    return { online: false, error: 'No UniFi controllers configured', summary: summarize([]), instances: [] };
  }
  const rows = await mapLimit(instances, Number(config.concurrency || 2), (inst, idx) => getUnifiInstance(inst, idx));
  const summary = summarize(rows);
  const firstError = rows.find(r => !r.online)?.error || '';
  return { online: summary.up > 0, error: firstError, summary, instances: rows };
}

async function testUnifiConnection(input = {}) {
  const inst = { ...input, name: input.name || 'test', _rtKey: `test:${cleanBaseUrl(input.url)}:${Date.now()}` };
  const out = { api: { ok: false }, wanQuality: { configured: legacyConfigured(inst), ok: false } };
  try {
    try {
      await detectBasePath(inst);
      await resolveSite(inst);
      out.api = { ok: true, unifiOs: rt(inst).unifiOs, site: rt(inst).legacySiteName };
    } catch (err) {
      out.api = { ok: false, error: err.message };
      return out;
    }
    if (out.wanQuality.configured) {
      const q = await fetchWanQuality(inst);
      out.wanQuality = { configured: true, ok: q.quality === 'ok', error: q.quality === 'ok' ? undefined : q.error };
    }
    return out;
  } finally {
    const state = runtime.get(inst._rtKey);
    try { state?.agent?.destroy(); } catch {}
    runtime.delete(inst._rtKey);
  }
}

function _resetRuntime() {
  for (const state of runtime.values()) {
    try { state.agent?.destroy(); } catch {}
  }
  runtime.clear();
  uniHistory.clear();
  try { require('./historyStore').cancelHistorySaves('unifi-history'); } catch {}
}

module.exports = { getAllUnifiData, configuredInstances, testUnifiConnection, _resetRuntime };
