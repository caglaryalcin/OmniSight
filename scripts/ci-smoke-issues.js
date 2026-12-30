#!/usr/bin/env node
const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const vm = require('vm');

function listen(handler) {
  const server = http.createServer(handler);
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function close(server) {
  return new Promise(resolve => server.close(resolve));
}

async function testQnap() {
  let loginQuery = null;
  const requests = [];
  const server = await listen((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    requests.push(url);
    if (url.pathname === '/cgi-bin/authLogin.cgi') {
      loginQuery = url.searchParams;
      res.setHeader('Set-Cookie', 'QTS_SID=sid123; Path=/; HttpOnly');
      res.setHeader('Content-Type', 'text/xml');
      return res.end('<QDocRoot><authPassed><![CDATA[1]]></authPassed><authSid><![CDATA[sid123]]></authSid><hostname><![CDATA[qnap01]]></hostname><displayModelName><![CDATA[TBS-464]]></displayModelName><firmwareVersion><![CDATA[5.2.9]]></firmwareVersion><firmwareBuild><![CDATA[20260701]]></firmwareBuild></QDocRoot>');
    }
    if (url.pathname === '/cgi-bin/filemanager/utilRequest.cgi') {
      res.setHeader('Content-Type', 'application/json');
      if (url.searchParams.get('func') === 'check_sid') return res.end(JSON.stringify({ status: 1, server_name: 'qnap01' }));
      if (url.searchParams.get('func') === 'get_tree') return res.end(JSON.stringify([{ volume_id: 1, volume_name: 'System', volume_status: 0, capacity: 4, volume_unit: 'TB', free_size: 1, volume_free_unit: 'TB', used_size: 3, volume_used_unit: 'TB' }]));
    }
    if (url.pathname === '/cgi-bin/management/manaRequest.cgi') {
      res.setHeader('Content-Type', 'text/xml');
      return res.end('<?xml version="1.0"?><QDocRoot><authPassed><![CDATA[1]]></authPassed><model><displayModelName><![CDATA[TBS-464]]></displayModelName></model><firmware><version><![CDATA[5.2.9]]></version><build><![CDATA[20260701]]></build></firmware><func><ownContent><root><server_name><![CDATA[qnap01]]></server_name><cpu_model><![CDATA[Intel N5105]]></cpu_model><cpu_usage><![CDATA[13.7 %]]></cpu_usage><total_memory><![CDATA[8192]]></total_memory><free_memory><![CDATA[6144]]></free_memory><cpu_tempc>48</cpu_tempc><sys_tempc>42</sys_tempc><uptime_day>2</uptime_day><uptime_hour>3</uptime_hour><uptime_min>4</uptime_min><uptime_sec>5</uptime_sec></root></ownContent></func></QDocRoot>');
    }
    if (url.pathname === '/cgi-bin/disk/qsmart.cgi') {
      res.setHeader('Content-Type', 'text/xml');
      const entries = [1, 2, 3, 4].map(number => `<entry><Disk_Alias><![CDATA[M.2 SSD ${number}]]></Disk_Alias><Disk_Status>0</Disk_Status><HDNo><![CDATA[0:${number}]]></HDNo><Health><![CDATA[OK]]></Health><Capacity><![CDATA[931.51 GB]]></Capacity><Temperature><oC><![CDATA[${39 + number}]]></oC></Temperature><Model><![CDATA[WD Red SN700 NVMe]]></Model><Serial><![CDATA[NVME${number}]]></Serial><hd_is_ssd><![CDATA[1]]></hd_is_ssd></entry>`).join('');
      return res.end(`<QDocRoot><authPassed>1</authPassed><Disk_Info>${entries}</Disk_Info></QDocRoot>`);
    }
    if (url.pathname === '/cgi-bin/management/chartReq.cgi') {
      res.setHeader('Content-Type', 'text/xml');
      return res.end('<QDocRoot><authPassed><![CDATA[1]]></authPassed><volumeList><volume><volumeStat><![CDATA[raid5]]></volumeStat><volumeStatus>0</volumeStatus><volumeValue><![CDATA[1]]></volumeValue><volumeLabel><![CDATA[System]]></volumeLabel></volume></volumeList><volumeUseList><volumeUse><volumeValue><![CDATA[1]]></volumeValue><total_size><![CDATA[4398046511104]]></total_size><free_size><![CDATA[1099511627776]]></free_size></volumeUse></volumeUseList></QDocRoot>');
    }
    if (url.pathname === '/cgi-bin/authLogout.cgi') {
      res.setHeader('Content-Type', 'text/xml');
      return res.end('<QDocRoot><authPassed>1</authPassed></QDocRoot>');
    }
    res.statusCode = 404;
    res.end('missing');
  });
  try {
    const { getAllQnapData } = require('../src/qnap');
    const url = `http://127.0.0.1:${server.address().port}`;
    const data = await getAllQnapData({ url, username: 'admin', password: 'pässword' });
    assert.strictEqual(loginQuery.get('pwd'), Buffer.from('pässword', 'utf8').toString('base64'));
    assert.strictEqual(loginQuery.get('serviceKey'), '1');
    assert.strictEqual(loginQuery.has('service'), false);
    assert.strictEqual(data.instances[0].system.hostname, 'qnap01');
    assert.strictEqual(data.instances[0].system.model, 'TBS-464');
    assert.strictEqual(data.instances[0].system.cpuPercent, 13.7);
    assert.strictEqual(data.instances[0].system.memoryPercent, 25);
    assert.strictEqual(data.instances[0].system.cpuTemp, 48);
    assert.strictEqual(data.instances[0].system.uptimeSeconds, 183845);
    assert.strictEqual(data.instances[0].disks.length, 4);
    assert.strictEqual(data.instances[0].disks[0].type, 'ssd');
    assert.strictEqual(data.instances[0].disks[0].temperature, 40);
    assert.strictEqual(data.instances[0].volumes.length, 1);
    assert.strictEqual(data.instances[0].summary.disks, 4);
    assert.strictEqual(data.instances[0].summary.volumes, 1);
    assert.strictEqual(data.instances[0].summary.usedPercent, 75);
    assert.strictEqual(data.instances[0].partial, false);
    assert.deepStrictEqual(data.instances[0].available, { system: true, storage: true, disks: true });
    assert.ok(requests.filter(url => /manaRequest|qsmart|chartReq/.test(url.pathname)).every(url => url.searchParams.get('sid') === 'sid123'));
    assert.ok(requests.some(url => url.pathname === '/cgi-bin/authLogout.cgi'));
  } finally {
    await close(server);
  }

  const jsonServer = await listen((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    res.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/cgi-bin/filemanager/utilRequest.cgi' && url.searchParams.get('func') === 'check_sid') return res.end(JSON.stringify({ status: 1, server_name: 'json-qnap' }));
    if (url.pathname === '/cgi-bin/filemanager/utilRequest.cgi') return res.end('[]');
    if (url.pathname === '/cgi-bin/management/manaRequest.cgi') return res.end(JSON.stringify({ authPassed: 1, model: { displayModelName: 'TS-464' }, firmware: { version: '5.2.9', build: '20260701' }, func: { ownContent: { root: { server_name: 'json-qnap', cpu_usage: '21 %', total_memory: '4096', free_memory: '1024' } } } }));
    if (url.pathname === '/cgi-bin/disk/qsmart.cgi') return res.end(JSON.stringify({ authPassed: 1, Disk_Info: { entry: { Disk_Alias: 'Disk 1', Disk_Status: 0, HDNo: '0:1', Health: 'GOOD', Capacity: '1.82 TB', Temperature: { oC: 44 }, Model: 'NVMe SSD', Serial: 'JSON1', hd_is_ssd: 1 } } }));
    if (url.pathname === '/cgi-bin/management/chartReq.cgi') return res.end(JSON.stringify({ authPassed: 1, volumeList: { volume: { volumeValue: 1, volumeStatus: 0, volumeLabel: 'Data' } }, volumeUseList: { volumeUse: { volumeValue: 1, total_size: 2000, free_size: 1000 } } }));
    res.statusCode = 404;
    return res.end(JSON.stringify({ error: 'missing' }));
  });
  try {
    const { getAllQnapData } = require('../src/qnap');
    const url = `http://127.0.0.1:${jsonServer.address().port}`;
    const data = await getAllQnapData({ url, sid: 'existing-sid' });
    const instance = data.instances[0];
    assert.strictEqual(instance.system.cpuPercent, 21);
    assert.strictEqual(instance.system.memoryPercent, 75);
    assert.strictEqual(instance.disks.length, 1);
    assert.strictEqual(instance.disks[0].temperature, 44);
    assert.strictEqual(instance.volumes.length, 1);
    assert.strictEqual(instance.summary.usedPercent, 50);
    assert.strictEqual(instance.partial, false);
  } finally {
    await close(jsonServer);
  }

  const deniedServer = await listen((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    res.setHeader('Content-Type', url.pathname.includes('utilRequest') ? 'application/json' : 'text/xml');
    if (url.pathname === '/cgi-bin/authLogin.cgi') return res.end('<QDocRoot><authPassed>1</authPassed><authSid>limited</authSid></QDocRoot>');
    if (url.pathname === '/cgi-bin/filemanager/utilRequest.cgi' && url.searchParams.get('func') === 'check_sid') return res.end(JSON.stringify({ status: 1, server_name: 'limited-qnap' }));
    if (url.pathname === '/cgi-bin/authLogout.cgi') return res.end('<QDocRoot><authPassed>1</authPassed></QDocRoot>');
    if (url.pathname === '/cgi-bin/disk/qsmart.cgi') return res.end('<QDocRoot><authPassed>1</authPassed></QDocRoot>');
    return res.end('<QDocRoot><authPassed>0</authPassed></QDocRoot>');
  });
  try {
    const { getAllQnapData } = require('../src/qnap');
    const url = `http://127.0.0.1:${deniedServer.address().port}`;
    const data = await getAllQnapData({ url, username: 'monitor', password: 'secret' });
    const instance = data.instances[0];
    assert.strictEqual(instance.online, true);
    assert.strictEqual(instance.partial, true);
    assert.deepStrictEqual(instance.available, { system: false, storage: false, disks: false });
    assert.ok(instance.errors.some(error => error.includes('administrators group')));
    assert.ok(instance.errors.some(error => error.includes('did not include a disk inventory')));
  } finally {
    await close(deniedServer);
  }
}

async function testQnapVolumeUsage() {
  let chartBody = '';
  const server = await listen((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/cgi-bin/management/chartReq.cgi') return res.end(chartBody);
    res.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/cgi-bin/filemanager/utilRequest.cgi') {
      return res.end(url.searchParams.get('func') === 'check_sid'
        ? JSON.stringify({ status: 1, server_name: 'qnap-volume-regression' }) : '[]');
    }
    if (url.pathname === '/cgi-bin/management/manaRequest.cgi') return res.end(JSON.stringify({ cpu_usage: 10, total_memory: 1024, free_memory: 512 }));
    if (url.pathname === '/cgi-bin/disk/qsmart.cgi') return res.end(JSON.stringify({ Disk_Info: [] }));
    res.statusCode = 404;
    res.end('missing');
  });
  try {
    const { getAllQnapData } = require('../src/qnap');
    const url = `http://127.0.0.1:${server.address().port}`;
    const cases = [
      { name: 'issue #29 nested category', total_size: 3917790765056, free_size: 2569561358336, categoryUsed: 8491008, expectedUsed: 1348229406720, expectedPercent: 34.4 },
      { name: 'conflicting explicit usage', total_size: 1000, free_size: 250, used_size: 10, expectedUsed: 750, expectedPercent: 75 },
      { name: 'explicit usage without free capacity', total_size: 1000, used_size: 400, expectedUsed: 400, expectedPercent: 40 },
      { name: 'empty volume', total_size: 1000, free_size: 1000, used_size: 10, expectedUsed: 0, expectedPercent: 0 },
      { name: 'full volume', total_size: 1000, free_size: 0, used_size: 10, expectedUsed: 1000, expectedPercent: 100 },
      { name: 'zero category usage', total_size: 1000, free_size: 250, categoryUsed: 0, expectedUsed: 750, expectedPercent: 75 },
    ];
    for (const format of ['xml', 'json']) {
      for (const scenario of cases) {
        const fields = Object.fromEntries(['total_size', 'free_size', 'used_size']
          .filter(key => scenario[key] != null).map(key => [key, scenario[key]]));
        const volume = { volumeValue: 1, volumeLabel: 'DataVol1', volumeStat: 'mirror', volumeStatus: 0 };
        const usage = { volumeValue: 1, ...fields };
        if (scenario.categoryUsed != null) usage.categories = { category: [{ used_size: scenario.categoryUsed }, { used_size: 123 }] };
        const xmlFields = object => Object.entries(object).map(([key, value]) => `<${key}><![CDATA[${value}]]></${key}>`).join('');
        chartBody = format === 'json'
          ? JSON.stringify({ volumeList: { volume }, volumeUseList: { volumeUse: usage } })
          : `<QDocRoot><volumeList><volume>${xmlFields(volume)}</volume></volumeList><volumeUseList><volumeUse>${xmlFields({ volumeValue: 1, ...fields })}${scenario.categoryUsed != null ? `<categories><category><used_size>${scenario.categoryUsed}</used_size></category><category><used_size>123</used_size></category></categories>` : ''}</volumeUse></volumeUseList></QDocRoot>`;
        const data = await getAllQnapData({ url, sid: 'volume-regression-sid' });
        const instance = data.instances[0];
        const label = `${format}: ${scenario.name}`;
        assert.strictEqual(instance.partial, false, label);
        assert.strictEqual(instance.volumes.length, 1, label);
        assert.strictEqual(instance.volumes[0].totalBytes, scenario.total_size, label);
        assert.strictEqual(instance.volumes[0].usedBytes, scenario.expectedUsed, label);
        assert.strictEqual(instance.volumes[0].usedPercent, scenario.expectedPercent, label);
        assert.strictEqual(instance.summary.usedBytes, scenario.expectedUsed, label);
        assert.strictEqual(instance.summary.usedPercent, scenario.expectedPercent, label);
        assert.strictEqual(data.summary.usedPercent, scenario.expectedPercent, label);
      }
    }
  } finally {
    await close(server);
  }
}

async function testPbs() {
  const server = await listen((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    assert.match(String(req.headers.authorization || ''), /^PBSAPIToken=/);
    res.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/api2/json/admin/datastore') return res.end(JSON.stringify({ data: [{ store: 'backup' }] }));
    if (url.pathname === '/api2/json/admin/datastore/backup/status') return res.end(JSON.stringify({ data: { total: 1000, used: 250, counts: { groups: 2, snapshots: 8 } } }));
    res.statusCode = 403;
    res.end(JSON.stringify({ message: 'optional endpoint denied' }));
  });
  try {
    const { getAllPbsData } = require('../src/pbs');
    const url = `http://127.0.0.1:${server.address().port}`;
    const data = await getAllPbsData({ url, tokenId: 'monitor@pbs!omnisight', tokenSecret: 'secret' });
    assert.strictEqual(data.online, true);
    assert.strictEqual(data.instances[0].partial, false, 'optional PBS endpoints must not mark core datastore data partial');
    assert.ok(data.instances[0].warnings.length >= 2);
    assert.strictEqual(data.instances[0].summary.snapshots, 8);
  } finally {
    await close(server);
  }

  const deniedServer = await listen((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    res.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/api2/json/version') return res.end(JSON.stringify({ data: { version: '3.4.2' } }));
    res.statusCode = 403;
    return res.end(JSON.stringify({ message: 'permission denied' }));
  });
  try {
    const { getAllPbsData } = require('../src/pbs');
    const url = `http://127.0.0.1:${deniedServer.address().port}`;
    const data = await getAllPbsData({ url, tokenId: 'limited@pbs!omnisight', tokenSecret: 'secret' });
    const instance = data.instances[0];
    assert.strictEqual(instance.online, true);
    assert.strictEqual(instance.partial, true, 'missing datastore access must mark PBS data partial');
    assert.match(instance.error, /Datastore inventory: .*HTTP 403/);
    assert.match(instance.permissionHint, /DatastoreAudit/);
  } finally {
    await close(deniedServer);
  }
}

function testDockerAndDockhand() {
  const { cpuPercent, memoryUsage, memoryFromCli, resourceSummary } = require('../src/docker');
  const stats = {
    cpu_stats: { cpu_usage: { total_usage: 300 }, system_cpu_usage: 2000, online_cpus: 8 },
    precpu_stats: { cpu_usage: { total_usage: 100 }, system_cpu_usage: 1000 },
    memory_stats: { usage: 600, limit: 1000, stats: { total_inactive_file: 200 } },
  };
  assert.strictEqual(cpuPercent(stats), 20, 'CPU must be host percentage, not one-core percentage');
  assert.deepStrictEqual(memoryUsage(stats), { usage: 400, limit: 1000, percent: 40 });
  assert.deepStrictEqual(memoryFromCli('256MiB / 2GiB'), { usage: 256 * 1024 ** 2, limit: 2 * 1024 ** 3, percent: 12.5 });
  assert.deepStrictEqual(resourceSummary([
    { cpu: 70, memUsageBytes: 200, memLimitBytes: 1000 },
    { cpu: 50, memUsageBytes: 100, memLimitBytes: 1000 },
  ]), { cpu: 100, memPercent: 30 });
  assert.deepStrictEqual(resourceSummary([
    { cpu: 10, memUsageBytes: 512 * 1024 ** 2, memLimitBytes: 1024 ** 3 },
    { cpu: 15, memUsageBytes: 512 * 1024 ** 2, memLimitBytes: 1024 ** 3 },
  ], 8 * 1024 ** 3), { cpu: 25, memPercent: 12.5 }, 'Docker host RAM must use MemTotal instead of container limits');

  const { enrichDockhandWithDocker } = require('../src/dockhand');
  const enriched = enrichDockhandWithDocker({
    containers: [{ id: 'abcdef123456', name: 'web', image: 'nginx:latest', imageUpdate: { status: 'unknown' } }],
    instances: [{ name: 'dockhand', containers: [{ id: 'abcdef123456', name: 'web', image: 'nginx:latest' }] }],
  }, [{ containers: [{ id: 'abcdef123456', name: 'web', image: 'nginx:latest', cpu: 12, memPercent: 8, imageUpdate: { status: 'update' } }] }]);
  assert.strictEqual(enriched.containers[0].cpu, 12);
  assert.strictEqual(enriched.instances[0].containers[0].memPercent, 8);
  assert.strictEqual(enriched.containers[0].imageUpdate.status, 'update');
}

async function testDockhandEnvironments() {
  const requests = [];
  const server = await listen((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    requests.push(`${url.pathname}${url.search}`);
    res.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/api/environments') {
      return res.end(JSON.stringify([{ id: 1, name: 'production' }, { id: 2, name: 'lab' }]));
    }
    if (url.pathname === '/api/containers') {
      const env = url.searchParams.get('env');
      if (env === '1') return res.end(JSON.stringify([{ id: 'prod12345678', name: 'web', image: 'nginx:latest', state: 'running', updateAvailable: false }]));
      if (env === '2') return res.end(JSON.stringify([{ id: 'lab123456789', name: 'worker', image: 'alpine:latest', state: 'created', updateAvailable: false }]));
      return res.end('[]');
    }
    if (url.pathname === '/api/images') {
      const env = url.searchParams.get('env');
      if (env === '1') return res.end(JSON.stringify([{ id: 'nginx-image', repository: 'nginx', tag: 'latest', containers: 1, updateAvailable: false }]));
      if (env === '2') return res.end(JSON.stringify([{ id: 'alpine-image', repository: 'alpine', tag: 'latest', containers: 1, updateAvailable: false }]));
      return res.end('[]');
    }
    res.statusCode = 404;
    return res.end(JSON.stringify({ error: 'missing' }));
  });
  try {
    const { getAllDockhand } = require('../src/dockhand');
    const url = `http://127.0.0.1:${server.address().port}`;
    const data = await getAllDockhand({ instances: [{ name: 'dockhand', url }] });
    assert.strictEqual(data.instances[0].environments.length, 2);
    assert.strictEqual(data.containers.length, 2);
    assert.deepStrictEqual(data.containers.map(container => container.environmentId).sort(), ['1', '2']);
    assert.deepStrictEqual(data.containers.map(container => container.environment).sort(), ['lab', 'production']);
    assert.strictEqual(data.containers.find(container => container.state === 'created')?.color, 'gray');
    assert.ok(requests.includes('/api/containers?env=1'));
    assert.ok(requests.includes('/api/containers?env=2'));
  } finally {
    await close(server);
  }
}

function testSynologyCpuCounters() {
  const {
    ucdRawCpuSnapshot,
    ucdRawCpuPercent,
    retainLastKnownTemperature,
    SNMP_SENSOR_LAST_KNOWN_MS,
    sumNetworkBandwidth,
    shouldUseInterface,
  } = require('../src/snmp');
  const previous = ucdRawCpuSnapshot([100, 0, 100, 700, 100]);
  const current = ucdRawCpuSnapshot([130, 0, 120, 740, 110]);
  assert.deepStrictEqual(previous, { idle: 800, total: 1000 });
  assert.deepStrictEqual(current, { idle: 850, total: 1100 });
  assert.strictEqual(ucdRawCpuPercent(previous, current), 50, 'UCD raw CPU must not count kernel/IRQ counters twice');
  assert.strictEqual(ucdRawCpuPercent(current, previous), null, 'counter resets must wait for a fresh sample');

  const fresh = retainLastKnownTemperature('fixture-temperature', {
    cpuTemp: 70,
    cpuTempLabel: 'CPU temperature',
    systemTemp: 70,
    systemTempLabel: 'CPU temperature',
    sensors: { temperatures: [{ label: 'CPU temperature', value: 70 }], fanSpeeds: [] },
  }, 1_000);
  assert.strictEqual(fresh.temperatureStale, false);
  const retained = retainLastKnownTemperature('fixture-temperature', { sensors: { temperatures: [], fanSpeeds: [] } }, 2_000);
  assert.strictEqual(retained.cpuTemp, 70, 'temporary sensor failure must retain the last real temperature');
  assert.strictEqual(retained.temperatureStale, true, 'retained temperature must be labeled last known');
  assert.strictEqual(retained.temperatureLastKnownAt, 1_000);
  const expired = retainLastKnownTemperature('fixture-temperature', {}, 1_000 + SNMP_SENSOR_LAST_KNOWN_MS + 1);
  assert.strictEqual(expired.cpuTemp, undefined, 'last-known temperature must expire');
  assert.strictEqual(expired.temperatureStale, false);

  assert.strictEqual(shouldUseInterface({ name: 'docker5a527b0', hasCounters: true, operStatus: 1 }), false, 'Docker bridge interfaces must not contribute to host bandwidth');
  assert.strictEqual(shouldUseInterface({ name: 'tailscale0', hasCounters: true, operStatus: 1 }), false, 'overlay interfaces must not contribute to host bandwidth');
  assert.strictEqual(shouldUseInterface({ name: 'eth0', hasCounters: true, operStatus: 1 }), true);
  const bandwidth = sumNetworkBandwidth([
    { name: 'eth0', ifName: 'eth0', rxBps: 100, txBps: 20, maxRateBps: 125_000_000 },
    { name: 'eth1', ifName: 'eth1', rxBps: 50, txBps: 10, maxRateBps: 125_000_000 },
    { name: 'bond0', ifName: 'bond0', rxBps: 150, txBps: 30, maxRateBps: 250_000_000 },
  ], { preferPhysical: true });
  assert.strictEqual(bandwidth.rxBps, 150, 'Synology bandwidth must not count both bond and member interfaces');
  assert.strictEqual(bandwidth.txBps, 30, 'Synology transmit bandwidth must not count both bond and member interfaces');
  assert.strictEqual(bandwidth.capacityBps, 250_000_000);
}

function testProxmoxInstances() {
  const { configuredInstances, normalizeAptUpdates } = require('../src/proxmox');
  assert.strictEqual(configuredInstances({ url: 'https://pve-a:8006', tokenId: 'a', tokenSecret: 'x' }).length, 1);
  const rows = configuredInstances({ instances: [
    { name: 'a', url: 'https://pve-a:8006', tokenId: 'a', tokenSecret: 'x' },
    { name: 'b', url: 'https://pve-b:8006', tokenId: 'b', tokenSecret: 'y' },
  ] });
  assert.deepStrictEqual(rows.map(row => row.name), ['a', 'b']);
  assert.deepStrictEqual(normalizeAptUpdates([{ Package: 'pve-manager' }, { Package: 'qemu-server' }], 1_700_000_000), {
    count: 2,
    source: 'apt',
    checkedAt: 1_700_000_000,
  });
  assert.strictEqual(normalizeAptUpdates(null), null, 'a failed Proxmox update query must remain unknown');
}

function testProxmoxGuestFsInfo() {
  const { normalizeGuestFsInfo } = require('../src/proxmox');
  const gib = 1024 ** 3;
  const diskUsage = value => value && {
    usedBytes: value.usedBytes,
    totalBytes: value.totalBytes,
    mountpoint: value.mountpoint,
  };

  const linuxRoot = normalizeGuestFsInfo({ result: [
    { name: 'sda2', mountpoint: '/', type: 'ext4', 'used-bytes': 48 * gib, 'total-bytes': 120 * gib },
    { name: 'sda1', mountpoint: '/boot', type: 'ext4', 'used-bytes': 512 * 1024 ** 2, 'total-bytes': gib },
  ] });
  assert.deepStrictEqual(diskUsage(linuxRoot), {
    usedBytes: 48 * gib,
    totalBytes: 120 * gib,
    mountpoint: '/',
  }, 'a normal Linux guest must report its large root filesystem');

  const homeAssistantData = normalizeGuestFsInfo({ result: [
    { name: 'rootfs', mountpoint: '/', type: 'squashfs', 'used-bytes': 24 * 1024 ** 2, 'total-bytes': 32 * 1024 ** 2, readonly: true },
    { name: 'data', mountpoint: '/mnt/data', type: 'ext4', 'used-bytes': 12 * gib, 'total-bytes': 64 * gib },
  ] });
  assert.deepStrictEqual(diskUsage(homeAssistantData), {
    usedBytes: 12 * gib,
    totalBytes: 64 * gib,
    mountpoint: '/mnt/data',
  }, 'Home Assistant OS must prefer its persistent data filesystem over the small read-only root');

  const homeAssistantErofs = normalizeGuestFsInfo({ result: [
    { name: 'sda3', mountpoint: '/', type: 'erofs', 'used-bytes': 256 * 1024 ** 2, 'total-bytes': 256 * 1024 ** 2 },
    { name: 'sda8', mountpoint: '/mnt/data', type: 'ext4', 'used-bytes': 8 * gib, 'total-bytes': 30 * gib, 'total-bytes-privileged': 31 * gib },
  ] });
  assert.deepStrictEqual(diskUsage(homeAssistantErofs), {
    usedBytes: 8 * gib,
    totalBytes: 31 * gib,
    mountpoint: '/mnt/data',
  }, 'HAOS erofs roots must be ignored and privileged filesystem capacity must take precedence');

  const windowsRoot = normalizeGuestFsInfo({ result: [
    { name: 'C:', mountpoint: 'C:\\', type: 'ntfs', 'used-bytes': 40 * gib, 'total-bytes': 100 * gib },
    { name: 'D:', mountpoint: 'D:\\', type: 'ntfs', 'used-bytes': 20 * gib, 'total-bytes': 400 * gib },
  ] });
  assert.deepStrictEqual(diskUsage(windowsRoot), {
    usedBytes: 40 * gib,
    totalBytes: 100 * gib,
    mountpoint: 'C:\\',
  }, 'Windows guests must prefer their C: system volume over a larger data volume');

  const withoutZramTmp = normalizeGuestFsInfo({ result: [
    { name: 'zram0', mountpoint: '/tmp', type: 'tmpfs', 'used-bytes': gib, 'total-bytes': 512 * gib, disk: [{ dev: '/dev/zram0' }] },
    { name: 'vda1', mountpoint: '/', type: 'ext4', 'used-bytes': 30 * gib, 'total-bytes': 100 * gib, disk: [{ dev: '/dev/vda1' }] },
  ] });
  assert.deepStrictEqual(diskUsage(withoutZramTmp), {
    usedBytes: 30 * gib,
    totalBytes: 100 * gib,
    mountpoint: '/',
  }, 'zram-backed temporary filesystems must not replace persistent guest disk usage');

  assert.strictEqual(normalizeGuestFsInfo({ result: [
    { name: '/dev/loop0', mountpoint: '/snap/app', type: 'ext4', 'used-bytes': gib, 'total-bytes': 10 * gib },
  ] }), null, 'loop-backed mounts must not be reported as the guest disk');

  for (const malformed of [
    null,
    {},
    { result: [] },
    { result: [{ mountpoint: '/', 'used-bytes': -1, 'total-bytes': 10 }] },
    { result: [{ mountpoint: '/', 'used-bytes': 1, 'total-bytes': 0 }] },
    { result: [{ mountpoint: '/', 'used-bytes': 'invalid', 'total-bytes': 10 }] },
  ]) {
    assert.strictEqual(normalizeGuestFsInfo(malformed), null, 'empty or malformed QGA filesystem results must remain unavailable');
  }
}

function testProxmoxClusterStatus() {
  const { normalizeClusterStatus } = require('../src/proxmox');
  const cluster = normalizeClusterStatus([
    { type: 'cluster', name: 'lab-cluster', quorate: 1, nodes: 3, version: 9 },
    { type: 'node', name: 'pve-c', online: 1, nodeid: 3 },
    { type: 'node', name: 'pve-a', online: 1, local: 1, nodeid: 1 },
    { type: 'node', name: 'pve-b', online: 0, nodeid: 2 },
  ], { name: 'Configured Proxmox' });
  assert.strictEqual(cluster.name, 'lab-cluster');
  assert.strictEqual(cluster.configuredName, 'Configured Proxmox');
  assert.strictEqual(cluster.isCluster, true);
  assert.strictEqual(cluster.detected, true);
  assert.strictEqual(cluster.quorate, true);
  assert.strictEqual(cluster.version, 9);
  assert.strictEqual(cluster.totalNodes, 3);
  assert.strictEqual(cluster.nodesOnline, 2);
  assert.strictEqual(cluster.localNode, 'pve-a');
  assert.deepStrictEqual(cluster.members.map(member => member.name), ['pve-a', 'pve-b', 'pve-c']);

  const lost = normalizeClusterStatus([
    { type: 'cluster', name: 'lab-cluster', quorate: 0, nodes: 3 },
    { type: 'node', name: 'pve-a', online: 1, local: 1 },
  ], { name: 'Configured Proxmox' });
  assert.strictEqual(lost.quorate, false, 'a detected quorum loss must remain distinct from an unknown result');

  const standalone = normalizeClusterStatus([
    { type: 'node', name: 'pve-solo', online: 1, local: 1 },
  ], { name: 'Configured Proxmox' });
  assert.strictEqual(standalone.name, 'pve-solo');
  assert.strictEqual(standalone.isCluster, false);
  assert.strictEqual(standalone.quorate, null);

  const inferred = normalizeClusterStatus(null, {
    name: 'restricted-cluster',
    nodesRaw: [
      { node: 'pve-a', status: 'online' },
      { node: 'pve-b', status: 'offline' },
    ],
  });
  assert.strictEqual(inferred.name, 'restricted-cluster');
  assert.strictEqual(inferred.isCluster, true);
  assert.strictEqual(inferred.detected, false);
  assert.strictEqual(inferred.quorate, null);
  assert.strictEqual(inferred.totalNodes, 2);
  assert.strictEqual(inferred.nodesOnline, 1);
}

function testVmwareInventoryNormalization() {
  const { normalizeInventory, parsePropertyResult } = require('../src/vmware');
  const fixture = `<?xml version="1.0"?>
  <soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
    <soapenv:Body><RetrievePropertiesExResponse xmlns="urn:vim25"><returnval>
      <objects><obj type="ClusterComputeResource">domain-c1</obj>
        <propSet><name>name</name><val xsi:type="xsd:string">Production</val></propSet>
        <propSet><name>overallStatus</name><val xsi:type="xsd:string">green</val></propSet>
        <propSet><name>summary</name><val xsi:type="ClusterComputeResourceSummary"><numHosts>1</numHosts><numEffectiveHosts>1</numEffectiveHosts><numCpuCores>8</numCpuCores><totalCpu>20000</totalCpu><effectiveCpu>16800</effectiveCpu><totalMemory>34359738368</totalMemory><effectiveMemory>24576</effectiveMemory></val></propSet>
        <propSet><name>host</name><val xsi:type="ArrayOfManagedObjectReference"><ManagedObjectReference type="HostSystem">host-1</ManagedObjectReference></val></propSet>
      </objects>
      <objects><obj type="HostSystem">host-1</obj>
        <propSet><name>name</name><val xsi:type="xsd:string">esxi-a</val></propSet>
        <propSet><name>overallStatus</name><val xsi:type="xsd:string">green</val></propSet>
        <propSet><name>runtime.connectionState</name><val xsi:type="xsd:string">connected</val></propSet>
        <propSet><name>runtime.powerState</name><val xsi:type="xsd:string">poweredOn</val></propSet>
        <propSet><name>runtime.inMaintenanceMode</name><val xsi:type="xsd:boolean">false</val></propSet>
        <propSet><name>summary.quickStats</name><val xsi:type="HostListSummaryQuickStats"><overallCpuUsage>3200</overallCpuUsage><overallMemoryUsage>8192</overallMemoryUsage><uptime>86400</uptime></val></propSet>
        <propSet><name>hardware.cpuInfo</name><val xsi:type="HostCpuInfo"><numCpuPackages>1</numCpuPackages><numCpuCores>8</numCpuCores><numCpuThreads>16</numCpuThreads><hz>2500000000</hz></val></propSet>
        <propSet><name>hardware.memorySize</name><val xsi:type="xsd:long">34359738368</val></propSet>
        <propSet><name>summary.config.product</name><val xsi:type="AboutInfo"><fullName>VMware ESXi 8.0.3</fullName><version>8.0.3</version><build>24280767</build></val></propSet>
      </objects>
      <objects><obj type="VirtualMachine">vm-10</obj>
        <propSet><name>name</name><val xsi:type="xsd:string">app-01</val></propSet>
        <propSet><name>overallStatus</name><val xsi:type="xsd:string">green</val></propSet>
        <propSet><name>runtime.powerState</name><val xsi:type="xsd:string">poweredOn</val></propSet>
        <propSet><name>runtime.host</name><val type="HostSystem">host-1</val></propSet>
        <propSet><name>summary.config</name><val xsi:type="VirtualMachineConfigSummary"><numCpu>4</numCpu><memorySizeMB>8192</memorySizeMB><guestFullName>Ubuntu Linux (64-bit)</guestFullName><template>false</template></val></propSet>
        <propSet><name>summary.storage</name><val xsi:type="VirtualMachineStorageSummary"><committed>10737418240</committed><uncommitted>5368709120</uncommitted><unshared>8589934592</unshared></val></propSet>
        <propSet><name>summary.quickStats</name><val xsi:type="VirtualMachineQuickStats"><overallCpuUsage>420</overallCpuUsage><guestMemoryUsage>2048</guestMemoryUsage><hostMemoryUsage>2304</hostMemoryUsage><uptimeSeconds>7200</uptimeSeconds></val></propSet>
        <propSet><name>guest.guestFullName</name><val xsi:type="xsd:string">Ubuntu Linux (64-bit)</val></propSet>
        <propSet><name>guest.ipAddress</name><val xsi:type="xsd:string">10.0.0.50</val></propSet>
        <propSet><name>guest.toolsRunningStatus</name><val xsi:type="xsd:string">guestToolsRunning</val></propSet>
      </objects>
      <objects><obj type="VirtualMachine">vm-11</obj>
        <propSet><name>name</name><val xsi:type="xsd:string">ubuntu-template</val></propSet>
        <propSet><name>runtime.powerState</name><val xsi:type="xsd:string">poweredOff</val></propSet>
        <propSet><name>summary.config</name><val xsi:type="VirtualMachineConfigSummary"><numCpu>2</numCpu><memorySizeMB>2048</memorySizeMB><guestFullName>Ubuntu Linux (64-bit)</guestFullName><template>true</template></val></propSet>
      </objects>
      <objects><obj type="Datastore">datastore-1</obj>
        <propSet><name>name</name><val xsi:type="xsd:string">datastore1</val></propSet>
        <propSet><name>overallStatus</name><val xsi:type="xsd:string">green</val></propSet>
        <propSet><name>summary</name><val xsi:type="DatastoreSummary"><type>VMFS</type><capacity>1000</capacity><freeSpace>250</freeSpace><accessible>true</accessible><multipleHostAccess>false</multipleHostAccess></val></propSet>
        <propSet><name>host</name><val xsi:type="ArrayOfDatastoreHostMount"><DatastoreHostMount><key type="HostSystem">host-1</key></DatastoreHostMount></val></propSet>
      </objects>
      <objects><obj type="Datacenter">datacenter-1</obj>
        <propSet><name>name</name><val xsi:type="xsd:string">Primary DC</val></propSet>
        <propSet><name>overallStatus</name><val xsi:type="xsd:string">green</val></propSet>
      </objects>
    </returnval></RetrievePropertiesExResponse></soapenv:Body>
  </soapenv:Envelope>`;
  const parsed = parsePropertyResult(fixture);
  assert.strictEqual(parsed.objects.length, 6);
  const normalized = normalizeInventory(parsed.objects, {
    apiType: 'HostAgent',
    fullName: 'VMware ESXi 8.0.3',
    version: '8.0.3',
    build: '24280767',
    apiVersion: '8.0.3.0',
  }, 'Lab ESXi');
  assert.strictEqual(normalized.type, 'esxi');
  assert.strictEqual(normalized.clusters[0].name, 'Production');
  assert.strictEqual(normalized.clusters[0].effectiveMemoryBytes, 24576 * 1024 * 1024);
  assert.strictEqual(normalized.datacenters[0].name, 'Primary DC');
  assert.strictEqual(normalized.hosts[0].clusterName, 'Production');
  assert.strictEqual(normalized.hosts[0].online, true);
  assert.strictEqual(normalized.hosts[0].cpuPercent, 16);
  assert.strictEqual(normalized.hosts[0].memoryPercent, 25);
  assert.deepStrictEqual(normalized.hosts[0].vmRefs, ['vm-10']);
  assert.strictEqual(normalized.vms[0].hostName, 'esxi-a');
  assert.strictEqual(normalized.vms[0].running, true);
  assert.strictEqual(normalized.vms[0].cpuCount, 4);
  assert.strictEqual(normalized.vms[0].memoryMb, 8192);
  assert.strictEqual(normalized.vms[0].storageCommittedBytes, 10737418240);
  assert.strictEqual(normalized.vms[0].storageProvisionedBytes, 16106127360);
  assert.strictEqual(normalized.templates[0].name, 'ubuntu-template');
  assert.strictEqual(normalized.datastores[0].usedPercent, 75);
  assert.deepStrictEqual(normalized.datastores[0].hostRefs, ['host-1']);
  assert.strictEqual(normalized.summary.hostsOnline, 1);
  assert.strictEqual(normalized.summary.runningVms, 1);
  assert.strictEqual(normalized.summary.cpuCores, 8);
  assert.strictEqual(normalized.summary.cpuUsedCores, 1.28);
  assert.strictEqual(normalized.summary.vmsWarning, 0);
  assert.strictEqual(normalized.summary.templates, 1);
}

async function testVmwareSoapFlow() {
  const requests = [];
  const soapEnvelope = (method, content = '') => `<?xml version="1.0"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><soapenv:Body><${method}Response xmlns="urn:vim25">${content}</${method}Response></soapenv:Body></soapenv:Envelope>`;
  const server = await listen((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      const method = body.match(/<soapenv:Body>\s*<([A-Za-z][A-Za-z0-9]+)/)?.[1] || '';
      requests.push({ method, path: req.url, cookie: req.headers.cookie || '', soapAction: req.headers.soapaction || '', body });
      res.setHeader('Content-Type', 'text/xml; charset=utf-8');
      if (method === 'RetrieveServiceContent') {
        return res.end(soapEnvelope(method, '<returnval><rootFolder type="Folder">group-d1</rootFolder><propertyCollector type="PropertyCollector">propertyCollector</propertyCollector><sessionManager type="SessionManager">SessionManager</sessionManager><viewManager type="ViewManager">ViewManager</viewManager><about><name>VMware vCenter Server</name><fullName>VMware vCenter Server 8.0.3</fullName><apiType>VirtualCenter</apiType><version>8.0.3</version><build>24305161</build><apiVersion>8.0.3.0</apiVersion></about></returnval>'));
      }
      if (method === 'Login') {
        res.setHeader('Set-Cookie', 'vmware_soap_session="stub-session"; Path=/; HttpOnly');
        return res.end(soapEnvelope(method));
      }
      if (method === 'CreateContainerView') return res.end(soapEnvelope(method, '<returnval type="ContainerView">session[stub]52</returnval>'));
      if (method === 'RetrievePropertiesEx') {
        return res.end(soapEnvelope(method, '<returnval><objects><obj type="HostSystem">host-42</obj><propSet><name>name</name><val xsi:type="xsd:string">esxi-stub</val></propSet><propSet><name>runtime.connectionState</name><val xsi:type="xsd:string">connected</val></propSet><propSet><name>runtime.powerState</name><val xsi:type="xsd:string">poweredOn</val></propSet><propSet><name>runtime.inMaintenanceMode</name><val xsi:type="xsd:boolean">false</val></propSet><propSet><name>summary.quickStats</name><val xsi:type="HostListSummaryQuickStats"><overallCpuUsage>1000</overallCpuUsage><overallMemoryUsage>4096</overallMemoryUsage><uptime>3600</uptime></val></propSet><propSet><name>hardware.cpuInfo</name><val xsi:type="HostCpuInfo"><numCpuCores>4</numCpuCores><numCpuThreads>8</numCpuThreads><hz>2500000000</hz></val></propSet><propSet><name>hardware.memorySize</name><val xsi:type="xsd:long">17179869184</val></propSet></objects></returnval>'));
      }
      if (method === 'DestroyView' || method === 'Logout') return res.end(soapEnvelope(method));
      res.statusCode = 500;
      return res.end(soapEnvelope(method || 'Unknown', '<soapenv:Fault><faultcode>Server</faultcode><faultstring>unexpected method</faultstring></soapenv:Fault>'));
    });
  });
  try {
    const { getAllVmwareData } = require('../src/vmware');
    const endpoint = `http://127.0.0.1:${server.address().port}`;
    const data = await getAllVmwareData({ instances: [{ name: 'Stub vCenter', url: endpoint, username: 'monitoring@vsphere.local', password: 'p<&' }] });
    assert.strictEqual(data.online, true);
    assert.strictEqual(data.instances[0].type, 'vcenter');
    assert.strictEqual(data.instances[0].hosts[0].name, 'esxi-stub');
    assert.strictEqual(data.instances[0].hosts[0].online, true);
    assert.strictEqual(data.summary.hostsOnline, 1);
    assert.deepStrictEqual(requests.map(request => request.method), ['RetrieveServiceContent', 'Login', 'CreateContainerView', 'RetrievePropertiesEx', 'DestroyView', 'Logout']);
    assert.ok(requests.every(request => request.path === '/sdk'), 'VMware collector must normalize endpoint URLs to /sdk');
    assert.ok(requests.every(request => request.soapAction === '"urn:vim25/6.5"'), 'VMware collector must send a vSphere SOAPAction');
    assert.ok(requests.find(request => request.method === 'Login').body.includes('<password>p&lt;&amp;</password>'), 'VMware credentials must be XML escaped');
    assert.ok(requests.filter(request => ['CreateContainerView', 'RetrievePropertiesEx', 'DestroyView', 'Logout'].includes(request.method)).every(request => request.cookie.includes('vmware_soap_session')), 'VMware session cookie must be reused and logged out');
  } finally {
    await close(server);
  }
}

function testCephNormalization() {
  const { normalizeCephStatus } = require('../src/ceph');
  const normalized = normalizeCephStatus({
    health: { status: 'HEALTH_OK', checks: {} },
    osdmap: { osdmap: { num_osds: 3, num_up_osds: 3, num_in_osds: 3 } },
    monmap: {
      num_mons: 3,
      mons: [
        { rank: 0, name: 'pve-a' },
        { rank: 1, name: 'pve-b' },
        { rank: 2, name: 'pve-c' },
      ],
    },
    quorum: [0, 1, 2],
    quorum_names: ['pve-a', 'pve-b', 'pve-c'],
    pgmap: { bytes_total: 1000, bytes_used: 400, bytes_avail: 600 },
  }, null, {
    root: {
      type: 'root',
      children: [{
        type: 'host',
        children: [
          { type: 'osd', name: 'osd.0', status: 'up', apply_latency_ms: 1, commit_latency_ms: 3 },
          { type: 'osd', name: 'osd.1', status: 'up', apply_latency_ms: 2, commit_latency_ms: 4 },
          { type: 'osd', name: 'osd.2', status: 'down', apply_latency_ms: 99, commit_latency_ms: 99 },
        ],
      }],
    },
  });
  assert.deepStrictEqual(normalized.latency, { averageMs: 2.5, applyMs: 1.5, commitMs: 3.5, osds: 2 });
  assert.deepStrictEqual(normalized.mon, { total: 3, inQuorum: 3, names: ['pve-a', 'pve-b', 'pve-c'], quorate: true, status: 'healthy' });
}

function testLatestStableVersion() {
  const { semverCompare, highestStableVersion } = require('../src/version');
  const releases = [
    { tag_name: 'v2.1.1' },
    { tag_name: 'v2.0.4' },
    { tag_name: 'v2.2.0' },
    { tag_name: 'v2.3.0-beta.1' },
  ];
  assert.strictEqual(highestStableVersion(releases, item => item.tag_name).tag_name, 'v2.2.0');
  assert.ok(semverCompare('2.2.0', '2.1.1') > 0);
}

function testFullBackupEmptyFileCompatibility() {
  const yaml = require('js-yaml');
  const { normalizeLegacyEmptyBase64Blocks, fullBackupContentHeader } = require('../src/fullBackupFormat');
  const legacy = [
    'kind: omnisight-full-backup',
    'files:',
    '  ".gitkeep":',
    '    encoding: base64',
    '    mode: "600"',
    '    size: 0',
    '    content: |-',
    '      ',
    '  "config.yaml":',
    '    encoding: base64',
    '    mode: "600"',
    '    size: 3',
    '    content: |-',
    '      e30=',
  ].join('\n');
  const parsed = yaml.load(normalizeLegacyEmptyBase64Blocks(legacy));
  assert.strictEqual(parsed.files['.gitkeep'].content, '');
  assert.strictEqual(parsed.files['config.yaml'].content, 'e30=');
  assert.strictEqual(fullBackupContentHeader(0), '    content: ""\n');
  assert.strictEqual(fullBackupContentHeader(3), '    content: |-\n');
}

async function testConfigExportPassword() {
  const crypto = require('crypto');
  const express = require('express');
  const yaml = require('js-yaml');
  const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const routeStart = source.indexOf("app.post('/api/config/export'");
  const routeEnd = source.indexOf('\nfunction backupVersion()', routeStart);
  const verifyStart = source.indexOf('function verifyAdminPassword(');
  const verifyEnd = source.indexOf('\nfunction yamlJson(', verifyStart);
  const hashStart = source.indexOf('function hashPassword(');
  const hashEnd = source.indexOf('\nfunction genToken(', hashStart);
  assert.ok(routeStart >= 0 && routeEnd > routeStart && verifyStart >= 0 && verifyEnd > verifyStart && hashStart >= 0 && hashEnd > hashStart);
  const password = 'BackupTestPassword1';
  const salt = 'config-export-test';
  const account = { role: 'admin', salt, hash: crypto.scryptSync(password, salt, 64).toString('hex') };
  let reads = 0;
  let audits = 0;
  const app = express();
  app.use(express.json());
  vm.runInNewContext([
    source.slice(hashStart, hashEnd),
    source.slice(verifyStart, verifyEnd),
    source.slice(routeStart, routeEnd),
  ].join('\n'), {
    app, crypto, Buffer,
    yaml: { dump: (doc, options) => yaml.dump(JSON.parse(JSON.stringify(doc)), options) },
    require: name => { assert.strictEqual(name, './package.json'); return { version: '1.0.0' }; },
    fs: {
      existsSync: () => true,
      readFileSync: file => { reads += 1; return `fixture: ${file}\n`; },
    },
    CONFIG_PATH: 'config.yaml', UI_PREFS_PATH: 'ui-preferences.yaml', TOPOLOGY_PATH: 'topology.yaml',
    sessionRole: req => req.headers['x-test-role'] || 'admin',
    currentAuthUser: () => account,
    normalizeRole: role => role,
    encryptionEnabled: () => true,
    auditEvent: () => { audits += 1; },
  });
  const server = await listen(app);
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/config/export`;
    const post = (body, role = 'admin', suffix = '') => fetch(url + suffix, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-role': role },
      body: JSON.stringify(body),
    });
    assert.strictEqual((await fetch(url + '?download=1')).status, 404, 'GET must not bypass password verification');
    for (const role of ['operator', 'read-only']) {
      assert.strictEqual((await post({ password }, role)).status, 403, 'only admins may export config');
    }
    for (const body of [{}, { password: '' }, { password: 'wrong' }]) {
      const response = await post(body);
      assert.strictEqual(response.status, 400, 'missing or incorrect passwords must be rejected');
      assert.match((await response.json()).error, /password/i);
    }
    assert.strictEqual((await post({}, 'admin', '?password=' + password)).status, 400, 'passwords must be supplied in the request body');
    assert.strictEqual(reads, 0, 'rejected exports must not read backup files');
    assert.strictEqual(audits, 0, 'rejected exports must not record a successful export');
    for (const body of [{ password }, { currentPassword: password }]) {
      const response = await post(body);
      assert.strictEqual(response.status, 200, await response.clone().text());
      assert.match(response.headers.get('content-disposition'), /attachment; filename="omnisight-config-backup-/);
      const backup = yaml.load(await response.text());
      assert.strictEqual(backup.kind, 'omnisight-config-backup');
      assert.strictEqual(backup.files['config.yaml'], 'fixture: config.yaml\n');
      assert.strictEqual(backup.files['ui-preferences.yaml'], 'fixture: ui-preferences.yaml\n');
      assert.strictEqual(backup.files['topology.yaml'], 'fixture: topology.yaml\n');
    }
    assert.strictEqual(audits, 2);
  } finally {
    await close(server);
  }
}

function testPlatformAvailability() {
  const { availabilityCounts, rowAvailability, platformAvailability } = require('../src/platformAvailability');
  assert.deepStrictEqual(availabilityCounts(1, 2), { offline: 1, online: 1, total: 2 });
  assert.deepStrictEqual(rowAvailability([{ online: true }, { online: false }, { online: false, _connecting: true }]), { offline: 1, online: 1, total: 3 });
  const data = {
    unifi: { instances: [{ online: true, devices: [
      { name: 'gateway', ip: '192.0.2.1', online: true },
      { name: 'office-ap', ip: '192.0.2.2', online: false, alertable: true },
    ] }] },
    snmp: [
      { name: 'office-ap', host: '192.0.2.2', profile: 'unifi', online: false },
      { name: 'yard-ap', host: '192.0.2.3', profile: 'unifi', online: false },
    ],
    uptimekuma: { online: true, summary: { up: 3, down: 1, total: 4 } },
    portainer: { online: true, instances: [{ online: true }], summary: { environments: 3, environmentsDown: 1 } },
    vmware: { online: true, instances: [{ online: true, hosts: [{ online: true }, { online: false }] }] },
  };
  assert.deepStrictEqual(platformAvailability(data, 'unifi'), { offline: 2, online: 1, total: 3 });
  assert.deepStrictEqual(platformAvailability(data, 'uptimekuma'), { offline: 1, online: 3, total: 4 });
  assert.deepStrictEqual(platformAvailability(data, 'portainer'), { offline: 1, online: 2, total: 3 });
  assert.deepStrictEqual(platformAvailability(data, 'vmware'), { offline: 1, online: 1, total: 2 });
  data.vmware._stale = true;
  assert.deepStrictEqual(platformAvailability(data, 'vmware'), { offline: 0, online: 0, total: 2 });
}

function testUiPreferenceScoping() {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const scopedStart = server.indexOf('function scopedUiPreferences');
  const requestEnd = server.indexOf('\nfunction saveUiPreferencesForRequest', scopedStart);
  assert.ok(scopedStart >= 0 && requestEnd > scopedStart, 'request UI scoping helpers must remain testable');

  const context = {
    config: { ui: {} },
    store: null,
    loadUiPreferenceStore() { return context.store; },
    uiPreferenceKeyFromRequest(req) { return req.userKey || ''; },
    cleanUiPreferences(raw) {
      return {
        ...raw,
        dashboardHiddenPlatforms: Array.isArray(raw.dashboardHiddenPlatforms)
          ? [...raw.dashboardHiddenPlatforms]
          : [],
      };
    },
  };
  vm.createContext(context);
  vm.runInContext(`${server.slice(scopedStart, requestEnd)}\nglobalThis.uiPreferencesForRequest = uiPreferencesForRequest;`, context);

  context.store = {
    global: { dashboardHiddenPlatforms: ['kubernetes'], railCollapsed: true },
    users: {},
  };
  let scoped = context.uiPreferencesForRequest({ userKey: 'alice' });
  assert.deepStrictEqual(Array.from(scoped.dashboardHiddenPlatforms), [], 'legacy global hidden platforms must not hide cards for an authenticated user');
  assert.strictEqual(scoped.railCollapsed, true, 'non-personal global UI defaults must still apply');

  context.store.users.alice = { dashboardHiddenPlatforms: ['linux'] };
  scoped = context.uiPreferencesForRequest({ userKey: 'alice' });
  assert.deepStrictEqual(Array.from(scoped.dashboardHiddenPlatforms), ['linux'], 'an authenticated user must receive their explicit hidden platforms');

  scoped = context.uiPreferencesForRequest({});
  assert.deepStrictEqual(Array.from(scoped.dashboardHiddenPlatforms), ['kubernetes'], 'an unauthenticated/global request must retain legacy global behavior');

  const assignStaticSource = server.slice(server.indexOf('function assignStatic'), server.indexOf('\nfunction kubernetesConnectingData'));
  const snapshotWriterSource = server.slice(server.indexOf('function writeRuntimeSnapshotNow'), server.indexOf('\nfunction scheduleRuntimeSnapshotSave'));
  const refreshEndpointSource = server.slice(server.indexOf("app.get('/api/refresh'"), server.indexOf("app.get('/api/config'"));
  const saveUiSource = server.slice(server.indexOf('function saveUiPreferencesForRequest'), server.indexOf('\nfunction withRequestUiPreferences'));
  assert.ok(assignStaticSource.includes('delete base.ui;') && !assignStaticSource.includes('base.ui ='), 'the shared runtime cache must not carry global UI preferences');
  assert.ok(snapshotWriterSource.includes('delete snapshot.ui;'), 'runtime snapshots must strip any legacy UI preferences before persistence');
  assert.ok(refreshEndpointSource.includes('withRequestUiPreferences(req,'), 'manual refresh responses must attach the current user UI preferences');
  assert.ok(saveUiSource.includes('return scopedUiPreferences(store, key);'), 'preference saves must return the same request-scoped UI view');
  assert.ok(!/\bdata:\s*cache\.data\b/.test(server), 'raw runtime-data mutation responses must not bypass request UI scoping');
}

function testTopologyProxmoxGuestRows() {
  const topology = fs.readFileSync(path.join(__dirname, '..', 'public', 'topology.html'), 'utf8');
  const sourceStart = topology.indexOf('function safeId(');
  const sourceEnd = topology.indexOf('function edgePath(');
  assert.ok(sourceStart >= 0 && sourceEnd > sourceStart, 'topology layout helpers must remain testable');

  const context = {
    topologySpacing: { proxmoxVmGap: 150 },
    topologyPositions: {},
    topologyLinks: [],
    topologyNodes: [],
    topologyHidden: [],
    topologyCandidates: [],
    hideEmpty: true,
    tr: value => value,
  };
  vm.runInNewContext(
    `${topology.slice(sourceStart, sourceEnd)}\nglobalThis.buildGraph = buildGraph; globalThis.layoutNodes = layoutNodes; globalThis.hypervisorTreeNodes = hypervisorTreeNodes;`,
    context,
  );

  const fixture = guestCounts => ({
    configured: ['proxmox'],
    proxmox: {
      clusters: [{
        isCluster: true,
        name: 'cluster-a',
        totalNodes: guestCounts.length,
        nodesOnline: guestCounts.length,
        online: true,
        quorate: true,
        members: guestCounts.map(() => ({ online: true })),
      }],
      nodes: guestCounts.map((guestCount, hostIndex) => ({
        clusterName: 'cluster-a',
        node: { name: `pve-${hostIndex + 1}`, online: true },
        vms: Array.from({ length: guestCount }, (_, guestIndex) => ({
          id: `${hostIndex + 1}${guestIndex + 1}`,
          name: `guest-${hostIndex + 1}-${guestIndex + 1}`,
          type: guestIndex % 2 ? 'lxc' : 'qemu',
          status: 'running',
        })),
      })),
    },
  });
  const rowsForHost = (nodes, host) => {
    const rows = new Map();
    Array.from(nodes).filter(node => node.parent === host.id).forEach(node => {
      if(!rows.has(node.y)) rows.set(node.y, []);
      rows.get(node.y).push(node);
    });
    return Array.from(rows.entries())
      .sort(([a], [b]) => a - b)
      .map(([y, row]) => ({ y, nodes: row.sort((a, b) => a.x - b.x) }));
  };
  const layoutFixture = guestCounts => {
    const nodes = context.buildGraph(fixture(guestCounts));
    const size = context.layoutNodes(nodes, 1100, 520);
    const hosts = Array.from(nodes).filter(node => /^proxmox-host:/.test(node.ref)).sort((a, b) => a.x - b.x);
    return { nodes, size, hosts, rows: hosts.map(host => rowsForHost(nodes, host)) };
  };

  assert.strictEqual(layoutFixture([3]).rows[0].map(row => row.nodes.length).join(','), '3', 'three Proxmox guests must remain on one row');
  assert.strictEqual(layoutFixture([4]).rows[0].map(row => row.nodes.length).join(','), '3,1', 'the fourth Proxmox guest must start a second row');

  const seven = layoutFixture([7]);
  assert.strictEqual(seven.rows[0].map(row => row.nodes.length).join(','), '3,3,1', 'Proxmox guests must wrap into rows of at most three');
  assert.strictEqual(seven.rows[0][0].y, seven.hosts[0].y + 150, 'the first Proxmox guest row must retain the configured host gap');
  for(let index = 1; index < seven.rows[0].length; index += 1) {
    assert.ok(seven.rows[0][index].y - seven.rows[0][index - 1].y >= 62, 'Proxmox guest rows must not overlap vertically');
  }
  seven.rows[0].forEach(row => {
    assert.strictEqual(row.nodes[0].x + row.nodes.at(-1).x, seven.hosts[0].x * 2, 'each Proxmox guest row must stay centered below its host');
  });
  assert.ok(seven.size.height >= Math.max(...Array.from(seven.nodes).map(node => node.y)) + 35, 'the topology canvas must include the final Proxmox guest row');
  assert.ok(seven.size.width < 1200, 'wrapping Proxmox guests must not retain a one-row canvas width');

  const overForty = layoutFixture([41]);
  const moreNode = Array.from(overForty.nodes).find(node => node.label === '1 more');
  assert.ok(moreNode && /^proxmox-guest:/.test(moreNode.ref), 'the compact more card must retain a Proxmox guest identity');
  assert.ok(Array.from(context.hypervisorTreeNodes(overForty.nodes, overForty.hosts[0])).includes(moreNode), 'the compact more card must move with its Proxmox family');

  const twoHosts = layoutFixture([4, 4]);
  assert.ok(twoHosts.rows.every(rows => rows.map(row => row.nodes.length).join(',') === '3,1'), 'each Proxmox host must wrap its own guests independently');
  const leftFamily = [twoHosts.hosts[0], ...twoHosts.rows[0].flatMap(row => row.nodes)];
  const rightFamily = [twoHosts.hosts[1], ...twoHosts.rows[1].flatMap(row => row.nodes)];
  assert.ok(Math.max(...leftFamily.map(node => node.x)) + 74 <= Math.min(...rightFamily.map(node => node.x)) - 74, 'neighboring Proxmox host families must not overlap');

  const vmwareNodes = [
    { id: 'vmware-host', parent: null, ref: 'vmware-host:test', level: 0, kind: 'host' },
    ...Array.from({ length: 4 }, (_, index) => ({ id: `vmware-guest-${index}`, parent: 'vmware-host', ref: `vmware-guest:test:${index}`, level: 1, kind: 'guest' })),
  ];
  context.layoutNodes(vmwareNodes, 1100, 520);
  assert.strictEqual(new Set(vmwareNodes.slice(1).map(node => node.y)).size, 1, 'VMware guests must retain their existing single-row layout');
}

function testTopologyLinkPorts() {
  const root = path.join(__dirname, '..');
  const topology = fs.readFileSync(path.join(root, 'public', 'topology.html'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const edgeStart = topology.indexOf("const TOPOLOGY_EDGE_SIDES = new Set(");
  const edgeEnd = topology.indexOf('function edgeClass(', edgeStart);
  assert.ok(edgeStart >= 0 && edgeEnd > edgeStart, 'topology edge routing helpers must remain testable');
  const edgeContext = { clamp: (value, min, max) => Math.max(min, Math.min(max, value)) };
  vm.runInNewContext(
    `${topology.slice(edgeStart, edgeEnd)}\nglobalThis.edgeAnchor = edgeAnchor; globalThis.edgeRoute = edgeRoute; globalThis.edgePath = edgePath; globalThis.hierarchyEdgeRoute = hierarchyEdgeRoute; globalThis.tempEdgePath = tempEdgePath;`,
    edgeContext,
  );

  const source = { x: 100, y: 100, kind: 'host' };
  const target = { x: 420, y: 260, kind: 'host' };
  assert.deepStrictEqual(['top','right','bottom','left'].map(side => {
    const anchor = edgeContext.edgeAnchor(source, side);
    return [anchor.x, anchor.y];
  }), [[100,69],[174,100],[100,131],[26,100]], 'normal topology cards must expose exact anchors on all four sides');
  assert.deepStrictEqual([edgeContext.edgeAnchor({ x:100, y:100, kind:'leaf' }, 'top').y, edgeContext.edgeAnchor({ x:100, y:100, kind:'root' }, 'right').x], [74,188], 'leaf and root edge anchors must match their rendered card sizes');
  const explicit = edgeContext.edgeRoute(source, target, 'top', 'left');
  assert.strictEqual(explicit.fromSide, 'top');
  assert.strictEqual(explicit.toSide, 'left');
  assert.deepStrictEqual([explicit.start.x, explicit.start.y], [100, 69], 'the selected source port must determine the exact path start');
  assert.deepStrictEqual([explicit.end.x, explicit.end.y], [346, 260], 'the selected target port must determine the exact path end');
  assert.ok(explicit.control1.y < explicit.start.y && explicit.control2.x < explicit.end.x, 'Bezier controls must leave both selected ports in their outward directions');
  assert.match(explicit.path, /^M .* C /, 'topology routes must be cubic curves');

  const vertical = edgeContext.edgeRoute(source, { x: 100, y: 420, kind: 'host' }, 'bottom', 'top');
  assert.notStrictEqual(vertical.control1.x, vertical.start.x, 'aligned vertical nodes must receive a visible lateral curve');
  assert.ok(vertical.midpoint.x !== source.x, 'the delete action midpoint must follow the curved path');
  const horizontal = edgeContext.edgeRoute(source, { x: 500, y: 100, kind: 'host' }, 'right', 'left');
  assert.notStrictEqual(horizontal.control1.y, horizontal.start.y, 'aligned horizontal nodes must receive a visible vertical curve');
  assert.strictEqual(horizontal.straight, false, 'aligned nodes must remain curved while their facing ports are far apart');
  const nearbyHorizontal = edgeContext.edgeRoute(source, { x: 420, y: 100, kind: 'host' }, 'right', 'left');
  assert.strictEqual(nearbyHorizontal.straight, true, 'nearby side-by-side nodes with facing ports may use a straight route');
  assert.ok(nearbyHorizontal.control1.y === nearbyHorizontal.start.y && nearbyHorizontal.control2.y === nearbyHorizontal.end.y, 'a nearby horizontal route must stay on the shared center line');
  const nearbyOffset = edgeContext.edgeRoute(source, { x: 420, y: 112, kind: 'host' }, 'right', 'left');
  assert.strictEqual(nearbyOffset.straight, false, 'even nearby nodes must retain a curve when they are not aligned');
  const nearbyVertical = edgeContext.edgeRoute(source, { x: 100, y: 330, kind: 'host' }, 'bottom', 'top');
  assert.strictEqual(nearbyVertical.straight, false, 'nearby vertical parent-child routes must retain their curve');
  const hierarchyChildren = [
    { x:-180, y:320, kind:'host' },
    { x:100, y:320, kind:'host' },
    { x:520, y:320, kind:'host' },
  ];
  const hierarchyRoutes = hierarchyChildren.map(child => edgeContext.hierarchyEdgeRoute(source, child));
  assert.ok(hierarchyRoutes.every(route => route.fromSide === 'bottom' && route.toSide === 'top'), 'all siblings must use the same bottom-to-top hierarchy ports regardless of horizontal distance');
  assert.ok(hierarchyRoutes.every(route => route.start.y === 131 && route.end.y === 289), 'hierarchy links must anchor to the parent bottom and each child top');

  const legacy = edgeContext.edgeRoute(source, { x: 500, y: 140, kind: 'host' });
  assert.strictEqual(`${legacy.fromSide}:${legacy.toSide}`, 'right:left', 'legacy links without sides must infer facing ports dynamically');
  const legacyMoved = edgeContext.edgeRoute(source, { x: 110, y: 700, kind: 'host' });
  assert.strictEqual(`${legacyMoved.fromSide}:${legacyMoved.toSide}`, 'bottom:top', 'legacy link ports must adapt when a node moves across the dominant axis');
  const movedPath = edgeContext.edgePath(source, { x: 260, y: 520, kind: 'host' }, 'right', 'top');
  assert.notStrictEqual(movedPath, edgeContext.edgePath(source, target, 'right', 'top'), 'moving a node must recompute its curved route');
  assert.ok(!/NaN|Infinity/.test(movedPath), 'arbitrary moved-node routes must retain finite coordinates');
  assert.match(edgeContext.tempEdgePath(source, target, 'left'), /^M .* C /, 'the temporary drag preview must use the selected source side and curved routing');

  assert.ok(topology.includes('data-side="top"') && topology.includes('data-side="right"') && topology.includes('data-side="bottom"') && topology.includes('data-side="left"'), 'every topology node must expose four selectable side ports');
  assert.ok(topology.includes("const targetPort = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.node-port');") && topology.includes('const toSide = topologyEdgeSide(targetPort?.dataset.side);'), 'link completion must resolve the exact target port');
  assert.ok(topology.includes('{ from: sourceRef, to: targetRef, fromSide, toSide }') && topology.includes('link.fromSide,link.toSide'), 'created and rendered topology links must retain both selected sides');
  assert.ok(topology.includes("shell.addEventListener('pointercancel', e => endDrag(e,true));"), 'a cancelled pointer gesture must not create a topology link');
  assert.ok(topology.includes('setEdgePathD(`edge-${i}`, hierarchyEdgePath(p, n)') && topology.includes('const path = hierarchyEdgePath(p,n);'), 'initial and live hierarchy rendering must keep sibling port routing consistent');

  const animateStart = topology.indexOf('function edgeShouldAnimate(');
  const animateEnd = topology.indexOf('function edgeFlowColor(', animateStart);
  assert.ok(animateStart >= 0 && animateEnd > animateStart, 'topology animation policy must remain testable');
  const animateContext = {};
  vm.runInNewContext(`${topology.slice(animateStart, animateEnd)}\nglobalThis.edgeShouldAnimate = edgeShouldAnimate;`, animateContext);
  assert.strictEqual(animateContext.edgeShouldAnimate({ status:'bad' }, { status:'idle' }), true, 'offline and idle topology endpoints must still render traffic animation');
  assert.strictEqual(animateContext.edgeShouldAnimate({ status:'good' }, null), false, 'a missing topology endpoint must not render traffic animation');
  assert.strictEqual(animateContext.edgeShouldAnimate(), false, 'an empty edge must not be considered animatable');
  assert.ok((topology.match(/if\(!animate \|\| !trafficEnabled\) return '';/g) || []).length === 2 && topology.includes('@media (prefers-reduced-motion: reduce)'), 'Traffic toggle and reduced-motion preferences must remain the animation controls');
  assert.ok(topology.includes('traffic: !!trafficEnabled,'), 'Traffic toggles must invalidate the topology render signature so every flow element is added or removed immediately');

  const cleanStart = server.indexOf("const TOPOLOGY_LINK_SIDES = new Set(");
  const cleanEnd = server.indexOf('function cleanTopologyConfig(', cleanStart);
  assert.ok(cleanStart >= 0 && cleanEnd > cleanStart, 'topology link sanitizers must remain testable');
  const cleanContext = {};
  vm.runInNewContext(`${server.slice(cleanStart, cleanEnd)}\nglobalThis.cleanTopologyLink = cleanTopologyLink;`, cleanContext);
  const cleaned = JSON.parse(JSON.stringify(cleanContext.cleanTopologyLink({ from: ' a ', to: ' b ', label: ' link ', fromSide: ' RIGHT ', toSide: 'top' })));
  assert.deepStrictEqual(cleaned, { from: 'a', to: 'b', label: 'link', fromSide: 'right', toSide: 'top' }, 'valid topology sides must survive server sanitization');
  const legacyCleaned = JSON.parse(JSON.stringify(cleanContext.cleanTopologyLink({ from: 'a', to: 'b', fromSide: 'diagonal', toSide: '<script>' })));
  assert.deepStrictEqual(legacyCleaned, { from: 'a', to: 'b', label: '' }, 'missing or invalid topology sides must fall back safely without breaking legacy links');
  assert.ok((server.match(/const link = cleanTopologyLink\(item\);/g) || []).length >= 2 && server.includes('.map(cleanTopologyLink)'), 'config loading, API saves and public topology output must all preserve sanitized link sides');
}

function testCloudflareResourceNotificationRendering() {
  const dashboard = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const functionSource = name => {
    const start = dashboard.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `dashboard function ${name} must exist`);
    const end = dashboard.indexOf('\nfunction ', start + 10);
    return dashboard.slice(start, end > start ? end : undefined);
  };
  const mutedKeys = new Set();
  const domainKey = 'cloudflare:domain:shared%3Aid%2F1';
  const context = {
    notifyOff: mutedKeys,
    ntfyTopics: ['operations', 'domains'],
    notifyTopicMap: { [domainKey]: 'domains' },
    BELL_ON: '<svg data-bell="on"></svg>',
    BELL_OFF: '<svg data-bell="off"></svg>',
    hasNum: value => value !== null && value !== undefined && Number.isFinite(Number(value)),
    formatDaysLeft: days => `${days} days left`,
    pveHeadStat: () => '',
    offlineRatioBadgeClass: () => 'red',
    offlineRatioLabel: () => 'offline',
  };
  const functions = ['escHtml', 'escAttr', 'bdg', 'notifyBellOnly', 'notifyTopicSelect', 'notifyBell', 'cloudflareResourceNotifyKey', 'buildCloudflare'];
  vm.runInNewContext(functions.map(functionSource).join('\n'), context);
  const resources = {
    online: true,
    zones: [
      { id: 'shared:id/1', name: 'same<name>', online: true, status: 'active' },
      { id: 'shared:id/2', name: 'same<name>', online: true, status: 'active' },
    ],
    tunnels: [{ id: 'shared:id/1', name: 'same<name>', online: true, status: 'healthy' }],
    domains: [
      { id: 'shared:id/1', name: 'same<name>', daysToExpire: 15, expiring: true },
      { name: 'fallback.example', daysToExpire: 120 },
      { daysToExpire: null },
    ],
  };
  const bells = panel => [...panel.body.matchAll(/<button\b[^>]*\bclass="nbell(?: off)?"[^>]*>/g)].map(match => ({
    key: match[0].match(/data-notify-key="([^"]+)"/)[1],
    off: match[0].includes('class="nbell off"'),
    pressed: match[0].match(/aria-pressed="([^"]+)"/)[1],
  }));
  const expectedKeys = [
    'cloudflare:zone:shared%3Aid%2F1',
    'cloudflare:zone:shared%3Aid%2F2',
    'cloudflare:tunnel:shared%3Aid%2F1',
    domainKey,
    'cloudflare:domain:fallback.example',
  ];
  const initial = context.buildCloudflare(resources);
  assert.deepStrictEqual(bells(initial).map(bell => bell.key), expectedKeys, 'same names must not collide across resource IDs or kinds; identity-free rows must not create a shared mute control');
  assert.ok(bells(initial).every(bell => !bell.off && bell.pressed === 'true'), 'each resource bell must initially reflect enabled notifications');
  assert.strictEqual((initial.body.match(/class="cloudflare-resource-status"/g) || []).length, 6, 'every resource must retain its own status badge beside the notification controls');
  assert.ok(!(initial.detailBadge || initial.badge).includes('nbell'), 'Cloudflare must not expose a platform-wide header bell');
  assert.ok(initial.body.includes('same&lt;name&gt;') && !initial.body.includes('same<name>'), 'resource names must remain escaped alongside their notification controls');
  const domainTopic = [...initial.body.matchAll(/<select\b[^>]*data-notify-key="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)].find(match => match[1] === domainKey);
  assert.ok(domainTopic && domainTopic[2].includes('<option value="domains" selected>'), 'the per-resource topic selector must retain its saved destination');
  mutedKeys.add(domainKey);
  const muted = context.buildCloudflare(resources);
  assert.deepStrictEqual(bells(muted).filter(bell => bell.off), [{ key: domainKey, off: true, pressed: 'false' }], 'muting a domain must leave same-name zone and tunnel bells enabled');
  const renamed = context.buildCloudflare({ ...resources, zones: [...resources.zones].reverse().map(zone => ({ ...zone, name: 'renamed.example' })) });
  assert.deepStrictEqual(bells(renamed).map(bell => bell.key).sort(), [...expectedKeys].sort(), 'resource notification identities must survive renames and row reordering');
}

function testStaticRegressions() {
  const root = path.join(__dirname, '..');
  const windowsAgent = fs.readFileSync(path.join(root, 'agent', 'omnisight-agent.ps1'), 'utf8');
  const windowsInstaller = fs.readFileSync(path.join(root, 'agent', 'install-windows.ps1'), 'utf8');
  const windowsService = fs.readFileSync(path.join(root, 'agent', 'OmniSight.Agent.cs'), 'utf8');
  const linuxAgent = fs.readFileSync(path.join(root, 'agent', 'omnisight-agent.sh'), 'utf8');
  const agentStore = fs.readFileSync(path.join(root, 'src', 'agents.js'), 'utf8');
  const dashboard = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
  const agentsPage = fs.readFileSync(path.join(root, 'public', 'agents.html'), 'utf8');
  const docsPage = fs.readFileSync(path.join(root, 'public', 'docs.html'), 'utf8');
  const docsEnglish = fs.readFileSync(path.join(root, 'public', 'docs', 'en.txt'), 'utf8');
  const docsTurkish = fs.readFileSync(path.join(root, 'public', 'docs', 'tr.txt'), 'utf8');
  const settings = fs.readFileSync(path.join(root, 'public', 'settings.html'), 'utf8');
  const topology = fs.readFileSync(path.join(root, 'public', 'topology.html'), 'utf8');
  const i18n = fs.readFileSync(path.join(root, 'public', 'i18n.js'), 'utf8');
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const onboarding = fs.readFileSync(path.join(root, 'public', 'onboarding.html'), 'utf8');
  const configExample = fs.readFileSync(path.join(root, 'config.example.yaml'), 'utf8');
  const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const proxmoxCollector = fs.readFileSync(path.join(root, 'src', 'proxmox.js'), 'utf8');
  const vmwareCollector = fs.readFileSync(path.join(root, 'src', 'vmware.js'), 'utf8');
  const cloudflareCollector = fs.readFileSync(path.join(root, 'src', 'cloudflare.js'), 'utf8');
  const alertsModule = fs.readFileSync(path.join(root, 'src', 'alerts.js'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const ci = fs.readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
  const deploy = fs.readFileSync(path.join(root, '.github', 'workflows', 'deploy.yml'), 'utf8');
  const dockerIgnore = fs.readFileSync(path.join(root, '.dockerignore'), 'utf8');
  const docker = fs.readFileSync(path.join(root, 'src', 'docker.js'), 'utf8');
  const snmp = fs.readFileSync(path.join(root, 'src', 'snmp.js'), 'utf8');
  assert.ok(!windowsAgent.includes('Get-Counter') && !windowsService.includes('Get-Counter'), 'localized Windows counters must not return');
  assert.ok(windowsAgent.includes('Win32_PerfFormattedData_PerfDisk_PhysicalDisk') && windowsService.includes('Win32_PerfFormattedData_PerfDisk_PhysicalDisk'));
  assert.ok(windowsAgent.includes('SecurityProtocolType]::Tls12') && windowsInstaller.includes('SecurityProtocolType]::Tls12'));
  const windowsDownloadLines = [];
  for (const [name, source] of Object.entries({ Settings: settings, Server: server, README: readme })) {
    const lines = source.split(/\r?\n/).filter(line => /\biwr\b/.test(line));
    if (name !== 'README') assert.ok(lines.length >= 2, `${name} must include Windows installation and uninstall/migration commands`);
    windowsDownloadLines.push(...lines);
  }
  assert.ok(windowsDownloadLines.every(line => /psTLS12|WINDOWS_TLS12_BOOTSTRAP|SecurityProtocolType\]::Tls12/.test(line)), 'every generated Windows download must enable TLS 1.2 before iwr runs');
  assert.ok(windowsAgent.includes('Get-UpdateStatus') && linuxAgent.includes('updates_json'));
  assert.ok(proxmoxCollector.includes('/apt/update`).catch(() => null)') && proxmoxCollector.includes('updates: normalizeAptUpdates(aptUpdates)'), 'Proxmox API update failures must stay unknown without taking a node offline');
  assert.ok(agentStore.includes('updates: a.updates'), 'Proxmox agent nodes must expose their normalized host update report');
  assert.ok(linuxAgent.includes('output=$(LC_ALL=C apt list --upgradable'), 'APT must list every available update, including kept-back packages');
  assert.ok(!linuxAgent.includes('apt-get -s -o Debug::NoLocking=1 upgrade'), 'APT update counts must not omit kept-back packages');
  const aptCounter = linuxAgent.match(/count_apt_update_lines\(\) \{[\s\S]*?\r?\n\}/);
  assert.ok(aptCounter, 'APT update counter must be defined');
  if (process.platform !== 'win32') {
    const aptFixture = [
      'Listing...',
      'kubectl/kubernetes-xenial 1.34.0-1.1 amd64 [upgradable from: 1.33.0-1.1]',
      'kubelet/kubernetes-xenial 1.34.0-1.1 amd64 [upgradable from: 1.33.0-1.1]',
      '',
    ].join('\n');
    const count = execFileSync('bash', ['-c', `${aptCounter[0]}\ncount_apt_update_lines`], { input: aptFixture, encoding: 'utf8' }).trim();
    assert.strictEqual(count, '2', 'APT update counter must include kept-back packages');
  }
  const linuxAgentVersion = (linuxAgent.match(/^VERSION="([^"]+)"/m) || [])[1];
  const windowsAgentVersion = (windowsAgent.match(/^\$Version = "([^"]+)"/m) || [])[1];
  const windowsServiceVersion = (windowsService.match(/internal const string Version = "([^"]+)"/) || [])[1];
  assert.strictEqual(linuxAgentVersion, windowsAgentVersion, 'Linux and Windows agent versions must stay synchronized');
  assert.strictEqual(linuxAgentVersion, windowsServiceVersion, 'Linux and Windows service agent versions must stay synchronized');
  assert.strictEqual(linuxAgentVersion, '1.4.4', 'agents must advertise the reboot-status-safe 1.4.4 protocol');
  assert.ok(server.includes("const WINDOWS_SERVICE_AGENT_VERSION = '1.4.0'") && server.includes('versionCompare(agent.agentVersion, WINDOWS_SERVICE_AGENT_VERSION) < 0'), 'legacy Windows agents must receive a one-time service migration command instead of a remote update that can stop the scheduled task');
  assert.ok(windowsInstaller.includes('New-Service -Name $script:ServiceName') && windowsInstaller.includes('failureflag') && !windowsInstaller.includes('Register-ScheduledTask'), 'Windows installs must use Service Control Manager rather than a persistent scheduled task');
  assert.ok(windowsInstaller.includes('Repair-AgentDataAccess') && windowsInstaller.includes('Protect-AgentDataAcl') && windowsInstaller.lastIndexOf('    Protect-AgentDataAcl') < windowsInstaller.lastIndexOf('    Start-OmniSightService'), 'Windows agent ACL hardening must be recoverable and complete before the service starts writing logs');
  const takeownLines = windowsInstaller.split(/\r?\n/).filter(line => line.includes('takeown.exe'));
  assert.ok(takeownLines.length > 0 && takeownLines.every(line => !/\/(?:D|R)\b/i.test(line)), 'Windows ownership recovery must not use recursive takeown prompts or locale-specific Y/N answers');
  assert.ok(windowsInstaller.includes('Repair-AgentDataEntry') && windowsInstaller.includes('Repair-AgentDataEntry $child.FullName') && windowsInstaller.includes('agent.id.tmp') && windowsInstaller.includes('"/reset", "/T"') && !windowsInstaller.includes('"/inheritance:r", "/T"') && !windowsInstaller.includes('"/setowner"'), 'Windows migration must recover legacy ACL failures entry by entry, reset children to protected inherited access and replace the agent ID atomically');
  assert.ok(windowsAgent.includes('Invoke-WindowsServiceMigration') && windowsAgent.includes('$ReportedVersion = "1.3.4"') && windowsAgent.includes('legacy agent will continue'), 'legacy Windows agents must migrate automatically and retain a safe fallback');
  assert.ok(windowsService.includes('class OmniSightAgentService : ServiceBase') && windowsService.includes('protected override void OnStart') && windowsService.includes('protected override void OnStop'), 'the Windows agent must implement the Windows service lifecycle');
  assert.ok(windowsService.includes('--windows-update-probe') && windowsService.includes('new Thread(RefreshUpdateStatus)') && windowsService.includes('WaitForExit(UpdateProbeTimeoutSeconds * 1000)') && windowsService.includes('process.Kill()'), 'Windows Update discovery must run outside the report worker and terminate after a bounded wait');
  assert.ok(windowsService.includes('Microsoft.Update.SystemInfo') && windowsService.includes('Component Based Servicing\\RebootPending') && windowsService.includes('WindowsUpdate\\Auto Update\\RebootRequired') && !windowsService.includes('PendingFileRenameOperations'), 'Windows service reboot status must use authoritative servicing indicators and ignore unrelated pending file operations');
  assert.ok(windowsAgent.includes('Microsoft.Update.SystemInfo') && windowsAgent.includes('Component Based Servicing\\RebootPending') && windowsAgent.includes('WindowsUpdate\\Auto Update\\RebootRequired') && !windowsAgent.includes('PendingFileRenameOperations'), 'legacy Windows reboot status must use authoritative servicing indicators and ignore unrelated pending file operations');
  assert.ok(windowsService.includes('CreateWmiSearcher(') && windowsService.includes('searcher.Options.Timeout = TimeSpan.FromSeconds(WmiQueryTimeoutSeconds)') && windowsService.includes('private const int WmiQueryTimeoutSeconds = 3'), 'every native Windows WMI collector must have a bounded query timeout below the heartbeat deadline');
  assert.ok(windowsInstaller.includes('function Wait-OmniSightFreshReport') && windowsInstaller.lastIndexOf('Wait-OmniSightFreshReport $url $token $insecure $agentId $preflightPing') > windowsInstaller.lastIndexOf('  } finally {') && windowsInstaller.indexOf('Wait-OmniSightFreshReport $url $token $insecure $agentId $preflightPing') < windowsInstaller.indexOf('installed and started (id:'), 'Windows repair must verify a new dashboard report after the rollback boundary and before claiming success');
  assert.ok(windowsInstaller.includes('Stop-ScheduledTask -TaskName $script:TaskName') && windowsService.includes('class LegacyTaskCleanup') && windowsService.includes('/End /TN') && windowsService.includes('/Delete /TN'), 'a successful Windows service migration must stop and remove every running legacy scheduled-task instance');
  assert.ok(windowsService.includes('service start failed:') && windowsService.includes('OmniSightAgent-startup.log') && windowsInstaller.includes('Windows service installation failed:') && windowsInstaller.includes('Agent log:') && windowsInstaller.includes('Startup diagnostic:'), 'Windows service startup failures must include actionable primary and fallback diagnostics');
  assert.ok(windowsService.includes('ScheduleHelper("--update-helper"') && windowsService.includes('ScheduleHelper("--uninstall-helper"') && windowsService.includes('RunUninstall()'), 'the Windows service must update and uninstall through detached native helpers');
  assert.ok(windowsService.includes('output.StartsWith("uninstall scheduled"') && windowsService.includes('stopEvent.Set();'), 'the Windows service must stop reporting after acknowledging a scheduled uninstall');
  assert.ok(server.includes("app.get('/agent/OmniSight.Agent.cs'") && windowsInstaller.includes('/agent/OmniSight.Agent.cs'), 'the dashboard must distribute the Windows service source used by the installer');
  assert.ok(agentStore.includes("'agent_uninstall'") && server.includes("agents.queueCommand(id, 'agent_uninstall', 'self')"), 'remote uninstall must use one agent command');
  assert.ok(linuxAgent.includes('schedule_agent_uninstall()') && linuxAgent.includes('systemd-run --quiet --collect') && linuxAgent.includes('docker rm -f') && linuxAgent.includes("printf 'uninstall scheduled'"), 'Linux remote uninstall must schedule independent systemd and Docker cleanup');
  assert.ok(linuxAgent.includes('Docker Swarm agents must be removed with the stack or service command') && !linuxAgent.includes("docker service rm '$swarm_service'"), 'single-agent uninstall must never remove an entire Docker Swarm service');
  assert.ok(linuxAgent.includes('if [ "${uninstall_agent:-}" = "1" ]') && linuxAgent.includes('sleep 120'), 'the Linux agent must stop reporting while detached cleanup completes');
  assert.ok(windowsAgent.includes('function Start-AgentUninstall') && windowsAgent.includes('Register-ScheduledTask') && windowsAgent.includes('-NonInteractive'), 'legacy Windows agents must retain connection-independent scheduled cleanup during migration');
  assert.ok(windowsAgent.includes('if ($script:UninstallAfterCommand)') && windowsAgent.includes('Start-Sleep -Seconds 120'), 'the legacy Windows agent must stop reporting while detached cleanup completes');
  const uninstallEndpoint = server.slice(server.indexOf("app.post('/api/agent/uninstall'"), server.indexOf("app.post('/api/agent/token'"));
  assert.ok(uninstallEndpoint.includes("versionCompare(agent.agentVersion, REMOTE_AGENT_UNINSTALL_VERSION) < 0") && uninstallEndpoint.includes('if (!live?.online)'), 'remote uninstall must require a current online agent');
  assert.ok(uninstallEndpoint.indexOf("agents.queueCommand(id, 'agent_uninstall', 'self')") < uninstallEndpoint.indexOf('agents.retireAgent(agent.id)'), 'the dashboard record must be retired only after the agent schedules cleanup');
  assert.ok(agentStore.includes('UNINSTALL_REPORT_SUPPRESSION_MS') && agentStore.includes("throw new Error('agent uninstall is in progress')") && agentStore.includes('function retireAgent(id)'), 'a final Windows service report must not recreate a retired dashboard agent');
  assert.ok(agentStore.includes('waiter.delivered = true') && agentStore.includes('error.commandDelivered = waiter.delivered') && agentStore.includes('error.commandDeliveredAt = waiter.deliveredAt') && uninstallEndpoint.includes('agent.uninstall.delivery_unconfirmed'), 'a dropped result connection must still finish a delivered uninstall without leaving a stale dashboard record');
  assert.ok(uninstallEndpoint.includes('const current = agents.listAgents()') && uninstallEndpoint.includes('if (current?.online)') && uninstallEndpoint.includes('agent continued reporting after command delivery'), 'a final shutdown report may expire, but an agent that remains online after uninstall delivery must not be removed');
  for (const manager of ['dnf', 'yum', 'zypper', 'apk', 'pacman']) {
    assert.ok(linuxAgent.includes(`output=$(${manager}`), `${manager} update output must be captured before it is counted`);
    assert.ok(!linuxAgent.includes(`count=$(${manager}`), `${manager} failures must not be converted to zero updates by a pipeline`);
  }
  assert.ok(server.includes("synology: 'Synology'"), 'public status title must say Synology');
  assert.ok(server.includes("title: ciProviderTitle(config.cicd, ciPublic)") && server.includes("cicd: ciProviderTitle(config.cicd, data.cicd)"), 'public CI status rows and connecting fallbacks must use the provider-aware title');
  assert.ok(vmwareCollector.includes("client.call('RetrieveServiceContent'") && vmwareCollector.includes("client.call('CreateContainerView'") && vmwareCollector.includes("client.call('RetrievePropertiesEx'"), 'VMware collector must use the authenticated vSphere inventory flow');
  assert.ok(vmwareCollector.includes("'summary.config'") && vmwareCollector.includes("'summary.storage'") && !vmwareCollector.includes("'config.hardware'"), 'VMware VM inventory must collect compact configuration and storage summaries without downloading every virtual hardware device');
  assert.ok(vmwareCollector.includes('/<!DOCTYPE|<!ENTITY/i') && vmwareCollector.includes('maxResponseBytes'), 'VMware SOAP responses must reject unsafe XML and enforce a size limit');
  assert.ok(server.includes("require('./src/vmware')") && server.includes("['vmware',       enabled(config.vmware)"), 'production refresh must collect configured VMware endpoints');
  assert.ok(settings.includes('data-settings-section="vmware"') && settings.includes('function addVmwareInstance(data = {})') && settings.includes('cfg.vmware = {'), 'Settings must configure and persist ESXi/vCenter endpoints');
  assert.ok(dashboard.includes('function buildVmware(vmware)') && dashboard.includes('function showVmwareGuest(endpointKey, id)') && dashboard.includes('showVmwareGuest(${jsStr(endpointKey)},${jsStr(vm.id)})') && dashboard.includes('vmware:       () => buildVmware(data.vmware)') && dashboard.includes('vmwareHosts.map(host => host.cpuPercent)'), 'dashboard details, clickable VM dialogs and KPI selectors must consume VMware inventory');
  const vmwareOverviewSource = dashboard.slice(dashboard.indexOf('function buildVmware'), dashboard.indexOf('function buildKubernetes'));
  assert.ok(dashboard.includes('.vmware-head-main{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(min-content,1fr)') && vmwareOverviewSource.includes('<div class="pve-head-main vmware-head-main">'), 'wide VMware host summary cells must stay equal unless their content needs more room');
  const vmwareSummarySource = vmwareOverviewSource.slice(vmwareOverviewSource.indexOf('const sidebarSummary ='), vmwareOverviewSource.indexOf('const endpointHtml ='));
  assert.ok(vmwareSummarySource.includes('<div class="sb-csum pve-sb-csum">') && vmwareSummarySource.indexOf('Hosts</div>') < vmwareSummarySource.indexOf('Cores</div>') && vmwareSummarySource.indexOf('Cores</div>') < vmwareSummarySource.indexOf('RAM</div>') && vmwareSummarySource.indexOf('RAM</div>') < vmwareSummarySource.indexOf('VMs</div>'), 'VMware detail must use the Proxmox-style Hosts, Cores, RAM and VMs summary order');
  assert.ok(vmwareOverviewSource.includes("miniSparkline(hostHistory, 'cpu'") && vmwareOverviewSource.includes("miniSparkline(hostHistory, 'mem'") && vmwareOverviewSource.includes("histChart(hostHistory, 'cpu'") && vmwareOverviewSource.includes("histChart(hostHistory, 'mem'"), 'VMware hosts must show CPU and RAM history in summary and expanded charts');
  const vmwareHostHeader = vmwareOverviewSource.slice(vmwareOverviewSource.indexOf('<div class="node-hdr pve-node-hdr" onclick="toggleVmwareHost'), vmwareOverviewSource.indexOf('<div class="node-body', vmwareOverviewSource.indexOf('<div class="node-hdr pve-node-hdr" onclick="toggleVmwareHost')));
  assert.ok(vmwareHostHeader.includes('${bdg(hostBadgeClass, hostStateText)}') && vmwareOverviewSource.includes("const hostBadgeClass = instanceStale ? 'yellow' : !host.online") && vmwareOverviewSource.includes('detailSummary: sidebarSummary') && !vmwareOverviewSource.includes("detailBadge: ''") && vmwareOverviewSource.includes("detailMeta: ''"), 'VMware host and top summaries must restore their far-right health badges');
  assert.ok(vmwareOverviewSource.includes('const stale = !!vmware._stale;') && vmwareOverviewSource.includes("? 'stale data'") && vmwareOverviewSource.includes("const instanceStale = stale || !!instance._stale"), 'stale VMware inventory must be visibly degraded instead of remaining healthy');
  assert.ok(server.includes("if (key === 'vmware') return value?._stale === true") && server.includes('const vmwareStale = !!data.vmware?._stale;') && server.includes("const status = stale ? 'warn'"), 'stale VMware inventory must affect refresh backoff, alerts and public health');
  assert.ok(i18n.includes("'stale data':'güncel değil'"), 'stale VMware status must follow the selected language');
  assert.ok(vmwareOverviewSource.includes('class="vmware-datastore-grid"') && vmwareOverviewSource.includes('const datastoreCards = instanceDatastores.length') && vmwareOverviewSource.includes("datastore.name || 'Datastore'") && vmwareOverviewSource.includes('hideTitle: instanceDatastores.length === 1') && dashboard.includes('.vmware-datastore-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr))') && dashboard.includes('function capacityGaugeCard(title, percent, usedBytes, totalBytes, options = {})'), 'VMware datastores must reuse responsive side-by-side Ceph capacity gauges and suppress a redundant single-datastore card title');
  assert.ok(dashboard.includes('function toggleVmwareDatastores(instanceIndex, key)') && dashboard.includes('setOverride(`vmware:datastores:${key}`, open)') && vmwareOverviewSource.includes('panelOpenState(`vmware:datastores:${endpointKey}`, false)') && vmwareOverviewSource.includes('class="k8s-grp ceph-health-group vmware-datastore-group"') && vmwareOverviewSource.includes('onclick="toggleVmwareDatastores(${instanceIndex},${jsStr(endpointKey)})"'), 'VMware datastores must use a persistent Ceph-style expand and collapse group');
  const vmwareInstanceLayout = vmwareOverviewSource.slice(vmwareOverviewSource.indexOf('const instanceBody ='), vmwareOverviewSource.indexOf("if (instance.type === 'esxi')"));
  assert.ok(vmwareInstanceLayout.indexOf('<span>Datastores</span>') < vmwareInstanceLayout.indexOf('<span>Clusters</span>') && vmwareInstanceLayout.indexOf('<span>Clusters</span>') < vmwareInstanceLayout.indexOf('${hostRows') && !vmwareInstanceLayout.includes('<span>ESXi hosts</span>'), 'VMware detail must show datastores first, optional clusters second and host rows last without a redundant ESXi host count heading');
  assert.ok(vmwareOverviewSource.includes("if (instance.type === 'esxi') return `<section class=\"prom-instance vmware-standalone-instance\" data-morph-key=\"vmware-endpoint:${escAttr(endpointKey)}\">") && vmwareOverviewSource.includes('<div class="prom-instance-body open" id="vmware-body-${instanceIndex}">${instanceBody}</div>'), 'standalone ESXi details must omit the duplicate endpoint row while retaining datastore and host controls under a stable endpoint morph key');
  assert.ok(vmwareOverviewSource.includes("badgeHtml: datastoreWarn ? bdg(datastoreBadgeClass, datastore.accessible === false ? 'inaccessible' : 'attention') : ''") && !vmwareOverviewSource.includes("datastore.accessible === false ? 'inaccessible' : 'online'"), 'healthy VMware datastore gauges must not repeat an online badge');
  assert.ok(server.includes("const vmwareHistory = loadHistoryMap('vmware-history'") && server.includes("key === 'vmware' ? preservePlatformOnTransient(key, mergeVmwareHistory(next))"), 'VMware host history must persist across refreshes and restarts');
  const activityLineCssStart = dashboard.indexOf('#activity-line{');
  const activityLineCssEnd = dashboard.indexOf('}', activityLineCssStart);
  const activityLineCss = activityLineCssStart >= 0 && activityLineCssEnd > activityLineCssStart
    ? dashboard.slice(activityLineCssStart, activityLineCssEnd + 1)
    : '';
  assert.ok(dashboard.includes('<div id="activity-line" aria-hidden="true"></div>') && activityLineCss.includes('position:fixed') && activityLineCss.includes('height:2px') && activityLineCss.includes('pointer-events:none'), 'the top activity line must remain a decorative fixed 2px overlay with no layout or pointer impact');
  assert.ok(dashboard.includes('#activity-line.is-active') && dashboard.includes('#activity-line.is-done') && dashboard.includes('#activity-line.is-offline') && dashboard.includes('#activity-line.is-error'), 'the activity line must retain distinct refresh, completion, offline and error states');
  assert.ok(!dashboard.includes('id="pbtn"') && !dashboard.includes('#pbtn') && !dashboard.includes('onclick="togglePause()"') && !dashboard.includes('function togglePause(') && !dashboard.includes('let paused = false;'), 'the removed Pause control must not leave markup, CSS or refresh gating state behind');
  const statusStreamEventSource = dashboard.slice(dashboard.indexOf('async function handleStatusStreamEvent'), dashboard.indexOf('function connectStatusStream'));
  assert.ok(statusStreamEventSource.includes("msg.type === 'refreshing'") && statusStreamEventSource.includes("activityLineStart('collector')"), 'collector-start stream events must start the activity line');
  assert.ok(statusStreamEventSource.includes("msg.type === 'hello'") && statusStreamEventSource.includes("msg.refreshing === true") && statusStreamEventSource.includes("activityLineComplete('collector')"), 'stream reconnect hello events must restore or clear collector activity');
  assert.ok(statusStreamEventSource.includes("msg.type === 'updated'") && statusStreamEventSource.includes("activityLineComplete('collector')"), 'collector completion events must finish the activity line');
  assert.ok(statusStreamEventSource.includes('queuedStatusStreamEvents.push(queuedData)') && statusStreamEventSource.includes('queuedStatusStreamEvents.length > 12') && statusStreamEventSource.includes('queuedStatusStreamEvents.splice(0)') && statusStreamEventSource.includes('queued.forEach(data => handleStatusStreamEvent({ data, replayed:true }))'), 'busy status fetches must keep a bounded ordered queue so later notifications cannot overwrite an updated event');
  assert.ok(statusStreamEventSource.includes("activityLineStart('stream')") && statusStreamEventSource.includes("activityLineComplete('stream')") && statusStreamEventSource.includes("activityLineFail('stream', 'collector')"), 'the follow-up status fetch must preserve and settle overlapping collector activity');
  assert.ok(!/msg\.refreshing[^\n]*return/.test(statusStreamEventSource), 'updated and notification events must still fetch when their payload carries refreshing:true');
  const manualRefreshSource = dashboard.slice(dashboard.indexOf('async function doRefresh'), dashboard.indexOf('let initialRouteApplied'));
  assert.ok(manualRefreshSource.includes("activityLineStart('manual')") && manualRefreshSource.includes("activityLineComplete('manual')") && manualRefreshSource.includes("activityLineFail('manual')") && manualRefreshSource.includes('if(activityCancelled) activityLineReset()'), 'manual refresh must drive success, error and quiet navigation-cancel states without restoring Pause');
  const statusStreamConnectSource = dashboard.slice(dashboard.indexOf('function connectStatusStream'), dashboard.indexOf('function scheduleRefresh'));
  assert.ok(statusStreamConnectSource.includes('if(statusStream !== stream) return') && statusStreamConnectSource.includes('activityLineSetOffline(false)') && statusStreamConnectSource.includes('activityLineSetOffline(true)'), 'guarded SSE reconnect and error callbacks must drive the offline line state without reviving a closed stream');
  const closeStatusStreamSource = dashboard.slice(dashboard.indexOf('function closeStatusStream'), dashboard.indexOf("document.addEventListener('visibilitychange'"));
  assert.ok(closeStatusStreamSource.includes('queuedStatusStreamEvents.length = 0') && closeStatusStreamSource.includes('activityLineReset()'), 'closing a status stream must clear queued events and every activity-line state');
  assert.ok(server.indexOf("broadcastStatusEvent('refreshing')") > server.indexOf('if (!taskFns.length)'), 'refresh activity must only be broadcast when collector tasks actually run');
  const refreshFinalizeSource = server.slice(server.indexOf('const finalize = () => {'), server.indexOf('if (!taskFns.length)', server.indexOf('const finalize = () => {')));
  assert.ok(server.includes('base.notifyRevision = notifyRevision') && server.includes('notifyRevision = Math.max(Date.now(), notifyRevision + 1)') && server.includes("broadcastStatusEvent('notification')") && server.includes('else if (enabled === true) notifyDisabled.delete(cleanKey);') && refreshFinalizeSource.includes('assignStatic(base);'), 'notification changes made during a refresh must update the runtime snapshot, preserve topic-only bell state, invalidate cached views and notify connected dashboards');
  assert.match(server, /type: 'hello',\r?\n\s+timestamp: cache\.data\?\.timestamp \|\| new Date\(\)\.toISOString\(\),\r?\n\s+notifyRevision,/, 'status stream reconnects must advertise the latest notification revision');
  assert.ok(dashboard.includes('pendingNotifyEnabled') && dashboard.includes('applyNotifySnapshot(data.notifyDisabled, data.notifyTopics, data.notifyRevision)') && dashboard.includes('deferDetailRenderForPointer(detail, id)') && dashboard.includes('queuedStatusStreamEvents.push(queuedData)'), 'in-flight refreshes must preserve pending bell choices, the native click target and queued notification events');
  assert.ok(topology.includes('vmware-endpoint:') && topology.includes('vmware-cluster:') && topology.includes('vmware-host:') && topology.includes('vmware-guest:'), 'topology must map vCenter endpoints, clusters, ESXi hosts and VMs');
  assert.ok(onboarding.includes('<option value="vmware">VMware ESXi / vCenter</option>') && server.includes("type === 'vmware' && url && input.username && input.password"), 'first-run onboarding must accept a VMware endpoint');
  assert.ok(configExample.includes('vmware:') && readme.includes('**VMware ESXi / vCenter**') && docsEnglish.includes('### VMware ESXi / vCenter') && docsTurkish.includes('### VMware ESXi / vCenter'), 'VMware configuration and operation must be documented in both languages');
  assert.ok(i18n.includes("'VMware endpoints':'VMware endpoint’leri'") && packageJson.description.includes('VMware ESXi/vCenter'), 'VMware UI strings and package metadata must identify the platform');
  assert.ok(dashboard.includes('/api/status/history?points='));
  assert.ok(!dashboard.includes("const clusterLabel = /^https?:\\/\\//i"), 'Proxmox node subtitle must not include cluster metadata');
  assert.ok(dashboard.includes("replace(/:8006\\/?$/i, '')"), 'Proxmox host summaries must hide the default 8006 port');
  assert.ok(dashboard.includes('min-width:140px;display:grid;grid-template-columns:max-content minmax(32px,1fr)'), 'header history charts must begin immediately after their metric text');
  assert.ok(dashboard.includes("pveHeadStat('Bandwidth'"), 'Proxmox bandwidth label must not use an unclear abbreviation');
  assert.ok(dashboard.includes('title="${escAttr(`${label}: ${value}`)}"'), 'header metrics must expose their complete value as a tooltip');
  assert.ok(dashboard.includes("os_app_update_footer_v3") && dashboard.includes("cache:'no-store'"), 'app update check must bypass stale browser responses');
  assert.ok(!dashboard.includes("cachedUpdate || fetch('/api/update-check'"), 'cached app version must not replace the GitHub update request');
  assert.ok(dashboard.includes('@container (max-width:300px)') && dashboard.includes('-webkit-line-clamp:2'), 'overview titles must adapt to narrow cards');
  assert.ok(dashboard.includes('@container (min-width:301px)') && dashboard.includes('.overview-title{display:block;white-space:nowrap'), 'normal-width overview titles must stay on one line so alert badges cannot make one card taller');
  assert.ok(dashboard.includes('.overview-card[data-id="windows"] .overview-card-h>.overview-heading>.badge{width:64px') && dashboard.includes('white-space:normal;line-height:1.08;text-align:center') && dashboard.includes('.overview-card[data-id="windows"] .overview-title{overflow:visible;text-overflow:clip}'), 'Windows overview must preserve its full title and wrap reboot-required into the badge');
  assert.ok(dashboard.includes('.shell .sb-card.sb-badge-priority .sb-badge-wrap>.badge{width:var(--sb-badge-width)') && dashboard.includes('overflow-wrap:normal;word-break:normal;line-height:1.08;text-align:center;font-size:11px'), 'all sidebar platform badges must support readable word wrapping');
  assert.ok(dashboard.includes('function syncSidebarBadgeWrapping()') && dashboard.includes('title.scrollWidth - title.clientWidth') && dashboard.includes('const minimumWidth = sidebarBadgeMinimumWidth(badge)') && dashboard.includes('naturalWidth - titleOverflow - 2'), 'sidebar badges must give space to the complete platform title before allowing the title to truncate');
  assert.ok(!dashboard.includes('.shell.rail-narrow .sb-card[data-id="windows"] .sb-badge-wrap>.badge'), 'sidebar badge wrapping must not be limited to Windows or Linux');
  assert.ok(dashboard.includes('function overviewMetaHtml(meta)'), 'overview metadata must be rendered as separate metrics');
  assert.ok(dashboard.includes('.overview-meta-part+.overview-meta-part::before'), 'wide overview metadata must keep its separator');
  assert.ok(dashboard.includes('.overview-meta{flex-direction:column;align-items:flex-start'), 'narrow overview metadata must wrap each metric onto its own line');
  assert.ok(dashboard.includes('.overview-card .sb-csum{display:flex;flex-wrap:nowrap'), 'overview summary metrics must remain on one row');
  assert.ok(dashboard.includes('flex:1 1 max-content'), 'overview summary widths must adapt to their content');
  assert.ok(dashboard.includes('function overviewGaugeSegments(raw)') && dashboard.includes('const count = 30') && dashboard.includes('const innerRadius = 70') && dashboard.includes('const outerRadius = 80') && dashboard.includes('M8.12 104.55 A87 87 0 1 1 181.88 104.55'), 'overview gauge outer arc must extend slightly below the tick endpoints while retaining a constant radial gap');
  assert.ok(dashboard.includes('.ov-gauge-center{position:absolute;left:50%;top:calc(61% + 5px)'), 'overview gauge values must sit five pixels lower inside the ring');
  assert.ok(dashboard.includes('.ov-gauge{position:relative;width:100%;height:118px') && dashboard.includes('overflow:hidden;transform:translateY(-3px)'), 'the complete overview gauge must sit slightly higher without changing its internal alignment');
  assert.ok(dashboard.includes('transform:translateY(8px) scale(1.15);transform-origin:center bottom'), 'overview CPU and RAM gauge rings must retain the original width and height');
  assert.ok(dashboard.includes('function overviewPercentHistory') && dashboard.includes('class="ov-gauge-trend"'), 'overview CPU and RAM gauges must use real metric history for their trend line');
  assert.ok(dashboard.includes("function overviewKpiHostOptions(platform, data, metric = '')") && dashboard.includes('window.setOverviewKpiTarget = function(metric, platform, host = \'all\')'), 'CPU, RAM, Disk I/O and Bandwidth KPIs must expose an atomic platform-and-host selector');
  assert.ok(dashboard.includes('function drawOverviewKpiCascadeSelect(metric, current, currentHost, options, data)') && dashboard.includes('overviewKpiHostOptions(option.id, data, metric)') && dashboard.includes('class="os-sel-submenu"') && dashboard.includes('openOverviewKpiSubmenu(this,event)'), 'all KPI host choices must open as a right-side cascading submenu');
  assert.ok(dashboard.includes('function captureOverviewKpiMenuState(detail)') && dashboard.includes('restoreOverviewKpiMenuState(detail, openKpiMenus)') && dashboard.includes('data-platform="${escAttr(option.id)}"'), 'open KPI cascading menus must survive dashboard data refreshes');
  assert.ok(!dashboard.includes('drawOverviewKpiHostSelect') && !dashboard.includes('overview-kpi-host-select'), 'KPIs must not render a second standalone host dropdown');
  assert.ok(dashboard.includes("label:trText('All hosts')") && dashboard.includes("overviewPercentHistory(data, platform, metric, selectedHost?.id || 'all')"), 'CPU and RAM host selection must filter both the current KPI value and its history');
  assert.ok(dashboard.includes('disk: sources.disk?.[platform]?.[index]') && dashboard.includes('bandwidth: sources.bandwidth?.[platform]?.[index]') && dashboard.includes('const metricHosts = metric ? hosts.filter(host => hasNum(host?.[metric])) : hosts'), 'rate KPI host menus must include only devices reporting the selected metric');
  assert.ok(dashboard.includes("const supportsHostSelection = ['cpu','mem','disk','bandwidth'].includes(metric)") && dashboard.includes("const hostOptions = ['cpu','mem','disk','bandwidth'].includes(metric) ? overviewKpiHostOptions(current, data, metric) : []"), 'all four overview KPIs must retain device selection during initial and incremental renders');
  assert.ok(dashboard.includes("function overviewRateHistory(data, platform, metric, host = 'all')") && dashboard.includes('const rateRows = selectedHost ? { [platform]: [selectedHost.row] } : sources.rateRows') && dashboard.includes('const metricValues = selectedHost ? [selectedHost.disk]') && dashboard.includes('const metricValues = selectedHost ? [selectedHost.bandwidth]'), 'Disk I/O and Bandwidth device selection must filter both current values and history');
  assert.ok(dashboard.includes("{ areaChart:true, zeroBaseline:true, maxPoints:90 }") && dashboard.includes("const areaChart = opts?.areaChart === true") && dashboard.includes('fill-opacity=".16"') && !dashboard.includes('mini-hist-grid'), 'overview Disk I/O and Bandwidth charts must use a grid-free zero-baseline area history style');
  assert.ok(dashboard.includes('overviewKpiHosts: overviewKpiHosts || {}') && server.includes('ui.overviewKpiHosts = cleanStringMap(') && server.includes("'cpu','mem','memory','disk','bandwidth'"), 'KPI host filters and the RAM metric key must survive preference persistence');
  assert.ok(dashboard.includes('overviewResponsiveLayoutKey') && dashboard.includes('stableOverviewIds'), 'responsive resizing must preserve the dashboard card order');
  assert.ok(dashboard.includes('function bindDetailSystemDragging(detail)') && dashboard.includes("header.classList.toggle('detail-system-draggable', canDrag)") && dashboard.includes('moveDraggedDetailSystem(detailSystemDrag.detail'), 'collapsed detail systems must support pointer-based drag-and-drop ordering');
  assert.ok(!dashboard.includes('detail-order-btn') && !dashboard.includes('detail-order-controls'), 'platform detail ordering must not render separate up/down buttons');
  assert.ok(dashboard.includes("localStorage.setItem('os_detail_system_order'") && server.includes('ui.detailSystemOrder = cleanStringArrayMap('), 'detail system order must persist locally and on the server');
  assert.ok(dashboard.includes('sidebarPanelOrder = mergeUiOrder(sidebarPanelOrder, order)') && dashboard.includes('dashboardPanelOrder = mergeUiOrder(dashboardPanelOrder, order)'), 'sidebar and dashboard ordering must retain systems that are temporarily absent');
  assert.ok(dashboard.split("panel.sbMeta !== undefined ? panel.sbMeta : (panel.meta || '')").length - 1 === 2 && dashboard.includes("if(item?.id === 'linux' || item?.id === 'windows')") && dashboard.includes('if(total > 0) return `${online}/${total} online`;'), 'Linux and Windows sidebar metadata must remain online across full and embedded pages');
  assert.ok(dashboard.includes('function readLocalRailWidthPref()') && dashboard.includes('const localRailWidth = readLocalRailWidthPref()') && dashboard.includes('if(localRailWidth) railWidthPref = localRailWidth') && dashboard.includes("localStorage.setItem('os_rail_width', String(railWidthPref))"), 'a locally saved sidebar width must remain authoritative across navigation and monitored-system changes');
  assert.ok(dashboard.includes('if(!window._railResizing)') && dashboard.includes('window._railResizing = true') && dashboard.includes('window._railResizing = false'), 'status refreshes must not resize the sidebar during an active drag');
  assert.ok(dashboard.includes("window.addEventListener('pointermove', move, { capture:true, passive:false })") && dashboard.includes("window.removeEventListener('pointermove', move, true)"), 'sidebar resizing must keep tracking the pointer when it leaves the narrow resize handle');
  const embeddedPollSource = dashboard.slice(dashboard.indexOf('async function pollOnce()'), dashboard.indexOf('let statusStream = null'));
  const embeddedPollStart = embeddedPollSource.indexOf("activityLineStart('poll')");
  const embeddedPollEntry = embeddedPollSource.slice(0, embeddedPollStart);
  assert.ok(embeddedPollStart > 0 && !embeddedPollEntry.includes('embedOpen') && dashboard.includes('SHELL_SUMMARY_INTERVAL') && dashboard.includes('scheduleShellSummarySync(80)'), 'embedded pages must enter polling so their sidebar health summary stays refreshed');
  assert.ok(server.includes("badge: failedSvcs > 0 ? `${failedSvcs} services failed`") && server.includes('badge: s.badge ||') && dashboard.includes('if(item?.badge)') && dashboard.includes('txt:String(item.badge)'), 'embedded pages must preserve detailed Linux and Windows failure, reboot and update badges');
  assert.ok(dashboard.includes("e.data?.type === 'omnisight-status-changed'") && settings.includes("type: 'omnisight-status-changed'"), 'settings status and agent changes must immediately notify the parent sidebar');
  assert.ok(dashboard.includes('const activeIds = new Set([...present, ...configuredIds])') && dashboard.includes('if(ALL_IDS.includes(id) && !activeIds.has(id)) delete panels[id]'), 'summary refreshes must remove platforms that no longer have configured systems');
  const orderHelperStart = dashboard.indexOf('function validUiPlatform');
  const orderHelperEnd = dashboard.indexOf('function compactUiPreferences', orderHelperStart);
  const orderContext = {};
  vm.runInNewContext(`const ALL_IDS = ${JSON.stringify(['proxmox','vmware','kubernetes','linux','windows','synology','mikrotik','unifi','snmp','healthchecks','uptimekuma','checks','prometheus','docker','dockhand','firewall','truenas','qnap','ugreen','pbs','cloudflare','cicd','veeam','portainer','database'])};\n${dashboard.slice(orderHelperStart, orderHelperEnd)}\nglobalThis.mergeUiOrder = mergeUiOrder;`, orderContext);
  assert.strictEqual(JSON.stringify(orderContext.mergeUiOrder(['proxmox','kubernetes','linux','docker'], ['docker','proxmox','linux'])), JSON.stringify(['docker','kubernetes','proxmox','linux']), 'temporarily absent sidebar platforms must keep their saved slot during a visible reorder');
  const activeOrderStart = dashboard.indexOf('function orderIds(ids, order)');
  const activeOrderEnd = dashboard.indexOf('let activeSidebarPanelOrder', activeOrderStart);
  const activeOrderContext = {};
  vm.runInNewContext(`const ALL_IDS = ${JSON.stringify(['proxmox','vmware','kubernetes','linux','windows','synology','mikrotik','unifi','snmp','healthchecks','uptimekuma','checks','prometheus','docker','dockhand','firewall','truenas','qnap','ugreen','pbs','cloudflare','cicd','veeam','portainer','database'])};\n${dashboard.slice(orderHelperStart, orderHelperEnd)}\n${dashboard.slice(activeOrderStart, activeOrderEnd)}\nglobalThis.reconcileActiveUiOrder = reconcileActiveUiOrder;`, activeOrderContext);
  const originalActiveOrder = ['kubernetes','linux','docker','checks'];
  const afterRemoval = activeOrderContext.reconcileActiveUiOrder(originalActiveOrder, ['kubernetes','linux','docker'], ['kubernetes','linux','docker']);
  assert.strictEqual(JSON.stringify(afterRemoval), JSON.stringify(['kubernetes','linux','docker']), 'removing a platform must leave every surviving dashboard card in place');
  const afterReAdd = activeOrderContext.reconcileActiveUiOrder(afterRemoval, ['proxmox','kubernetes','linux','docker'], originalActiveOrder);
  assert.strictEqual(JSON.stringify(afterReAdd), JSON.stringify(['kubernetes','linux','docker','proxmox']), 'a genuinely new platform must be appended without moving the saved dashboard cards');
  const restoredPlatform = activeOrderContext.reconcileActiveUiOrder(['kubernetes','docker','checks'], originalActiveOrder, originalActiveOrder);
  assert.strictEqual(JSON.stringify(restoredPlatform), JSON.stringify(originalActiveOrder), 'a temporarily missing platform must return to its saved dashboard slot');
  const coldAdd = activeOrderContext.reconcileActiveUiOrder(['linux','docker'], ['proxmox','linux','docker'], ['linux','docker','proxmox']);
  assert.strictEqual(JSON.stringify(coldAdd), JSON.stringify(['linux','docker','proxmox']), 'the configured-id startup baseline must append a platform that is absent from the saved order');
  const masonryAppendStart = dashboard.indexOf('function appendOverviewIdsAtBottom');
  const masonryAppendEnd = dashboard.indexOf('function normalizeOverviewColumns', masonryAppendStart);
  const masonryContext = {};
  vm.runInNewContext(`${dashboard.slice(masonryAppendStart, masonryAppendEnd)}\nglobalThis.appendOverviewIdsAtBottom = appendOverviewIdsAtBottom;`, masonryContext);
  const existingColumns = [['kubernetes','windows'], ['linux']];
  const cards = [
    { dataset:{ id:'kubernetes' }, offsetHeight:210 },
    { dataset:{ id:'windows' }, offsetHeight:170 },
    { dataset:{ id:'linux' }, offsetHeight:240 },
    { dataset:{ id:'proxmox' }, offsetHeight:300 },
  ];
  const withNewPlatform = masonryContext.appendOverviewIdsAtBottom(existingColumns.map(col => [...col]), ['proxmox'], cards);
  assert.strictEqual(JSON.stringify(withNewPlatform), JSON.stringify([['kubernetes','windows','proxmox'],['linux']]), 'a new dashboard card must be placed below the lowest existing column without moving survivor cards');
  const normalizeStart = dashboard.indexOf('function normalizeOverviewColumns');
  const normalizeEnd = dashboard.indexOf('function layoutOverviewMasonry', normalizeStart);
  const normalizeContext = {};
  vm.runInNewContext(`${dashboard.slice(masonryAppendStart, masonryAppendEnd)}\nfunction stableOverviewIds(ids){ return ids; }\nfunction getOverviewLayout(){ return [['linux','docker'],[]]; }\n${dashboard.slice(normalizeStart, normalizeEnd)}\nglobalThis.result = normalizeOverviewColumns(['linux','docker'], 2, [{dataset:{id:'linux'},offsetHeight:200},{dataset:{id:'docker'},offsetHeight:180}]);`, normalizeContext);
  assert.strictEqual(JSON.stringify(normalizeContext.result), JSON.stringify([['linux','docker'],[]]), 'platform membership changes must preserve a temporarily sparse survivor layout instead of rebalancing it');
  const restoredLayoutContext = {};
  vm.runInNewContext(`${dashboard.slice(masonryAppendStart, masonryAppendEnd)}\nfunction stableOverviewIds(ids){ return ids; }\nfunction getOverviewLayout(){ return [['linux','proxmox'],['docker']]; }\n${dashboard.slice(normalizeStart, normalizeEnd)}\nglobalThis.result = normalizeOverviewColumns(['linux','docker','proxmox'], 2, [{dataset:{id:'linux'},offsetHeight:200},{dataset:{id:'docker'},offsetHeight:180},{dataset:{id:'proxmox'},offsetHeight:220}]);`, restoredLayoutContext);
  assert.strictEqual(JSON.stringify(restoredLayoutContext.result), JSON.stringify([['linux','proxmox'],['docker']]), 'a temporarily absent platform must return to its saved dashboard column and slot');
  const orderedDashboardSource = dashboard.slice(dashboard.indexOf('function orderedDashboardIds'), dashboard.indexOf('\n(function(){', dashboard.indexOf('function orderedDashboardIds')));
  assert.ok(!orderedDashboardSource.includes('forgetOverviewLayoutSlots') && !orderedDashboardSource.includes('persistAutomaticPanelOrder'), 'runtime platform recovery must not erase or rewrite the manually saved dashboard layout');
  assert.ok(server.includes('function hasConfiguredCiCd(') && server.includes('enabled(config.cicd) && hasConfiguredCiCd(config.cicd)') && server.includes('en(config.cicd) && hasConfiguredCiCd(config.cicd)'), 'CI/CD must stay out of runtime and dashboard data until at least one project or account is configured');
  assert.ok(dashboard.includes('syncOverviewCanonicalOrder(ids)'), 'dashboard renders must keep the current canonical order synchronized without mutating saved layout slots');
  assert.ok(!dashboard.includes('currentDegenerate') && !dashboard.includes('normalizeOverviewColumns.repaired'), 'responsive observers must accept sparse survivor columns without repeatedly rebuilding or rebalancing them');
  assert.ok(i18n.includes("'All hosts':'Tüm hostlar'") && !i18n.includes("'Move up':'Yukarı taşı'") && !i18n.includes("'Move down':'Aşağı taşı'"), 'host filters must stay translated and removed ordering buttons must not leave dead labels');
  const proxmoxOverviewSource = dashboard.slice(dashboard.indexOf('function buildProxmox'), dashboard.indexOf('function buildLinux'));
  const proxmoxGuestDiskSource = dashboard.slice(dashboard.indexOf('function pveGuestDiskPresentation'), dashboard.indexOf('function buildProxmox'));
  assert.ok(!proxmoxOverviewSource.includes('<div class="sb-csum-lbl">Ceph</div>'), 'Proxmox overview must not repeat the Ceph header badge in its summary metrics');
  assert.ok(proxmoxOverviewSource.includes('cephBad') && proxmoxOverviewSource.includes('Ceph ${ceph.health'), 'Proxmox overview must retain its Ceph header badge');
  assert.ok(proxmoxOverviewSource.includes('<div class="pve-head-main proxmox-head-main">') && dashboard.includes('.proxmox-head-main{flex-wrap:nowrap}') && dashboard.includes('.proxmox-head-main .pve-head-stat.has-spark{min-width:0}'), 'wide Proxmox node summaries must keep all metrics on one row');
  assert.ok(!proxmoxOverviewSource.includes("pveHeadStat('Updates'") && !proxmoxOverviewSource.includes("pveHeadStat('Reboot'"), 'Proxmox update attention must reuse the far-right badge instead of adding a header metric that can wrap');
  assert.ok(proxmoxOverviewSource.includes("<div class=\"pve-head-sub\">${node.online ? 'online' : 'offline'}</div>"), 'Proxmox node subtitle must show only its online state');
  assert.ok(proxmoxOverviewSource.includes('sbMeta: `${online}/${total} hosts · ${vmRunning}/${allVms.length} VMs`'), 'Proxmox sidebar metadata must show host and VM availability like VMware');
  assert.ok(proxmoxOverviewSource.includes("miniSparkline(v.history, 'cpu', cpu") && proxmoxOverviewSource.includes("miniSparkline(v.history, 'mem', ram") && proxmoxOverviewSource.includes('{ maxPoints: 80 }'), 'Proxmox VM and LXC rows must render bounded CPU and RAM history sparklines');
  assert.ok(proxmoxGuestDiskSource.includes("const guestDisk = guest.guestDisk") && proxmoxGuestDiskSource.includes("guest.type === 'vm' && guestUsed != null") && proxmoxGuestDiskSource.includes("guest.type === 'lxc' && guest.running") && proxmoxGuestDiskSource.includes("return { label: 'Provisioned'"), 'Proxmox rows must prefer QGA guest usage for QEMU, retain LXC usage, and label unavailable usage as provisioned capacity');
  assert.ok(proxmoxOverviewSource.indexOf('LXC Containers') < proxmoxOverviewSource.indexOf('SMART Health') && proxmoxOverviewSource.indexOf('SMART Health') < proxmoxOverviewSource.indexOf('Storages'), 'Proxmox SMART health must appear below LXC containers and above storages');
  assert.ok(server.includes('const PROXMOX_GUEST_HISTORY_MAX = 80') && server.includes('const PROXMOX_GUEST_HISTORY_MS = 20 * 60 * 1000') && server.includes("loadHistoryMap('proxmox-guest-history'") && server.includes("scheduleSaveHistoryMap('proxmox-guest-history'") && server.includes('mergeProxmoxGuestHistory(preserveProxmoxOnTransient(next))'), 'Proxmox guest history must be bounded, persisted, and shared by API and agent collection paths');
  assert.ok(server.includes("const type = guest.type === 'lxc' ? 'lxc' : 'vm'") && server.includes('node.clusterUrl || node.clusterKey || node.clusterName') && !server.includes('return `${source}|${host}|${type}|'), 'Proxmox guest history identity must survive host migration while separating VM and LXC ids');
  assert.ok(server.includes('node.vms.map(({ history, ...guest }) => guest)'), 'runtime snapshots must not duplicate separately persisted Proxmox guest histories');
  assert.ok(server.includes('_historyMaxPoints: PROXMOX_GUEST_HISTORY_MAX') && dashboard.includes('next._historyMaxPoints || prev._historyMaxPoints') && dashboard.includes('target._historyMaxPoints || payload._historyMaxPoints'), 'browser history merges must preserve the 80-point Proxmox guest cap');
  assert.ok(server.includes('const PROXMOX_GUEST_DISK_STALE_MS = 30 * 60 * 1000') && server.includes('previousGuests.get(key)?.guestDisk') && server.includes('guestDisk: { ...previousDisk, stale: true }'), 'a transient QGA miss must retain the recent guest disk value across refreshes and restarts');
  assert.ok(server.includes('writeRuntimeSnapshotNow(cache.data || runtimeSnapshotPending)'), 'shutdown must persist the newest live runtime data instead of an older queued snapshot');
  const proxmoxHostHeader = proxmoxOverviewSource.slice(proxmoxOverviewSource.indexOf('<div class="node-hdr pve-node-hdr" onclick="toggleNode'), proxmoxOverviewSource.indexOf('<div class="node-body', proxmoxOverviewSource.indexOf('<div class="node-hdr pve-node-hdr" onclick="toggleNode')));
  assert.ok(proxmoxOverviewSource.includes('const nodeStatus = !node.online') && proxmoxOverviewSource.includes("label: 'reboot required'") && proxmoxOverviewSource.includes('label: `${nodeUpdateCount} updates`') && proxmoxHostHeader.includes('${bdg(nodeStatus.cls, nodeStatus.label)}') && proxmoxOverviewSource.includes('nodeUpdateAttention ? `<div class="pve-update-notice" data-morph-key="pve-updates:${escAttr(nodeKey)}"') && proxmoxOverviewSource.includes("rebootCount ? `${rebootCount} reboot required` : updateCount ? `${updateCount} updates`") && proxmoxOverviewSource.includes("detailSummary: relabelDetailSummary(sbSummaryHtml, 'Nodes', 'Hosts')") && !proxmoxOverviewSource.includes("detailBadge: ''") && proxmoxOverviewSource.includes("detailMeta: ''"), 'Proxmox host and top summaries must preserve their far-right health badge and prioritize reboot or update attention without wrapping');
  assert.ok(server.includes('const updateCount = activeNodes.reduce') && server.includes('badge: quorumLost.length > 0') && settings.includes('Proxmox node reports pending operating system updates'), 'embedded summaries and alert help must include Proxmox update attention');
  assert.ok(proxmoxOverviewSource.includes('pve-cluster-status') && proxmoxOverviewSource.includes('clusterQuorumLost') && proxmoxOverviewSource.includes('Cluster quorum lost'), 'Proxmox details must show detected cluster membership and surface quorum loss');
  assert.ok(proxmoxOverviewSource.includes('body: cephHtml + clusterHtml + nodesHtml'), 'Proxmox details must be ordered Ceph health, cluster, then hosts');
  assert.ok(topology.includes('proxmox-cluster:') && topology.includes('clusterNodeIds.set(clusterName, clusterId)') && topology.includes("clusterNodeIds.get(n.clusterName || '')"), 'Proxmox topology must group hosts under their detected cluster');
  assert.ok(topology.includes("['platform','cluster','host','guest'].includes(node.kind)") && topology.includes("['platform','cluster','host','guest'].includes(n.kind)") && topology.includes("kind === 'cluster' ? 'Cluster'"), 'automatically discovered cluster nodes must be removable and available to add back to topology');
  assert.ok(topology.includes('function hypervisorTreeNodes(nodes, node){') && topology.includes('const group = hypervisorFamily(node) ? hypervisorTreeNodes(currentNodes, node) : [node];') && topology.includes('centerHypervisorParents(nodes);') && topology.includes('applySavedTopologyPositions(nodes);'), 'hypervisor topology must use a centered family-tree layout and move each cluster hierarchy as one group');
  assert.ok(topology.includes('Math.min(minDx, maxDx)') && topology.includes('Math.max(minDx, maxDx)'), 'wide topology groups must remain horizontally draggable when they exceed the visible viewport');
  assert.ok(server.includes('px:cluster:${name}:quorum') && server.includes('quorumLost.length > 0'), 'cluster quorum loss must enter alerts and public health');
  assert.ok(linuxAgent.includes('pvesh get /cluster/status --output-format json') && linuxAgent.includes('\"clusterStatus\"'), 'Proxmox agents must report cluster identity, membership and quorum');
  assert.ok(docsEnglish.includes('real Proxmox cluster name, member nodes and quorum state'), 'documentation must cover automatic Proxmox cluster detection');
  assert.ok(proxmoxOverviewSource.includes('ceph-osd-metrics') && proxmoxOverviewSource.includes('OSDs Up') && proxmoxOverviewSource.includes('Total OSDs'), 'Ceph health must show separate Proxmox-style OSD counters');
  assert.ok(proxmoxOverviewSource.includes('latency.averageMs') && proxmoxOverviewSource.includes('AVG Latency') && proxmoxOverviewSource.includes('MON Quorum Status'), 'Ceph health must show average OSD latency and MON quorum status');
  assert.ok(proxmoxOverviewSource.includes("value < 1 ? '&lt;1 ms'"), 'sub-millisecond Ceph latency must be displayed as less than one millisecond');
  assert.ok(proxmoxOverviewSource.includes("capacityGaugeCard('Cluster Capacity Used'") && dashboard.includes('ceph-gauge-fill'), 'Ceph capacity must use the shared Proxmox-style gauge');
  assert.ok(dashboard.includes('.ceph-gauge-fill.is-ok{stroke:#3cb78a}') && dashboard.includes('M17 128 A113 113') && dashboard.includes("usagePct >= 90 ? 'is-critical'"), 'capacity gauge colors and arc spacing must preserve Proxmox-style threshold severity');
  assert.ok(dashboard.includes('.ceph-health-grid{display:grid') && dashboard.includes('.ceph-health-grid{grid-template-columns:1fr}'), 'Ceph health cards must stack on narrow screens');
  assert.ok(i18n.includes("'Ceph Storage Health':'Ceph Depolama Sağlığı'") && i18n.includes("'Cluster Capacity Used':'Kullanılan Küme Kapasitesi'") && i18n.includes("'No active warnings or errors':'Aktif uyarı veya hata yok'"), 'Ceph health labels must follow the selected language');
  assert.ok(linuxAgent.includes('pvesh get "/nodes/$HOSTNAME_S/ceph/osd"'), 'Proxmox agents must report per-OSD latency data');
  const linuxOverviewSource = dashboard.slice(dashboard.indexOf('function buildLinux'), dashboard.indexOf('function buildWindows'));
  assert.ok(!linuxOverviewSource.includes('<div class="sb-csum-lbl">Updates</div>'), 'Linux overview must not repeat the updates header badge in its summary metrics');
  assert.ok(linuxOverviewSource.includes('agentUpdateState: { count: updateCount, visible: updateAttention }'), 'Linux overview must retain its updates header badge');
  assert.ok(linuxOverviewSource.includes("allOk && !connecting && !updateAttention ? 'healthy'") && linuxOverviewSource.includes("detailMeta: ''") && !linuxOverviewSource.includes("detailBadge: ''"), 'Linux detail must show its health or update badge at the far right without repeated reachable metadata');
  assert.ok(linuxOverviewSource.includes('sbMeta: `${reachable}/${linux.length} online`'), 'Linux sidebar metadata must use online instead of reachable');
  assert.ok(linuxOverviewSource.includes("svcFailed?`${svcFailed} services failed`:srvReboot?'reboot required':srvUpdates?`${srvUpdates} updates`:'online'"), 'Linux host rows must retain their far-right online, update, reboot or service-failure badge');
  assert.ok(linuxOverviewSource.includes("pveHeadStat('Disk', `${srv.disk.percent}%`, bc(srv.disk.percent), '', 'is-disk-usage')"), 'Linux disk usage must remain visible as a compact percentage');
  assert.ok(linuxOverviewSource.indexOf("pveHeadStat('Disk I/O'") < linuxOverviewSource.indexOf("pveHeadStat('Disk',"), 'Linux disk usage must appear immediately after Disk I/O');
  assert.ok(!linuxOverviewSource.includes("miniSparkline(srv.history, 'disk'") && !linuxOverviewSource.includes("histChart(srv.history,'disk'"), 'Linux disk usage history charts must stay removed');
  assert.ok(dashboard.includes("title:'Linux Servers'") && dashboard.includes("title: 'Linux Servers'") && server.includes("title: 'Linux Servers'") && settings.includes('>Linux Servers</span>') && docsEnglish.includes('### Linux Servers') && docsTurkish.includes('### Linux Servers'), 'Linux platform naming must stay plural across product surfaces');
  const windowsOverviewSource = dashboard.slice(dashboard.indexOf('function buildWindows'), dashboard.indexOf('function vmwareHealthDot'));
  assert.ok(windowsOverviewSource.includes("pveHeadStat('Disk', `${srv.disk.percent}%`, bc(srv.disk.percent), '', 'is-disk-usage')"), 'Windows disk usage must remain visible as a compact percentage');
  assert.ok(windowsOverviewSource.indexOf("pveHeadStat('Disk I/O'") < windowsOverviewSource.indexOf("pveHeadStat('Disk',"), 'Windows disk usage must appear immediately after Disk I/O');
  assert.ok(!windowsOverviewSource.includes("miniSparkline(srv.history, 'disk'") && !windowsOverviewSource.includes("histChart(srv.history,'disk'"), 'Windows disk usage history charts must stay removed');
  const windowsHostHeader = windowsOverviewSource.slice(windowsOverviewSource.indexOf('<div class="node-hdr pve-node-hdr" onclick="toggleWindows'), windowsOverviewSource.indexOf('<div class="node-body', windowsOverviewSource.indexOf('<div class="node-hdr pve-node-hdr" onclick="toggleWindows')));
  assert.ok(!windowsOverviewSource.includes("pveHeadStat('Reboot'") && windowsHostHeader.includes("svcFailed?`${svcFailed} services failed`:srvReboot?'reboot required':srvUpdates?`${srvUpdates} updates`:'online'") && windowsOverviewSource.includes("rebootCount ? `${rebootCount} reboot required`"), 'Windows reboot-required must remain in the platform header and each host row must retain its far-right status badge');
  assert.ok(windowsOverviewSource.includes("detailMeta: ''") && !windowsOverviewSource.includes("detailBadge: ''"), 'Windows detail must remove repeated reachable metadata while retaining its far-right health or update badge');
  assert.ok(windowsOverviewSource.includes('sbMeta: `${reachable}/${windows.length} online`'), 'Windows sidebar metadata must use online instead of reachable');
  assert.ok(dashboard.includes('.pve-head-stat.is-disk-usage{flex:0 0 auto;width:max-content;min-width:76px}'), 'Linux and Windows disk percentage cells must retain their slightly wider layout');
  assert.ok(dashboard.includes("title:'Windows Servers'") && dashboard.includes("title: 'Windows Servers'") && server.includes("title: 'Windows Servers'") && settings.includes('>Windows Servers</span>') && i18n.includes("'Windows Servers':'Windows Servers'"), 'Windows platform naming must stay plural across product surfaces');
  const synologySource = dashboard.slice(dashboard.indexOf('function buildSynology'), dashboard.indexOf('function buildUnifi'));
  const synologyStatsSource = synologySource.slice(synologySource.indexOf('const snmpStatsArr = ['), synologySource.indexOf('].filter(Boolean)', synologySource.indexOf('const snmpStatsArr = [')));
  assert.ok(synologySource.includes('const uptimeStat = dev.uptimeSeconds != null') && synologyStatsSource.indexOf("pveHeadStat('Bandwidth'") < synologyStatsSource.indexOf('uptimeStat'), 'SNMP uptime must always remain the rightmost visible metric');
  assert.ok(synologySource.includes("const snmpHeadClass = snmpStatsArr.length >= 8 ? ' snmp-head-8' : ''") && synologySource.includes('snmp-head-main${snmpHeadClass}') && dashboard.includes('.snmp-head-main.snmp-head-8{grid-template-columns:'), 'MikroTik rows must accommodate uptime alongside temperature and fan metrics');
  assert.ok(dashboard.includes('.snmp-head-main>.pve-head-stat:last-child{width:auto}'), 'Synology summary rows must fill the complete metric grid width');
  const databaseSource = dashboard.slice(dashboard.indexOf('function buildDatabase'), dashboard.indexOf('function toggleDocker'));
  assert.ok(databaseSource.indexOf("pveHeadStat('Version'") < databaseSource.indexOf("pveHeadStat('Uptime', fmtUptime(d.uptimeSeconds)"), 'database uptime must remain the rightmost metric');
  assert.ok(!dashboard.includes("prefetchRouteResource(href, 'document')") && !dashboard.includes("cache: 'force-cache'"), 'nonce-protected HTML documents must not be prefetched into the browser cache');
  assert.ok(dashboard.includes('function scheduleEmbedPrefetch(opts = {})'), 'embed prefetch scheduling options must remain defined');
  assert.ok(dashboard.includes("visible:ifr.classList.contains('active')"), 'loaded embeds must receive their current visibility state after their scripts are ready');
  assert.ok(dashboard.includes('localizeSidebarOperationalText(lang);'), 'sidebar status phrases must use the selected language');
  assert.ok(dashboard.includes("'#detail .det-meta'") && dashboard.includes("'#detail .pve-head-sub'") && dashboard.includes("'#detail .ov-gauge-sub'") && dashboard.includes("'#detail .prom-instance-meta'") && dashboard.includes("'#detail .chart-hdr .nb-pct'"), 'dynamic detail, metric and overview status text must use operational localization');
  const selectPanelSource = dashboard.slice(dashboard.indexOf('function selectPanel(id, opts = {})'), dashboard.indexOf('function selectPanelGroup'));
  assert.ok(selectPanelSource.includes('applyLanguage(currentLang(data));'), 'platform details must reapply the selected language after navigation');
  const configuredSidebarSource = dashboard.slice(dashboard.indexOf('function renderConfiguredSidebarShell'), dashboard.indexOf('\nfunction ', dashboard.indexOf('function renderConfiguredSidebarShell') + 10));
  assert.ok(configuredSidebarSource.includes('applyLanguage(currentLang())'), 'embedded pages must preserve the selected language after rebuilding the sidebar');
  const uptimeKumaHealthSource = dashboard.slice(dashboard.indexOf('function uptimeKumaHealth'), dashboard.indexOf('function buildUptimeKuma'));
  assert.ok(uptimeKumaHealthSource.includes('label: offlineRatioLabel(down, total, up)'), 'Uptime Kuma degradation badges must show available and total monitors');
  assert.ok(dashboard.includes("const offlineCount = offlineDevs.length + offlineSnmp.length"), 'UniFi offline badges must count controller and unmatched SNMP devices');
  assert.ok(dashboard.includes('bdg(offlineRatioBadgeClass(offlineCount, totalCount, onlineCount), offlineRatioLabel(offlineCount, totalCount, onlineCount))'), 'UniFi availability badges must use shared counts and severity');
  assert.ok(!dashboard.includes("DEVICE${offlineDevs.length>1?'S':''} OFFLINE"), 'UniFi offline badges must not repeat the platform context');
  const simpleNasPanelSource = dashboard.slice(dashboard.indexOf('function buildSimpleNasPanel'), dashboard.indexOf('\nfunction ', dashboard.indexOf('function buildSimpleNasPanel') + 10));
  assert.ok(simpleNasPanelSource.includes(": 'healthy'"), 'QNAP and Ugreen platform badges must use healthy when all systems are available');
  const cloudflarePanelSource = dashboard.slice(dashboard.indexOf('function buildCloudflare'), dashboard.indexOf('\nfunction ', dashboard.indexOf('function buildCloudflare') + 10));
  const overviewRowsSource = dashboard.slice(dashboard.indexOf('function overviewRows'), dashboard.indexOf('\nfunction ', dashboard.indexOf('function overviewRows') + 10));
  const cloudflareOverviewStart = overviewRowsSource.indexOf("if(id === 'cloudflare'){");
  const cloudflareOverviewSource = overviewRowsSource.slice(cloudflareOverviewStart, overviewRowsSource.indexOf("\n  if(id === 'cicd'){", cloudflareOverviewStart));
  assert.strictEqual((dashboard.match(/\bformatDaysLeft\(days\)/g) || []).length, 2, 'Cloudflare day-left formatting must have exactly two render call sites');
  assert.ok(cloudflarePanelSource.includes('formatDaysLeft(days)') && cloudflareOverviewSource.includes('formatDaysLeft(days)'), 'both Cloudflare domain render paths must use the shared day-left formatter');
  assert.strictEqual((cloudflarePanelSource.match(/class="mon-row cloudflare-resource-row"/g) || []).length, 3, 'Cloudflare zone, tunnel, and domain rows must share one status-column layout');
  assert.strictEqual((cloudflarePanelSource.match(/class="cloudflare-resource-status"/g) || []).length, 3, 'every Cloudflare resource row must place its badge in the shared status column');
  assert.ok(server.includes('notificationKeyCandidates(key).some(candidate => notifyDisabled.has(candidate))'), 'resource notification preferences must apply to child alert keys');
  assert.ok(cloudflareCollector.includes('registrarDomainsAuthoritative = true') && server.includes('buildCloudflareResourceDetections(cf)') && server.includes('!isStickyAlertKey(key)') && server.includes('ALERT_EPISODE_STATE_PATH') && server.includes('rememberStickyAlert(meta.key, meta.severity)') && server.includes('forgetStickyAlert(key)') && server.includes('alertDispatchIsCurrent(meta)') && server.includes('beginAlertEpisode(key)') && server.includes('invalidateAllAlertEpisodes()') && server.includes('alertFirstSeen.clear()') && server.includes('alertProblemSince.clear()') && server.includes('alertDeliveryCooldownEnabled(meta.key)') && alertsModule.includes('resolveStickyAlertState') && alertsModule.includes('stickyAlertDispatchIsCurrent'), 'Cloudflare domain alerts must persist across transient Registrar failures, history rotation and restarts until an authoritative healthy result resolves them, without stale async deliveries or cooldowns reviving or suppressing episodes');
  assert.ok(dashboard.includes('.cloudflare-resource-row{display:grid;grid-template-columns:18px minmax(180px,560px) minmax(150px,500px) minmax(180px,max-content) 126px;justify-content:start'), 'Cloudflare detail rows must keep aligned status labels and a dedicated notification column');
  assert.ok(dashboard.includes('.cloudflare-resource-status{min-width:180px;justify-self:start;text-align:left}'), 'Cloudflare active, healthy, and remaining-days badges must share the same left edge');
  assert.ok(dashboard.includes('.cloudflare-resource-row{grid-template-columns:9px minmax(0,1fr) 126px;align-items:start') && dashboard.includes('.cloudflare-resource-status{grid-column:2;grid-row:2;min-width:0}') && dashboard.includes('.cloudflare-resource-notify{grid-column:3;grid-row:1 / 3;align-self:center}'), 'Cloudflare narrow rows must place notification controls beside the name and status without overlapping metadata');
  const ratioFunctions = ['buildProxmox', 'buildLinux', 'buildWindows', 'buildKubernetes', 'buildSynology', 'buildUnifi', 'buildHealthchecks', 'uptimeKumaHealth', 'buildChecks', 'prometheusHealth', 'buildDocker', 'buildDockhand', 'buildFirewall', 'buildTrueNas', 'buildSimpleNasPanel', 'buildPbs', 'buildCloudflare', 'buildCiCd', 'buildVeeam', 'buildPortainer', 'buildDatabase'];
  for (const functionName of ratioFunctions) {
    const start = dashboard.indexOf(`function ${functionName}`);
    const end = dashboard.indexOf('\nfunction ', start + 10);
    assert.ok(start >= 0 && dashboard.slice(start, end > start ? end : undefined).includes('offlineRatioLabel('), `${functionName} must use the shared availability label`);
  }
  const dockerPanelSource = dashboard.slice(dashboard.indexOf('function buildDocker'), dashboard.indexOf('\nfunction ', dashboard.indexOf('function buildDocker') + 10));
  const dockhandPanelSource = dashboard.slice(dashboard.indexOf('function buildDockhand'), dashboard.indexOf('\nfunction ', dashboard.indexOf('function buildDockhand') + 10));
  const kubernetesPanelSource = dashboard.slice(dashboard.indexOf('function buildKubernetes'), dashboard.indexOf('function nasSummaryMetricHtml'));
  const healthchecksPanelSource = dashboard.slice(dashboard.indexOf('function buildHealthchecks'), dashboard.indexOf('function normalizeUptimeStatus'));
  const uptimeKumaPanelSource = dashboard.slice(dashboard.indexOf('function buildUptimeKuma'), dashboard.indexOf('function buildChecks'));
  const serviceChecksPanelSource = dashboard.slice(dashboard.indexOf('function buildChecks'), dashboard.indexOf('function prometheusHealth'));
  const prometheusPanelSource = dashboard.slice(dashboard.indexOf('function buildPrometheus'), dashboard.indexOf('function dockerHistoryKey'));
  assert.ok(kubernetesPanelSource.includes('const detailSummaryHtml = `<div class="sb-csum">') && kubernetesPanelSource.includes('${s.running??0}/${totalPods}</div><div class="sb-csum-lbl">Pods</div>') && kubernetesPanelSource.includes("detailMeta: ''") && kubernetesPanelSource.includes('detailSummary: detailSummaryHtml'), 'Kubernetes detail must show the running/total pod ratio inside a summary cell instead of loose header metadata');
  assert.ok(synologySource.includes("detailMeta: panelId === 'synology' || panelId === 'mikrotik' ? '' : undefined"), 'Synology and MikroTik detail headers must not repeat device availability beside their boxed device count');
  assert.ok(healthchecksPanelSource.includes("detailMeta: ''") && uptimeKumaPanelSource.includes("detailMeta: ''") && serviceChecksPanelSource.includes("detailMeta: ''"), 'check platform detail headers must not repeat availability beside their boxed up count');
  assert.ok(prometheusPanelSource.includes("detailMeta: ''"), 'Prometheus detail must not repeat target and server availability beside its boxed summary');
  assert.ok(dockerPanelSource.includes("detailMeta: ''") && dockhandPanelSource.includes("detailMeta: ''"), 'Docker and Dockhand details must not repeat container availability beside their boxed summaries');
  assert.ok(databaseSource.includes("detailMeta: ''"), 'database detail must not repeat online availability beside its boxed device count');
  const panelDetailSource = dashboard.slice(dashboard.indexOf('function panelDetailHtml'), dashboard.indexOf('\nfunction ', dashboard.indexOf('function panelDetailHtml') + 10));
  assert.ok(panelDetailSource.includes("const hasBoxedDetailSummary = !!(detailSummary && detailSummary.includes('sb-csum'))") && panelDetailSource.includes("hasBoxedDetailSummary ? '' : panel.meta"), 'all platform detail headers with boxed summaries must suppress repeated loose metadata by default');
  assert.ok(dashboard.includes('function dockerContainerStateCounts(containers)') && dashboard.includes("created: states.filter(state => state === 'created').length") && dashboard.includes("['restarting','paused','removing'].includes(state)"), 'Docker created containers must be classified separately from actionable pending states');
  assert.ok(dockerPanelSource.includes('containerIssueLabel') && dockerPanelSource.includes('hostInfoLabel') && dashboard.includes("return `${counts.created} ${trText('created')}`"), 'Docker created containers must remain visible without degrading platform health');
  assert.ok(dashboard.includes('return counts.failed > 0 || counts.stopped > 0 || counts.pending > 0'), 'global Docker health must ignore created containers and include actionable states');
  assert.ok(server.includes('const containerIssues = stopped + failed + pending') && server.includes('${created} created'), 'compact production health must report created containers without warning');
  assert.ok(dockerPanelSource.includes('sbMeta: `${totalRunning}/${totalAll} containers · ${onlineHosts}/${docker.length} hosts`'), 'Docker sidebar metadata must show container and host availability counts');
  assert.ok(dockhandPanelSource.includes('sbMeta: `${running}/${total} containers · ${onlineServers}/${totalServers} hosts`'), 'Dockhand sidebar metadata must show container and host availability counts');
  assert.ok(server.includes('sidebarMeta = `${running}/${total} containers · ${up}/${data.docker.length} hosts`') && server.includes('sidebarMeta = `${sm.running || 0}/${sm.total || 0} containers · ${onlineServers}/${totalServers} hosts`') && server.includes('detail: s.sidebarMeta || s.detail || s.meta'), 'embedded production sidebars must retain Docker and Dockhand container and host counts');
  assert.ok(server.includes('offline: s.offline') && server.includes('online: s.online') && server.includes('...platformAvailability(data, item.id)'), 'production summaries must retain platform availability ratios');
  assert.ok(dashboard.includes("const storageKnown = inst.available?.storage !== false"), 'unavailable QNAP storage metrics must not be displayed as zero');
  assert.ok(dashboard.includes("const disksKnown = inst.available?.disks !== false"), 'unavailable QNAP disk metrics must not be displayed as zero');
  assert.ok(settings.includes('The monitoring account must belong to the QNAP administrators group'), 'QNAP metric permissions must be documented in settings');
  const dockerNavStart = settings.indexOf('data-nav-group="docker"');
  const dockerNavEnd = settings.indexOf('data-nav-group="backup"', dockerNavStart);
  const dockerNav = settings.slice(dockerNavStart, dockerNavEnd);
  assert.ok(dockerNav.indexOf('data-target="kubernetes"') >= 0 && dockerNav.indexOf('data-target="kubernetes"') < dockerNav.indexOf('data-target="docker"'), 'Kubernetes must be the first item in the Docker settings group');
  assert.ok(!settings.includes('data-nav-parent="infra" data-target="kubernetes"'), 'Kubernetes must not remain in the Infrastructure settings group');
  const statusPageStart = settings.indexOf('<div class="card" data-settings-section="statuspage">');
  const statusPageEnd = settings.indexOf('<div class="card" data-settings-section="proxmox">', statusPageStart);
  const statusPageSettings = settings.slice(statusPageStart, statusPageEnd);
  const alertsStart = settings.indexOf('<div class="card" data-settings-section="alerts">');
  const alertsEnd = settings.indexOf('</main>', alertsStart);
  const alertsSettings = settings.slice(alertsStart, alertsEnd);
  assert.ok(statusPageSettings.includes('<div class="arr-hdr arr-hdr-static">') && statusPageSettings.includes('id="al-maint-en"'), 'Maintenance Mode settings must live on the Status Page settings screen and remain expanded');
  assert.ok(!statusPageSettings.includes('<div class="settings-section-label">Maintenance Mode</div>') && !statusPageSettings.includes('<label>Maintenance Mode</label>'), 'Maintenance Mode must have only one visible heading');
  assert.ok(!alertsSettings.includes('id="al-maint-en"'), 'Alerts settings must not repeat Maintenance Mode');
  assert.ok(!statusPageSettings.includes('arr-body hidden'), 'Maintenance Mode content must always remain expanded');
  const detectionsSection = alertsSettings.indexOf('<div class="settings-section-label" style="margin-top:0">Detections</div>');
  const notificationsSection = alertsSettings.indexOf('<div class="settings-section-label">Notifications</div>');
  assert.ok(detectionsSection >= 0 && detectionsSection < notificationsSection, 'Alerts settings must be ordered Detections, Notifications');
  assert.ok(settings.includes('id="al-server-updates-en"') && settings.includes('a.detections?.serverUpdates === true'), 'server update notification preference must load in Alerts settings');
  assert.ok(settings.includes("serverUpdates: document.getElementById('al-server-updates-en').checked"), 'server update notification preference must be saved');
  assert.ok(i18n.includes("'Detections':'Algılamalar'") && i18n.includes("'Server updates':'Sunucu güncellemeleri'") && i18n.includes("'Maintenance Mode':'Bakım Modu'"), 'new Alerts and Maintenance Mode settings must be translated');
  assert.ok(server.includes('serverUpdateNotificationsEnabled(config.alerts)') && server.includes('UPDATES AVAILABLE'), 'enabled server update detections must enter the alert engine');
  assert.ok(settings.includes('data-target="users" data-admin-section="1" onclick="showSettingsSection(\'users\')"><span class="settings-nav-dot" style="background:var(--blue)">'), 'Users navigation icon must match the blue System icon');
  assert.ok(settings.includes('data-target="sessions" data-admin-section="1" onclick="showSettingsSection(\'sessions\')"><span class="settings-nav-dot" style="background:var(--blue)">'), 'Sessions navigation icon must match the blue System icon');
  const settingsInit = settings.slice(settings.lastIndexOf('(async () => {'));
  assert.ok(settingsInit.includes('await rolePromise;') && settingsInit.includes('loadSettingsSectionData(activeSettingsSection);'), 'the restored Settings section must load its data during initial startup');
  const commandGuideSource = agentsPage.slice(agentsPage.indexOf('function commandPanelGuide'), agentsPage.indexOf('function showCommandPanel'));
  const agentRepairContractSource = server.slice(server.indexOf('function agentRepairCommands'), server.indexOf("app.get('/api/agents'"));
  const agentRepairContractContext = {
    config: { linux: { agentToken: 'smoke-token' } },
    browserRequestOrigin: () => 'https://demo.omnisight.test',
    agentInstallRole: agent => agent.role,
    shQuote: value => `'${String(value ?? '').replace(/'/g, `'\\''`)}'`,
    WINDOWS_TLS12_BOOTSTRAP: '',
    LATEST_AGENT_VERSION: '1.4.4',
    t: text => text,
    esc: text => String(text),
  };
  vm.runInNewContext(
    `${agentRepairContractSource}\n${commandGuideSource}\n`
      + 'globalThis.agentRepairCommands = agentRepairCommands; globalThis.commandPanelGuide = commandPanelGuide;',
    agentRepairContractContext,
  );
  const systemdAgentCommands = agentRepairContractContext.agentRepairCommands({}, { id: 'M4A1-unix-cc94c7b9', role: 'linux' });
  const dockerAgentCommands = agentRepairContractContext.agentRepairCommands({}, { id: 'M4A1-unix-cc94c7b9', role: 'docker' });
  const windowsGuide = agentRepairContractContext.commandPanelGuide([{ title: 'Query Windows agent' }], { agentRole: 'windows' });
  const systemdGuide = agentRepairContractContext.commandPanelGuide(systemdAgentCommands, { agentRole: 'linux' });
  const dockerGuide = agentRepairContractContext.commandPanelGuide(dockerAgentCommands, { agentRole: 'docker' });
  const guideRows = html => [...html.matchAll(/<li><strong>([^<]+)<\/strong> ([^<]+)<\/li>/g)].map(match => [match[1], match[2]]);
  const healthyGuideRow = ['RESULT=HEALTHY', 'No repair. Wait up to 30 seconds and refresh this page.'];
  const failedGuideRow = ['RESULT=CHECK_FAILED', 'Do not repair. Check the network, OmniSight address or certificate.'];
  assert.deepStrictEqual(guideRows(windowsGuide), [healthyGuideRow, ['RESULT=REPAIR_WINDOWS_AGENT', 'Run Repair Windows agent.'], failedGuideRow], 'Windows guide must render each exact RESULT value beside the matching action');
  assert.deepStrictEqual(guideRows(systemdGuide), [healthyGuideRow, ['RESULT=REPAIR_SYSTEMD_AGENT', 'Run Repair systemd agent.'], failedGuideRow], 'systemd guide must render only the applicable compact RESULT contract');
  assert.deepStrictEqual(guideRows(dockerGuide), [healthyGuideRow, ['RESULT=REPAIR_SYSTEMD_AGENT', 'Run Repair systemd agent.'], ['RESULT=REPAIR_DOCKER_AGENT', 'Run Repair Docker container agent.'], failedGuideRow], 'Docker guide must distinguish systemd and container repair results');
  const systemdQuery = systemdAgentCommands[0].command;
  const dockerQuery = dockerAgentCommands[0].command;
  for (const [role, query] of [['systemd', systemdQuery], ['Docker', dockerQuery]]) {
    assert.ok(!/[\r\n]/.test(query), `${role} diagnostic command must copy as one physical line`);
    assert.ok(query.length < 2000, `${role} diagnostic command must stay below the terminal paste limit; got ${query.length} characters`);
    const resultCodes = [...new Set(query.match(/\b(?:HEALTHY|REPAIR_[A-Z_]+|CHECK_FAILED)\b/g) || [])].sort();
    assert.ok(query.includes('RESULT=%s'), `${role} diagnostic command must print one compact RESULT line`);
    assert.deepStrictEqual(resultCodes, ['CHECK_FAILED', 'HEALTHY', 'REPAIR_DOCKER_AGENT', 'REPAIR_SYSTEMD_AGENT'], `${role} diagnostic command must use only the exact Unix RESULT codes`);
    assert.ok(query.includes('[ -n "$AGENT_ID" ]||AGENT_ID=') && query.includes('M4A1-unix-cc94c7b9'), `${role} diagnostic command must fall back to the selected dashboard agent ID`);
    assert.ok(!/journalctl|omnisight-agent\.sh|script download|--post30[123]|\bcurl\s+-sSL\b/i.test(query), `${role} diagnostic command must not restore verbose logs, script downloads, or curl redirect handling`);
  }
  assert.ok(systemdQuery.includes("result='\\''REPAIR_SYSTEMD_AGENT") && dockerQuery.includes("result='\\''REPAIR_DOCKER_AGENT"), 'Unix query defaults must follow the configured systemd or Docker agent role');
  assert.ok(systemdQuery.includes('mode=systemd;repair=REPAIR_SYSTEMD_AGENT') && systemdQuery.includes('mode=docker;repair=REPAIR_DOCKER_AGENT'), 'Unix query runtime detection must map systemd and Docker installations to distinct repair results');
  const commandPanelSource = agentsPage.slice(agentsPage.indexOf('function showCommandPanel'), agentsPage.indexOf('function agentHeaderHtml'));
  assert.ok(commandPanelSource.includes('msgHoldUntil = Number.POSITIVE_INFINITY;') && commandPanelSource.includes("onclick=\"clearMsg(true)\"") && commandPanelSource.includes("t('Close')") && !commandPanelSource.includes('setTimeout'), 'diagnostic and repair commands must remain visible until the user closes the panel');
  const loadAgentsSource = agentsPage.slice(agentsPage.indexOf('async function loadAgents'), agentsPage.indexOf('async function updateAgent'));
  assert.ok(agentsPage.includes('let commandPanelOpen = false;') && loadAgentsSource.match(/if\(!manual && commandPanelOpen\) return;/g)?.length === 2, 'automatic refresh errors must not overwrite an open diagnostic and repair command panel');
  const showAgentRepairSource = agentsPage.slice(agentsPage.indexOf('async function showAgentRepair'), agentsPage.indexOf('applyLanguage();', agentsPage.indexOf('async function showAgentRepair')));
  const repairFetchIndex = showAgentRepairSource.indexOf('await fetchJson');
  assert.ok(repairFetchIndex >= 0 && showAgentRepairSource.indexOf('clearMsg(true)') > repairFetchIndex, 'Check / repair must keep the existing command panel in place while its asynchronous request is loading');
  assert.ok(showAgentRepairSource.includes('const preserveViewport = update =>') && showAgentRepairSource.includes('requestAnimationFrame(restore)') && showAgentRepairSource.match(/preserveViewport\(\(\) =>/g)?.length === 2, 'Check / repair result rendering must preserve the iframe viewport on success and failure');
  assert.ok(agentsPage.includes('/^1\\.3(?:\\.|$)/.test(agentVersion)') && agentsPage.includes('This v1.3.x agent uses the old scheduled task.') && agentsPage.includes("agentVersion: d.agentVersion || ''"), 'the v1.3 to v1.4 migration note must be conditional on the selected agent version');
  assert.ok(server.includes("$result='REPAIR_WINDOWS_AGENT';") && server.includes("$result='HEALTHY'") && server.includes("$result='CHECK_FAILED'") && server.includes('[bool]$ping.report.fresh') && server.includes('$PSItem.Exception.Response') && server.includes('Run only when the RESULT line says to use Repair Windows agent.'), 'Windows query must require a fresh report and map repair, healthy and connection failures to exact RESULT values');
  const windowsQueryArray = server.match(/if \(role === 'windows'\) \{\s*const queryScript = (\[[\s\S]*?\])\.join\(''\);/)?.[1];
  assert.ok(windowsQueryArray, 'Windows diagnostic command must be generated as a compact single-line PowerShell statement');
  const windowsQueryParts = vm.runInNewContext(`(${windowsQueryArray})`, { id: 'M4A1-cc94c7b9' });
  const windowsQuery = windowsQueryParts.join('');
  assert.ok(!/[\r\n]/.test(windowsQuery), 'Windows diagnostic command must copy as one physical line');
  assert.ok(windowsQuery.length < 2000, `Windows diagnostic command must stay below the terminal paste limit; got ${windowsQuery.length} characters`);
  assert.ok(windowsQuery.includes('[string]$config.agentId -eq "M4A1-cc94c7b9"') && windowsQuery.endsWith('"RESULT=$result"'), 'Windows diagnostic must validate the selected agent identity and emit only its final RESULT value');
  assert.ok(!/Write-Host|Format-List|Service History|AGENT HEALTH|ACTION:/.test(windowsQuery), 'Windows diagnostic must not print verbose service state or log history');
  if (process.platform === 'win32') {
    const encodedQuery = Buffer.from(windowsQuery, 'utf16le').toString('base64');
    const parserProbe = `$command = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${encodedQuery}')); $tokens = $null; $errors = $null; [void][System.Management.Automation.Language.Parser]::ParseInput($command, [ref]$tokens, [ref]$errors); if ($errors.Count) { $errors | ForEach-Object { Write-Error $_.Message }; exit 1 }`;
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', parserProbe], { stdio: 'pipe' });
    const diagnosticCases = [
      { service: 'Running', agentId: 'M4A1-cc94c7b9', ping: '@{report=@{known=$true;fresh=$true}}', expected: 'HEALTHY' },
      { service: 'Stopped', agentId: 'M4A1-cc94c7b9', ping: "throw 'must not contact server'", expected: 'REPAIR_WINDOWS_AGENT' },
      { service: 'Running', agentId: 'different-agent', ping: "throw 'must not contact server'", expected: 'REPAIR_WINDOWS_AGENT' },
      { service: 'Running', agentId: 'M4A1-cc94c7b9', ping: '@{report=@{known=$true;fresh=$false}}', expected: 'REPAIR_WINDOWS_AGENT' },
      { service: 'Running', agentId: 'M4A1-cc94c7b9', ping: "throw 'connection failed'", expected: 'CHECK_FAILED' },
    ];
    for (const fixture of diagnosticCases) {
      const agentConfig = JSON.stringify({ agentId: fixture.agentId, url: 'http://fixture.invalid', token: 'fixture-token' });
      const fixtureScript = [
        "$ProgressPreference='SilentlyContinue';",
        `function Get-Service { @{Status='${fixture.service}'} }`,
        'function Test-Path { $true }',
        `function Get-Content { '${agentConfig}' }`,
        `function Invoke-RestMethod { ${fixture.ping} }`,
        windowsQuery,
      ].join('\n');
      const encodedFixture = Buffer.from(fixtureScript, 'utf16le').toString('base64');
      const diagnosticOutput = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedFixture], { encoding: 'utf8', timeout: 15000 }).trim();
      assert.strictEqual(diagnosticOutput, `RESULT=${fixture.expected}`);
    }
  }
  assert.ok(server.includes('report: agents.reportStatus(id)') && server.includes('Math.floor(Date.now() / 5000)'), 'agent ping must expose non-mutating report freshness and cached online state must expire with time');
  assert.ok(server.includes("agentVersion: agent.agentVersion || ''") && server.includes('role: agentInstallRole(agent)'), 'repair command responses must include the selected agent version and role');
  assert.ok(agentsPage.includes("${t('Check / repair')}") && agentsPage.includes("t('Run on affected host')"), 'offline agent action must direct users to check before repairing');
  assert.ok(agentsPage.includes('onclick="closeAgentRemovalModal(true)"') && agentsPage.includes('onclick="closeAgentRemovalModal(false)"'), 'agent removal must have explicit confirm and cancel controls');
  assert.ok(settings.includes("const endpoint = pendingInstall || removeRecordOnly ? '/api/agent/remove' : '/api/agent/uninstall'") && settings.includes("const removeRecordOnly = !pendingInstall && agent?.online === false") && settings.includes("confirmLabel: 'Yes'"), 'Settings must remotely uninstall online agents and safely remove stale offline records or pending installs');
  assert.ok(docsEnglish.includes('### Remote Uninstall') && docsTurkish.includes('### Uzaktan Kaldırma') && docsEnglish.includes('independent local helper'), 'both documentation languages must explain connection-independent remote uninstall');
  const i18nContext = { window: {} };
  vm.createContext(i18nContext);
  vm.runInContext(i18n, i18nContext);
  const turkish = i18nContext.window.OmniI18n.dict('tr');
  assert.strictEqual(turkish.healthy, 'sağlıklı');
  assert.strictEqual(turkish.Online, 'Çevrimiçi');
  assert.strictEqual(turkish.Up, 'Aktif');
  assert.strictEqual(turkish.Down, 'Kapalı');
  assert.strictEqual(turkish.down, 'kapalı');
  assert.strictEqual(turkish.pending, 'bekleyen');
  assert.strictEqual(turkish.created, 'oluşturuldu');
  assert.strictEqual(turkish.Uptime, 'Çalışma süresi');
  assert.strictEqual(turkish['Services up'], 'Aktif servisler');
  assert.strictEqual(turkish['reporting sources'], 'raporlama kaynağı');
  assert.strictEqual(turkish['Sys temp'], 'Sistem sıcaklığı');
  assert.strictEqual(turkish.VMs, 'VM’ler');
  assert.strictEqual(turkish.Documentation, 'Dokümantasyon');
  assert.ok(docsPage.includes('`/docs/${encodeURIComponent(candidate)}.txt`') && docsPage.includes("[requested, base, 'en']"), 'Documentation must load locale packs with English fallback');
  assert.ok(docsPage.includes("event.data?.type === 'omnisight-language'") && docsPage.includes("event.key === 'os_lang'"), 'Open documentation must react to language changes');
  assert.ok(!docsPage.includes("fetch('/docs.md'"), 'Documentation UI must not depend on Markdown files excluded from the image');
  assert.ok(docsPage.includes('function documentationUiLang(lang)') && docsPage.includes('window.OmniI18n?.locales?.[base]'), 'Documentation chrome must support regional language fallback');
  assert.ok(topology.includes('function localizeTopologyText(text, selectedLang = lang())') && topology.includes("document.querySelectorAll('.node-meta')"), 'topology node metadata must localize composite operational text');
  assert.ok(topology.includes("event.data?.type === 'omnisight-language'") && topology.includes('applyTopologyLanguage();'), 'open topology views must react to language changes');
  assert.strictEqual(turkish.Platforms, 'Platformlar');
  assert.strictEqual(turkish.Workloads, 'İş yükleri');
  assert.strictEqual(turkish.Links, 'Bağlantılar');
  assert.strictEqual((docsEnglish.match(/^## \d+\./gm) || []).length, 15, 'English documentation pack must contain all numbered sections');
  assert.strictEqual((docsTurkish.match(/^## \d+\./gm) || []).length, 15, 'Turkish documentation pack must contain all numbered sections');
  assert.ok(docsTurkish.startsWith('# OmniSight Dokümantasyonu') && docsTurkish.includes('## 14. Sorun Giderme'), 'Turkish documentation pack must contain localized content');
  assert.ok(dashboard.includes("type:'omnisight-language', lang"), 'dashboard must notify cached embedded pages when the language changes');
  assert.strictEqual((dashboard.match(/downCount\+' '\+trText\('down', lang\)/g) || []).length, 2, 'both global health render paths must translate the down count');
  assert.strictEqual((dashboard.match(/degradedCount\+' '\+trText\('degraded', lang\)/g) || []).length, 2, 'both global health render paths must translate the degraded count');
  assert.ok(dashboard.includes("typeof __OMNISIGHT_EMBED_VERSIONS_JSON__ === 'undefined'") && dashboard.includes('EMBED_VERSIONS[route] || APP_VERSION'), 'embedded page URLs must use content-based versions with a safe fallback during server restarts');
  const embedVersionsDeclaration = dashboard.match(/const EMBED_VERSIONS = Object\.freeze\([\s\S]*?\n\);/)?.[0];
  assert.ok(embedVersionsDeclaration, 'embedded page version declaration must remain testable');
  const embedFallbackContext = {};
  vm.runInNewContext(`${embedVersionsDeclaration}\nglobalThis.embedVersions = EMBED_VERSIONS;`, embedFallbackContext);
  assert.deepStrictEqual(Object.keys(embedFallbackContext.embedVersions), [], 'an already-running server must safely fall back when the new embed-version constant is not injected yet');
  const agentTranslationKeys = [...agentsPage.matchAll(/\bt\('((?:\\.|[^'])*)'\)/g)].map(match => match[1].replace(/\\'/g, "'"));
  for (const key of new Set(agentTranslationKeys)) {
    assert.ok(Object.prototype.hasOwnProperty.call(turkish, key), `Agents Turkish translation missing: ${key}`);
  }
  const repairCommandsSource = server.slice(server.indexOf('function agentRepairCommands'), server.indexOf("app.get('/api/agents'"));
  const repairTranslationKeys = [...repairCommandsSource.matchAll(/(?:title|description): '([^']+)'/g)].map(match => match[1]);
  for (const key of new Set(repairTranslationKeys)) {
    assert.ok(Object.prototype.hasOwnProperty.call(turkish, key), `Agent repair Turkish translation missing: ${key}`);
  }
  assert.ok(server.includes("staticAssetVersion('/i18n.js')") && server.includes("raw === staticAssetVersion(req?.path)"), 'production i18n URL must change when translation content changes');
  assert.ok(server.includes("'/docs': '/docs.html'") && server.includes('__OMNISIGHT_EMBED_VERSIONS_JSON__') && !server.includes("app.get('/docs.md'"), 'production documentation must use an injected content version without a Markdown route');
  assert.ok(server.includes('Number.isFinite(requested) && requested > 0'), 'invalid history point requests must use the safe dashboard default');
  const jobs = require('js-yaml').load(deploy).jobs;
  for (const [arch, runner] of [['amd64', 'ubuntu-24.04'], ['arm64', 'ubuntu-24.04-arm']]) {
    const job = jobs[arch];
    assert.strictEqual(job['runs-on'], runner, `build ${arch} natively`);
    assert.strictEqual(job.env.PLATFORM, `linux/${arch}`);
    const build = job.steps.find(step => step.id === 'build');
    assert.strictEqual(build.with.platforms, '${{ env.PLATFORM }}');
    assert.match(build.with.outputs, /push-by-digest=true/, 'single-platform builds must not publish shared tags');
    assert.strictEqual(job.outputs.digest, '${{ steps.build.outputs.digest }}');
  }
  assert.deepStrictEqual(jobs.publish.needs.slice().sort(), ['amd64', 'arm64']);
  const publish = jobs.publish.steps.find(step => step.run?.includes('docker buildx imagetools create'));
  assert.strictEqual(publish.env.AMD64_DIGEST, '${{ needs.amd64.outputs.digest }}');
  assert.strictEqual(publish.env.ARM64_DIGEST, '${{ needs.arm64.outputs.digest }}');
  assert.strictEqual((ci.match(/screenshots\/\*\*/g) || []).length, 2, 'README screenshots and media-only pushes must skip both CI push and pull-request runs');
  for (const pattern of ['**/*.gif', '**/*.png', '**/*.jpg', '**/*.jpeg', '**/*.webp']) {
    assert.strictEqual((ci.match(new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length, 2, `${pattern} must be ignored by CI push and pull-request runs`);
    assert.ok(deploy.includes(`'${pattern}'`), `${pattern} must not publish a Docker image`);
    assert.ok(dockerIgnore.includes(pattern), `${pattern} must not enter the Docker build context`);
  }
  assert.ok(deploy.includes("'screenshots/**'") && deploy.includes("'.github/workflows/ci.yml'"), 'non-runtime media and CI-only workflow changes must not publish a Docker image');
  assert.ok(ci.includes("if ($version -ne '1.4.4')") && dockerIgnore.includes('**/*.txt') && dockerIgnore.includes('!public/docs/en.txt') && dockerIgnore.includes('!public/docs/tr.txt'), 'CI must validate agent 1.4.4 while Docker keeps only runtime documentation text files');
  assert.ok(docker.includes("reqJson(host, '/info')") && docker.includes("info --format '{{.MemTotal}}'"), 'Docker collectors must read host memory totals');
  assert.ok(fs.existsSync(path.join(root, 'src', 'unifi.js')));
  assert.ok(snmp.includes('session.subtree(oid, 20'), 'SNMP reads must stop at the requested OID subtree');
  assert.ok(server.includes('const options = [80, 240, 720, 1440, 2880, 5760, 17280, 40320, 172800]'), 'history API must accept chart windows through thirty days');
  assert.ok(server.includes('setHistoryRetentionDays(historyRetentionDays())'), 'runtime history compaction must follow the configured retention period');
  assert.ok(!snmp.includes('session.walk(oid, 20'), 'unbounded SNMP walks must not return unrelated OIDs');
  const snmpDefaultsContext = { snmp: {
    Version2c: 1, AuthProtocols: { sha: 1 }, PrivProtocols: { aes: 1 }, SecurityLevel: { authPriv: 3 },
    createSession: (_host, _community, options) => options,
    createV3Session: (_host, _user, options) => options,
  } };
  vm.runInNewContext(snmp.slice(snmp.indexOf('const AUTH_MAP ='), snmp.indexOf('function snmpGet(')), snmpDefaultsContext);
  for (const snmpVersion of [2, 3]) {
    const options = snmpDefaultsContext.createSession({ host: 'fixture.invalid', community: 'fixture', snmpVersion });
    assert.strictEqual(options.retries, 1, 'SNMP v2c and v3 sessions must retry once by default');
    assert.strictEqual(options.timeout, 5000, 'existing SNMP sessions must retain their default timeout');
    assert.strictEqual(options.port, 161, 'existing SNMP sessions must retain the standard port');
  }
  assert.ok(dashboard.includes('last known'), 'stale SNMP temperatures must be visibly marked last known');
  assert.ok(snmp.indexOf('const raw = await ucdRawCpu') < snmp.indexOf('cpuUser == null && synologyCpuUser'), 'UCD CPU must take priority over Synology vendor CPU');
  assert.ok(snmp.includes("const oids = ['50', '51', '52', '53', '54']"), 'UCD CPU must use the canonical non-overlapping counters');
  assert.ok(!snmp.includes("'55', '56'"), 'UCD raw kernel and interrupt counters must not be added to raw system twice');
  assert.ok(snmp.indexOf("snmpWalk(session, '1.3.6.1.2.1.25.3.3.1.2')") < snmp.indexOf('cpuUser == null && synologyCpuUser'), 'HOST-RESOURCES CPU must take priority over Synology vendor CPU');
  assert.ok(snmp.includes("['1.3.6.1.4.1.6574.1.2.0', 'System temperature']"), 'Synology MIB temperature must be identified as the system temperature');
  assert.ok(snmp.includes("'1.3.6.1.4.1.6574.1.8.0'") && snmp.includes("synologyThermalStatusCode === 1 ? 'normal'") && snmp.includes("synologyThermalStatusCode === 2 ? 'failed'"), 'Synology temperature colors must use DSM thermal status');
  assert.ok(snmp.includes('thermalStatus: sysInfo.thermalStatus ?? null'), 'Synology DSM thermal status must reach the dashboard');
  assert.ok(server.includes("const ADMIN_VISIBLE_CONFIG_SECRET_KEYS = new Set(['community'])"), 'admins must see the configured SNMP community');
  assert.ok(server.includes("role === 'admin' ? ADMIN_VISIBLE_CONFIG_SECRET_KEYS : null"), 'SNMP community visibility must remain admin-only');
  assert.ok(settings.includes("const PLATFORM_MUTATION_CONTROL_SELECTOR = '.btn-add,.platform-add,.arr-item .btn-rm,.sys-list .btn-rm,.card-body input[type=\"checkbox\"]'"), 'platform add/remove controls and all subordinate checkboxes must share one lock selector');
  assert.ok(settings.includes("card.classList.toggle('platform-mutations-locked', platformOff)"), 'disabled platforms must lock host, instance and subordinate-toggle mutations');
  assert.ok(settings.includes("saveConfig({ platformToggle: id, enabled: on, fast: true });"), 'top-level settings toggles must save their explicit state without waiting for collection');
  assert.ok(settings.includes("const result = settingsSaveQueue.then(run, run);"), 'rapid settings saves must run in order');
  assert.ok(settings.includes("(opts.fast ? '&wait=0' : '')"), 'top-level toggle saves must return before platform collection completes');
  assert.ok(settings.includes("cfgPayload.publicStatus = opts.enabled === true;"), 'status page toggle must persist its disabled state');
  const cloudflareSettingsSection = settings.slice(
    settings.indexOf('<div class="card" data-settings-section="cloudflare">'),
    settings.indexOf('<div class="card" data-settings-section="cicd">'),
  );
  for (const [url, label] of [
    ['https://dash.cloudflare.com/profile/api-tokens', 'Cloudflare API token'],
    ['https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/', 'Cloudflare Account/Zone ID documentation'],
  ]) {
    const anchor = cloudflareSettingsSection.match(/<a\b[^>]*>/g)?.find(candidate => candidate.includes(`href="${url}"`));
    assert.ok(anchor, `${label} link must remain in the Cloudflare settings section`);
    assert.match(anchor, /\btarget="_blank"/, `${label} link must open in a new tab`);
    assert.match(anchor, /\brel="noopener noreferrer"/, `${label} link must isolate the opener and referrer`);
  }
  const cloudflareTokenLabelStart = cloudflareSettingsSection.indexOf('<label for="cf-token">');
  const cloudflareTokenLabelEnd = cloudflareSettingsSection.indexOf('</div>', cloudflareTokenLabelStart);
  const cloudflareTokenLinkIndex = cloudflareSettingsSection.indexOf('href="https://dash.cloudflare.com/profile/api-tokens"');
  assert.ok(cloudflareTokenLinkIndex > cloudflareTokenLabelStart && cloudflareTokenLinkIndex < cloudflareTokenLabelEnd, 'the Cloudflare token link must sit in the API token label row');
  const cloudflareAccountLabelStart = cloudflareSettingsSection.indexOf('<label for="cf-account-id">');
  const cloudflareAccountLabelEnd = cloudflareSettingsSection.indexOf('</div>', cloudflareAccountLabelStart);
  const cloudflareAccountLinkIndex = cloudflareSettingsSection.indexOf('href="https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/"');
  assert.ok(cloudflareAccountLinkIndex > cloudflareAccountLabelStart && cloudflareAccountLinkIndex < cloudflareAccountLabelEnd, 'the Account ID documentation link must sit in the Account ID label row');
  assert.ok(cloudflareSettingsSection.includes("onclick=\"openSettingsInfo(event,'cloudflareToken')\""), 'the Cloudflare API token label must retain its permissions info button');
  const cloudflareTokenInfo = settings.slice(
    settings.indexOf('cloudflareToken: {'),
    settings.indexOf('resourceThresholds:', settings.indexOf('cloudflareToken: {')),
  );
  for (const permission of [
    'Zone → Zone → Read',
    'Account → Cloudflare Tunnel → Read',
    'Account → Cloudflare Registrar → Read',
  ]) {
    assert.ok(cloudflareTokenInfo.includes(permission), `Cloudflare token help must document ${permission}`);
  }
  assert.ok(
    cloudflareTokenInfo.includes('items: [')
      && settings.includes("document.createElement('ol')")
      && settings.includes("document.createElement('li')")
      && settings.includes('code.textContent = part'),
    'Cloudflare token permissions must render as a safe numbered list',
  );
  const cicdSettingsSection = settings.slice(
    settings.indexOf('<div class="card" data-settings-section="cicd">'),
    settings.indexOf('<div class="card" data-settings-section="veeam">'),
  );
  assert.ok(
    cicdSettingsSection.includes('id="cicd-list"')
      && settings.includes('class="ci-resource-select"')
      && settings.includes('class="ci-resource-manual"'),
    'CI/CD settings must offer a discovered-resource dropdown and a manual fallback',
  );
  const addCiProjectSource = settings.slice(
    settings.indexOf('function addCiProject'),
    settings.indexOf('function ciProvider'),
  );
  assert.ok(
    /data\.allRepositories === true \|\| (?:configuredGithubRepo|githubRepo) === '\*'/.test(addCiProjectSource)
      && addCiProjectSource.includes('class="ci-all-repositories"'),
    'GitHub cards must restore both the explicit and legacy all-repositories selection',
  );
  assert.ok(settings.includes('function ciAllRepositoriesSelected(item)'), 'CI/CD settings must expose a single canonical all-repositories state helper');
  const populateCiResourcesSource = settings.slice(
    settings.indexOf('function populateCiResourceOptions'),
    settings.indexOf('async function loadCiResources'),
  );
  assert.ok(
    populateCiResourcesSource.includes("provider === 'github' && (includeAllRepositories || allRepositories)")
      && populateCiResourcesSource.includes("option.value = '*'")
      && populateCiResourcesSource.includes("option.dataset.allRepositories = '1'")
      && populateCiResourcesSource.includes("setCiLocalizedText(option, 'All repositories')"),
    'the discovered-resource dropdown must build a safe GitHub-only All repositories option',
  );
  const loadCiResourcesSource = settings.slice(
    settings.indexOf('async function loadCiResources'),
    settings.indexOf('function updateCiHeader'),
  );
  assert.ok(
    loadCiResourcesSource.includes("includeAllRepositories: provider === 'github'"),
    'GitLab discovery must never receive the GitHub All repositories option',
  );
  const collectCiConfigStart = settings.indexOf("const on = document.getElementById('en-cicd').checked");
  const collectCiConfigSource = settings.slice(collectCiConfigStart, settings.indexOf("const on = document.getElementById('en-veeam').checked", collectCiConfigStart));
  assert.ok(
    collectCiConfigSource.includes("const allRepositories = provider === 'github'")
      && collectCiConfigSource.includes("repo: provider === 'github' ? (allRepositories ? '*' : (repo || undefined)) : undefined")
      && collectCiConfigSource.includes('allRepositories: allRepositories || undefined'),
    'Save & Apply must persist the account-wide GitHub selection without applying it to GitLab',
  );
  const german = i18nContext.window.OmniI18n.dict('de');
  assert.ok(
    turkish['All repositories'] && german['All repositories']
      && turkish['All repositories'] !== 'All repositories'
      && german['All repositories'] !== 'All repositories',
    'the GitHub All repositories option must be localized in Turkish and German',
  );
  assert.ok(addCiProjectSource.includes('oninput="onCiBranchInput(this)"'), 'CI branch inputs must distinguish user edits from auto-filled defaults');
  const ciBranchSelectionSource = settings.slice(
    settings.indexOf('function clearCiAutoFilledBranch'),
    settings.indexOf('function normalizeCiDiscoveredResource'),
  );
  const branch = { value: '', dataset: {} };
  const canonicalRepo = { value: '' };
  const manualRepo = { value: '' };
  const allRepositoriesFlag = { value: 'false' };
  const projectPath = { value: '' };
  const ciItem = {
    querySelector(selector) {
      return {
        '.ci-branch': branch,
        '.ci-resource-manual': manualRepo,
        '.ci-all-repositories': allRepositoriesFlag,
        '.ci-project-path': projectPath,
      }[selector] || null;
    },
  };
  const ciBranchContext = {
    ciCanonicalResource: () => canonicalRepo,
    ciProvider: () => 'github',
    trText: text => text,
    syncCiAllRepositoriesUi: () => {},
    clearCiValidation: () => {},
    updateCiHeader: () => {},
  };
  vm.runInNewContext(
    `${ciBranchSelectionSource}\n`
      + 'globalThis.ciBranchHandlers = { onCiBranchInput, onCiResourceSelected };',
    ciBranchContext,
  );
  const selectCiResource = (value, dataset) => ciBranchContext.ciBranchHandlers.onCiResourceSelected({
    value,
    selectedIndex: 0,
    options: [{ value, dataset }],
    closest: () => ciItem,
  });

  selectCiResource('acme/api', { defaultBranch: 'main' });
  assert.strictEqual(branch.value, 'main', 'selecting a repository must fill its default branch when the branch is empty');
  assert.strictEqual(branch.dataset.ciAutoFilled, '1');
  assert.strictEqual(branch.dataset.ciAutoFilledValue, 'main');
  selectCiResource('*', { allRepositories: '1', defaultBranch: '' });
  assert.strictEqual(branch.value, '', 'All repositories must clear an unchanged auto-filled branch');
  assert.strictEqual(branch.dataset.ciAutoFilled, undefined);
  assert.strictEqual(branch.dataset.ciAutoFilledValue, undefined);

  selectCiResource('acme/api', { defaultBranch: 'main' });
  branch.value = 'release/manual';
  ciBranchContext.ciBranchHandlers.onCiBranchInput(branch);
  selectCiResource('*', { allRepositories: '1', defaultBranch: '' });
  assert.strictEqual(branch.value, 'release/manual', 'All repositories must preserve a branch explicitly entered by the user');
  assert.strictEqual(branch.dataset.ciAutoFilled, undefined);
  assert.strictEqual(branch.dataset.ciAutoFilledValue, undefined);
  const githubTokenLink = settings.match(/<a\b[^>]*class="[^"]*ci-github-token-link[^"]*"[^>]*>/)?.[0] || '';
  assert.ok(githubTokenLink.includes('href="https://github.com/settings/personal-access-tokens/new"'), 'GitHub CI cards must link to the fine-grained token creation page');
  assert.match(githubTokenLink, /\btarget="_blank"/, 'the GitHub token link must open in a new tab');
  assert.match(githubTokenLink, /\brel="noopener noreferrer"/, 'the GitHub token link must isolate the opener and referrer');
  const addCiProjectStart = settings.indexOf('function addCiProject');
  const githubTokenLabelStart = settings.indexOf('<div class="form-label-with-info">', settings.indexOf('ci-token-field', addCiProjectStart));
  const githubTokenLabelEnd = settings.indexOf('</div>', githubTokenLabelStart);
  const githubTokenLinkIndex = settings.indexOf('class="form-field-link ci-github-token-link"', githubTokenLabelStart);
  assert.ok(githubTokenLinkIndex > githubTokenLabelStart && githubTokenLinkIndex < githubTokenLabelEnd, 'the GitHub token creation link must sit to the right of its permission button');
  assert.ok(settings.includes("provider === 'github' ? 'github_pat_****'"), 'GitHub token inputs must show the fine-grained token prefix');
  assert.ok(
    settings.includes("provider === 'github' ? '<button type=\"button\" class=\"info-btn\" onclick=\"openSettingsInfo(event,\\'githubToken\\')\"")
      && settings.includes('aria-label="GitHub token permissions"'),
    'GitHub token labels must use the shared permission help button',
  );
  const githubTokenInfo = settings.slice(
    settings.indexOf('githubToken: {'),
    settings.indexOf('resourceThresholds:', settings.indexOf('githubToken: {')),
  );
  for (const setting of [
    'Repository access → All repositories, or Only select repositories → Select the repositories OmniSight will monitor',
    'Repository permissions → Actions → Read-only',
    'Repository permissions → Metadata → Read-only',
  ]) {
    assert.ok(githubTokenInfo.includes(setting), `GitHub token help must document ${setting}`);
  }
  assert.ok(
    settings.includes('function loadCiResources(button)')
      && settings.includes("fetchJson('/api/cicd/discover'")
      && settings.includes("method: 'POST'"),
    'CI/CD resource loading must post tokens to the authenticated discovery endpoint',
  );
  assert.ok(
    settings.includes('function toggleCiManualMode(button)')
      && settings.includes("item.dataset.ciManual !== '1'")
      && settings.includes('option.textContent = row.label || row.value'),
    'CI/CD discovery must retain manual entry and build dropdown labels as text',
  );
  assert.ok(
    settings.includes('class="ci-config-id"')
      && settings.includes('class="ci-token-key"')
      && settings.includes('configId: item.querySelector(\'.ci-config-id\').value || undefined')
      && settings.includes('originalResource: item.querySelector(\'.ci-original-resource\').value || undefined')
      && settings.includes('row[tokenKey] = token || undefined')
      && settings.includes("uniqueConfigItems(projects, ['provider', 'configId', 'name', 'repo', 'projectId', 'projectPath'])"),
    'CI/CD rows must persist their stable configId through settings collection and deduplication',
  );
  const cicdDiscoveryRouteStart = server.indexOf("app.post('/api/cicd/discover'");
  const cicdDiscoveryRoute = server.slice(cicdDiscoveryRouteStart, server.indexOf("app.post('/api/config'", cicdDiscoveryRouteStart));
  assert.ok(cicdDiscoveryRouteStart >= 0, 'the authenticated CI/CD discovery route must exist');
  assert.ok(
    cicdDiscoveryRoute.includes("sessionRole(req) !== 'admin'")
      && cicdDiscoveryRoute.includes('storedCiProjectForDiscovery({ provider, configId, originalResource })')
      && cicdDiscoveryRoute.includes('discoverCiProjects({ provider, token, baseUrl })'),
    'CI/CD discovery must be admin-only and resolve masked tokens by stable config identity',
  );
  const ciStoredLookupStart = server.indexOf('function ciProjectProvider');
  const ciStoredLookupSource = server.slice(ciStoredLookupStart, cicdDiscoveryRouteStart);
  const ciStoredLookupContext = {
    config: { cicd: {} },
    ciConfigProjects: () => [
      { provider: 'github', repo: 'legacy/shared-resource', token: 'github-secret' },
      { provider: 'gitlab', projectId: 'legacy/shared-resource', token: 'gitlab-secret' },
      { configId: 'modern-id', provider: 'github', repo: 'modern/resource', token: 'modern-secret' },
    ],
  };
  vm.runInNewContext(
    `${ciStoredLookupSource}\n`
      + `globalThis.legacyCiMatch = storedCiProjectForDiscovery({ provider: 'github', configId: 'new-ui-config-id', originalResource: 'legacy/shared-resource' });`,
    ciStoredLookupContext,
  );
  assert.strictEqual(
    ciStoredLookupContext.legacyCiMatch?.token,
    'github-secret',
    'a legacy CI row without configId must fall back to exact provider + originalResource when the UI supplies a new unmatched configId',
  );
  vm.runInNewContext(
    `globalThis.modernCiMismatch = storedCiProjectForDiscovery({ provider: 'github', configId: 'different-id', originalResource: 'modern/resource' });`,
    ciStoredLookupContext,
  );
  assert.strictEqual(ciStoredLookupContext.modernCiMismatch, null, 'an unmatched configId must not borrow a modern CI row token through resource fallback');
  assert.ok(settings.includes("result.truncated") && settings.includes('First 1000 resources loaded; use manual entry for others'), 'truncated CI/CD discovery must warn that manual entry remains available');
  const collectPerformanceSource = settings.match(/function collectPerformanceConfig\(currentConfig, lowIoMode\) \{[\s\S]*?\n\}/)?.[0];
  assert.ok(collectPerformanceSource, 'settings must collect performance options through a testable merge helper');
  const performanceContext = {};
  vm.runInNewContext(`${collectPerformanceSource}\n` +
    `globalThis.result = collectPerformanceConfig({ performance: { lowIoMode: false, collectorConcurrency: 6, refreshIntervals: { snmp: 30, veeam: 60 }, futureOption: 'keep' } }, true);`, performanceContext);
  assert.strictEqual(performanceContext.result.lowIoMode, true, 'Save & Apply must update low-I/O mode');
  assert.strictEqual(performanceContext.result.collectorConcurrency, 6, 'Save & Apply must preserve collector concurrency');
  assert.strictEqual(JSON.stringify(performanceContext.result.refreshIntervals), JSON.stringify({ snmp: 30, veeam: 60 }), 'Save & Apply must preserve per-platform refresh intervals');
  assert.strictEqual(performanceContext.result.futureOption, 'keep', 'Save & Apply must preserve future performance options it does not render');
  assert.match(settings, /cfg\.performance = collectPerformanceConfig\(\r?\n\s+window\._settingsConfig,/, 'the settings collector must merge the loaded performance section');
  assert.ok(readme.includes('does not currently bundle an official Helm chart') && readme.includes('mountPath: /app/data') && readme.includes('replicas: 1') && readme.includes('type: Recreate') && readme.includes('maxSurge: 0') && readme.includes('maxUnavailable: 1'), 'Helm guidance must document the supported single-writer persistent deployment');
  assert.ok(readme.includes('collector work every 15 seconds') && readme.includes('over SSE') && readme.includes('performance.refreshIntervals') && readme.includes('snmp: 30') && readme.includes('cloudflare: 60'), 'Helm guidance must explain refresh delivery and recommended per-platform intervals');
  assert.ok(settings.includes("? ['snmp', 'unifi']") && settings.includes("['synology', 'mikrotik'].includes(opts.platformToggle) ? ['snmp']"), 'brand SNMP toggles must persist through the shared collector');
  assert.ok(server.includes("backgroundRefresh({ force: true, only: connectingPlatforms })"), 'settings saves must refresh only platforms whose connection config changed');
  assert.ok(server.includes("if (connectingPlatforms.has('proxmox') || !cache.data.proxmox)"), 'unrelated settings saves must preserve current Proxmox runtime data');
  assert.ok(server.includes('ensureAgentDerivedCacheCurrent();') && server.includes("broadcastStatusEvent('updated')") && /function refreshAgentCacheAfterRemoval\(\) \{\r?\n\s+refreshAgentDerivedCache\(\);/.test(server), 'agent additions, reports and removals must invalidate and broadcast the derived sidebar state');
  assert.ok(server.includes('function acknowledgePendingAgentRevision()') && server.includes('const pendingInstall = agents.listPendingInstalls().some') && server.includes('if (pendingInstall) acknowledgePendingAgentRevision();'), 'pending Settings rows must advance the agent revision without rebuilding configured dashboard data');
  assert.ok((settings.match(/class="btn-sm platform-add"/g) || []).length >= 5, 'non-standard platform add buttons must participate in the lock');
}

async function testAgentRemovalActions() {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'agents.html'), 'utf8');
  const elements = {};
  const requests = [];
  const ui = {
    window: { addEventListener() {} },
    document: {
      addEventListener() {},
      getElementById: id => elements[id] ||= { classList: { add() {}, remove() {} }, focus() {} },
    },
    OmniI18n: { t: key => key, currentLang: () => 'en' },
    fetch: async (url, options) => {
      requests.push([url, options.method, JSON.parse(options.body)]);
      return Response.json({ ok: true });
    },
  };
  vm.runInNewContext(html.slice(html.indexOf('function currentLang()'), html.lastIndexOf('\napplyLanguage();')), ui);
  const offline = { id: 'desktop-old', name: 'DESKTOP', platform: 'windows', online: false, connecting: false };
  const online = { ...offline, id: 'desktop-new', online: true, agentVersion: '1.4.4' };
  const row = (agent, admin = true) => ui.agentRowHtml(agent, '1.4.4', admin);
  assert.match(row(offline), /Check \/ repair/);
  assert.match(row(offline), /'record'\)">Delete record/);
  assert.doesNotMatch(row(offline), /Uninstall/);
  assert.doesNotMatch(row(offline, false), /Delete record/);
  assert.doesNotMatch(row({ ...offline, connecting: true }), /Delete record/);
  assert.doesNotMatch(row(online), /Delete record/);
  assert.match(row(online), /'uninstall'\)"/);
  assert.doesNotMatch(row({ ...online, agentVersion: '1.3.2' }), /removeAgent\(/);

  const cached = { agents: [offline, online] };
  const btn = { focus() {}, textContent: 'Delete record' };
  let refreshes = 0;
  Object.assign(ui, {
    authHeaders: () => ({}), readAgentsCache: () => cached, writeAgentsCache() {}, renderAgents() {},
    loadAgents: () => { refreshes++; },
  });
  const remove = () => ui.removeAgent(offline.id, offline.name, btn, 'record');
  let action = remove();
  assert.match(elements['remove-agent-target'].textContent, /desktop-old/);
  assert.match(elements['remove-agent-note'].textContent, /No uninstall command/);
  ui.closeAgentRemovalModal(false);
  await action;
  assert.strictEqual(requests.length, 0);

  const post = ui.fetch;
  ui.fetch = async () => Response.json({ error: 'Agent reconnected' }, { status: 409 });
  action = remove();
  ui.closeAgentRemovalModal(true);
  await action;
  assert.strictEqual(elements.msg.textContent, 'Agent reconnected');
  assert.strictEqual(btn.disabled, false);
  assert.strictEqual(btn.textContent, 'Delete record');
  assert.deepStrictEqual(cached.agents, [offline, online]);

  ui.fetch = post;
  action = remove();
  ui.closeAgentRemovalModal(true);
  await action;
  assert.deepStrictEqual(requests, [['/api/agent/remove', 'POST', { id: offline.id }]]);
  assert.deepStrictEqual(cached.agents, [online]);
  assert.strictEqual(refreshes, 1);
  assert.strictEqual(elements.msg.textContent, 'Agent record removed');

  action = ui.removeAgent(online.id, online.name, btn, 'uninstall');
  assert.strictEqual(elements['remove-agent-confirm'].textContent, 'Yes');
  assert.strictEqual(requests.length, 1);
  ui.closeAgentRemovalModal(true);
  await action;
  assert.deepStrictEqual(requests[1], ['/api/agent/uninstall', 'POST', { id: online.id }]);
}

function testAgentRetirement() {
  const root = path.join(__dirname, '..');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnisight-agent-retire-'));
  const agentsPath = path.join(tempDir, 'agents.yaml');
  const script = `
    const assert = require('assert');
    const fs = require('fs');
    const yaml = require('js-yaml');
    const agents = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'agents.js'))});
    const source = fs.readFileSync('server.js', 'utf8');
    const route = source.slice(source.indexOf("app.post('/api/agent/remove'"), source.indexOf("app.get('/api/logs'"));
    let remove;
    require('vm').runInNewContext(route, {
      app: { post: (url, handler) => { remove = handler; } },
      agents, sessionRole: req => req.role, auditEvent() {}, refreshAgentCacheAfterRemoval() {},
      acknowledgePendingAgentRevision() {}, cache: {}, withRequestUiPreferences() {},
    });
    function removeStatus(id, role = 'admin') {
      const res = { code: 200, status(code) { this.code = code; return this; }, json() {} };
      remove({ body: { id }, role }, res);
      return res.code;
    }
    const desktop = { id: 'win11-old', hostname: 'DESKTOP', platform: 'windows', role: 'windows' };
    agents.handleReport(desktop);
    assert.strictEqual(removeStatus(desktop.id), 409, 'a reconnected agent must survive stale confirmation');
    agents.flushSaves();
    agents.reload();
    assert.strictEqual(removeStatus(desktop.id), 409, 'startup grace is not an offline state');
    agents.findAgent(desktop.id)._connectingUntil = 0;
    assert.strictEqual(removeStatus(desktop.id, 'operator'), 403);
    assert.strictEqual(removeStatus(desktop.hostname), 404, 'hostnames cannot substitute for record IDs');
    assert.strictEqual(removeStatus(desktop.id), 200);
    agents.reload();
    assert.strictEqual(agents.findAgent(desktop.id), null);
    assert.strictEqual(removeStatus(desktop.id), 404);
    agents.handleReport(desktop);
    assert.strictEqual(agents.listAgents()[0].online, true, 'record removal must allow future reports');
    assert.strictEqual(removeStatus(agents.addPendingInstall('linux').id), 200);
    const report = { id: 'retire-test', hostname: 'retire-test', platform: 'windows', role: 'windows', agentVersion: '1.4.1', interval: 15 };
    agents.handleReport(report);
    const stored = agents.findAgent('retire-test');
    assert.ok(stored);
    const lastSeen = stored.lastSeen;
    assert.deepStrictEqual(agents.reportStatus('missing-agent', lastSeen), { known: false, fresh: false, lastSeen: null, ageSeconds: null, staleAfterSeconds: null });
    assert.strictEqual(agents.reportStatus('retire-test', lastSeen + 47499).fresh, true);
    const stale = agents.reportStatus('retire-test', lastSeen + 47500);
    assert.strictEqual(stale.fresh, false);
    assert.strictEqual(stale.ageSeconds, 47);
    assert.strictEqual(stale.staleAfterSeconds, 47.5);
    assert.deepStrictEqual(agents.reportStatus('retire-test', lastSeen + 14 * 60 * 60 * 1000), { known: true, fresh: false, lastSeen, ageSeconds: 14 * 60 * 60, staleAfterSeconds: 47.5 });
    const realDateNow = Date.now;
    Date.now = () => lastSeen + 14 * 60 * 60 * 1000;
    try {
      assert.strictEqual(agents.listAgents().find(a => a.id === 'retire-test').online, false, 'a stale report must make the dashboard-facing agent row offline even when the Windows service process is still running');
    } finally {
      Date.now = realDateNow;
    }
    assert.strictEqual(agents.findAgent('retire-test').lastSeen, lastSeen, 'reading report status must not create a heartbeat');
    assert.strictEqual(agents.retireAgent('retire-test'), true);
    assert.strictEqual(agents.findAgent('retire-test'), null);
    assert.throws(() => agents.handleReport(report), /uninstall is in progress/);
    const saved = yaml.load(fs.readFileSync(process.env.OMNISIGHT_AGENTS_PATH, 'utf8')) || {};
    assert.strictEqual(saved['retire-test'], undefined);
  `;
  try {
    execFileSync(process.execPath, ['-e', script], {
      cwd: root,
      env: { ...process.env, OMNISIGHT_AGENTS_PATH: agentsPath },
      stdio: 'pipe',
    });
  } finally {
    try { fs.unlinkSync(agentsPath); } catch {}
    try { fs.rmdirSync(tempDir); } catch {}
  }
}

function testPendingAgentIsolation() {
  const root = path.join(__dirname, '..');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omnisight-agent-pending-'));
  const agentsPath = path.join(tempDir, 'agents.yaml');
  const script = `
    const assert = require('assert');
    const agents = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'agents.js'))});
    const kinds = ['linux', 'windows', 'proxmox', 'docker'];
    const cancelled = agents.addPendingInstall('linux');
    assert.strictEqual(agents.removeAgent(cancelled.id), true, 'a pending Settings row must remain cancellable through the shared remove endpoint');
    assert.strictEqual(agents.listPendingInstalls().length, 0);
    assert.strictEqual(agents.hasLinux(), false, 'cancelling an uninstalled agent must not change platform presence');
    const pending = kinds.map(kind => agents.addPendingInstall(kind));

    assert.deepStrictEqual(agents.listPendingInstalls().map(row => row.kind).sort(), [...kinds].sort(), 'pending installs must remain visible to the Settings agent list');
    assert.strictEqual(agents.hasLinux(), false, 'a pending Linux install must not configure the Linux dashboard');
    assert.strictEqual(agents.hasWindows(), false, 'a pending Windows install must not configure the Windows dashboard');
    assert.strictEqual(agents.hasPve(), false, 'a pending Proxmox install must not configure the Proxmox dashboard');
    assert.strictEqual(agents.hasDocker(), false, 'a pending Docker install must not configure the Docker dashboard');
    assert.deepStrictEqual(agents.getAllAgentData(), [], 'pending Linux installs must stay out of platform collector rows');
    assert.deepStrictEqual(agents.getWindowsData(), [], 'pending Windows installs must stay out of platform collector rows');
    assert.deepStrictEqual(agents.getDockerData(), [], 'pending Docker installs must stay out of platform collector rows');
    assert.deepStrictEqual(agents.getProxmoxData(), { clusterSummary: null, nodes: [], ceph: null, clusters: [] }, 'pending Proxmox installs must stay out of platform collector rows');

    agents.handleReport({ id: 'linux-real', hostname: 'linux-real', platform: 'linux', role: 'linux', interval: 15 });
    assert.strictEqual(agents.hasLinux(), true, 'the first real Linux report must configure the platform');
    assert.strictEqual(agents.getAllAgentData().length, 1);
    assert.ok(!agents.listPendingInstalls().some(row => row.kind === 'linux'), 'a real Linux report must clear its pending Settings row');

    agents.handleReport({ id: 'windows-real', hostname: 'windows-real', platform: 'windows', role: 'windows', interval: 15 });
    assert.strictEqual(agents.hasWindows(), true, 'the first real Windows report must configure the platform');
    assert.strictEqual(agents.getWindowsData().length, 1);
    assert.ok(!agents.listPendingInstalls().some(row => row.kind === 'windows'), 'a real Windows report must clear its pending Settings row');

    agents.handleReport({ id: 'docker-real', hostname: 'docker-real', platform: 'linux', role: 'docker', interval: 15, docker: { containers: [] } });
    assert.strictEqual(agents.hasDocker(), true, 'the first real Docker report must configure the platform');
    assert.strictEqual(agents.getDockerData().length, 1);
    assert.ok(!agents.listPendingInstalls().some(row => row.kind === 'docker'), 'a real Docker report must clear its pending Settings row');

    agents.handleReport({
      id: 'proxmox-real', hostname: 'proxmox-real', platform: 'proxmox', role: 'proxmox', interval: 15,
      pve: { node: 'proxmox-real', resources: [{ type: 'node', node: 'proxmox-real', status: 'online', maxcpu: 4, maxmem: 8589934592, mem: 1073741824 }] },
    });
    assert.strictEqual(agents.hasPve(), true, 'the first real Proxmox report must configure the platform');
    assert.strictEqual(agents.getProxmoxData().nodes.length, 1);
    assert.ok(!agents.listPendingInstalls().some(row => row.kind === 'proxmox'), 'a real Proxmox report must clear its pending Settings row');
    assert.strictEqual(agents.listPendingInstalls().length, 0);
    assert.ok(pending.every(row => row.id), 'pending Settings rows must retain removable ids');
    agents.flushSaves();
  `;
  try {
    execFileSync(process.execPath, ['-e', script], {
      cwd: root,
      env: { ...process.env, OMNISIGHT_AGENTS_PATH: agentsPath },
      stdio: 'pipe',
    });
  } finally {
    try { fs.unlinkSync(agentsPath); } catch {}
    try { fs.rmdirSync(tempDir); } catch {}
  }
}

function testRequestDiagnostics() {
  const {
    agentCommandWaitMs,
    requestSlowLimitMs,
    requestDiagnosticKind,
    requestDisconnectDiagnosticKind,
  } = require('../src/requestDiagnostics');
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.strictEqual(agentCommandWaitMs(undefined), 10000, 'missing agent wait must retain the 10s default');
  assert.strictEqual(agentCommandWaitMs(0), 10000, 'zero agent wait must retain the existing 10s fallback');
  assert.strictEqual(agentCommandWaitMs(-5), 1000, 'agent wait must be clamped to at least 1s');
  assert.strictEqual(agentCommandWaitMs(15), 15000, 'agent wait must remain expressed in seconds');
  assert.strictEqual(agentCommandWaitMs(90), 55000, 'agent wait must be clamped to at most 55s');

  const normalApiLimit = requestSlowLimitMs('/api/status', { slowApiMs: 1500, slowRequestMs: 5000 });
  const longPollLimit = requestSlowLimitMs('/api/agent/commands', {
    status: 200,
    slowApiMs: 1500,
    slowRequestMs: 5000,
    expectedWaitMs: agentCommandWaitMs(15),
  });
  assert.strictEqual(normalApiLimit, 1500, 'ordinary API requests must retain the normal slow threshold');
  assert.strictEqual(longPollLimit, 16500, 'expected long-polls must receive the normal API processing budget as grace');
  assert.strictEqual(requestDiagnosticKind(200, 15001, longPollLimit), '', 'a healthy 15s long-poll must not emit a slow warning');
  assert.strictEqual(requestDiagnosticKind(200, 16500, longPollLimit), 'slow', 'a long-poll that exceeds its wait budget and grace must still warn');
  assert.strictEqual(requestDiagnosticKind(503, 1, longPollLimit), 'error', 'server errors must be logged regardless of the long-poll threshold');
  assert.strictEqual(requestDiagnosticKind(200, 1500, normalApiLimit), 'slow', 'ordinary slow API warnings must remain unchanged');
  assert.strictEqual(requestSlowLimitMs('/api/agent/commands', {
    status: 403,
    slowApiMs: 1500,
    slowRequestMs: 5000,
    expectedWaitMs: agentCommandWaitMs(55),
  }), 1500, 'failed agent requests must not receive a long-poll allowance');

  assert.strictEqual(requestDisconnectDiagnosticKind('aborted'), 'aborted', 'ordinary aborted requests must remain diagnostic events');
  assert.strictEqual(requestDisconnectDiagnosticKind('closed'), 'closed', 'ordinary unfinished response closes must remain diagnostic events');
  assert.strictEqual(requestDisconnectDiagnosticKind('closed', { alreadyHandled: true }), '', 'one request disconnect must only be logged once');
  let disconnectHandled = false;
  const abortedKind = requestDisconnectDiagnosticKind('aborted', { alreadyHandled: disconnectHandled });
  disconnectHandled = !!abortedKind;
  const closedKind = requestDisconnectDiagnosticKind('closed', { alreadyHandled: disconnectHandled });
  assert.deepStrictEqual([abortedKind, closedKind], ['aborted', ''], 'an aborted-then-closed request lifecycle must produce exactly one diagnostic event');
  assert.strictEqual(requestDisconnectDiagnosticKind('aborted', { expectedDisconnect: true }), '', 'established long-lived streams must allow expected request aborts');
  assert.strictEqual(requestDisconnectDiagnosticKind('closed', { expectedDisconnect: true }), '', 'established long-lived streams must allow expected response closes');
  assert.strictEqual(requestDisconnectDiagnosticKind('aborted', { finished: true }), '', 'finished responses must not emit disconnect warnings');
  assert.strictEqual(requestDisconnectDiagnosticKind('closed', { writableEnded: true }), '', 'ended responses must not emit disconnect warnings');
  assert.strictEqual(requestDisconnectDiagnosticKind('unknown'), '', 'unknown terminal events must not become disconnect warnings');

  assert.ok(server.includes('const waitMs = agentCommandWaitMs(req.query.wait);') && server.includes('res.locals.diagnosticExpectedWaitMs = waitMs;'), 'the command route must publish its normalized wait budget to diagnostics');
  assert.ok(server.includes('expectedWaitMs: res.locals?.diagnosticExpectedWaitMs') && server.includes('const kind = requestDiagnosticKind(status, ms, slowLimit);'), 'the HTTP finish logger must use the route-aware diagnostic decision');
  assert.ok(server.includes("req.on('aborted', () => emitDisconnectDiagnostic('aborted'));") && server.includes("res.on('close', () => emitDisconnectDiagnostic('closed'));"), 'request aborts and response closes must share one deduplicated terminal diagnostic path');
  assert.ok(server.includes('expectedDisconnect: res.locals?.diagnosticExpectedDisconnect === true') && server.includes('disconnectHandled = true;'), 'disconnect diagnostics must honor expected stream closes and remember the first terminal event');
  const statusStreamSource = server.slice(server.indexOf("app.get('/api/status/stream'"), server.indexOf("app.get('/api/refresh'"));
  assert.ok(statusStreamSource.includes('res.locals.diagnosticExpectedDisconnect = true;'), 'the status stream must mark established client disconnects as expected');
  const helloWriteIndex = statusStreamSource.indexOf("write(`event: status");
  const expectedDisconnectIndex = statusStreamSource.indexOf('res.locals.diagnosticExpectedDisconnect = true;');
  assert.ok(helloWriteIndex >= 0 && expectedDisconnectIndex > helloWriteIndex, 'the status stream must only allow expected disconnects after writing its hello event');
}

async function run() {
  await testQnap();
  await testQnapVolumeUsage();
  await testPbs();
  testDockerAndDockhand();
  await testDockhandEnvironments();
  testSynologyCpuCounters();
  testProxmoxInstances();
  testProxmoxGuestFsInfo();
  testProxmoxClusterStatus();
  testVmwareInventoryNormalization();
  await testVmwareSoapFlow();
  testCephNormalization();
  testLatestStableVersion();
  testFullBackupEmptyFileCompatibility();
  await testConfigExportPassword();
  testPlatformAvailability();
  testUiPreferenceScoping();
  testPendingAgentIsolation();
  await testAgentRemovalActions();
  testAgentRetirement();
  testRequestDiagnostics();
  testTopologyProxmoxGuestRows();
  testTopologyLinkPorts();
  testCloudflareResourceNotificationRendering();
  testStaticRegressions();
  console.log('smoke ok — issue regressions: #4 #5 #6 #7 #9 #10 #12 #18 #20 #22 #23 #24 #25 #27 #29');
}

module.exports = { run };
if (require.main === module) run().catch(err => { console.error(err); process.exit(1); });
