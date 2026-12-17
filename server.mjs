import * as agents from './agents.mjs';
import { createServer } from 'node:http';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { startActivityMonitor, hooksAreTrusted } from './activity.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(here, 'public');
const dataDir = path.join(here, 'data');
const currentFile = path.join(dataDir, 'current.json');
const historyFile = path.join(dataDir, 'history.json');
const accessKeyFile = path.join(dataDir, 'access-key.txt');

const port = positiveInteger(process.env.PORT, 8765);
const host = process.env.HOST || '127.0.0.1';
const refreshMinutes = positiveInteger(process.env.REFRESH_MINUTES, 1);
const staleMinutes = positiveInteger(process.env.STALE_MINUTES, 15);
const historyDays = positiveInteger(process.env.HISTORY_DAYS, 90);
const codexBin = process.env.CODEX_BIN || 'codex';
const lanMode = !isLoopbackHost(host);

let accessKey = '';
let issue="",busy=false;
let lastSnapshot = await loadJson(currentFile, null);
let history = await loadJson(historyFile, []);

await mkdir(dataDir, { recursive: true, mode: 0o700 });
await chmod(dataDir, 0o700);
if (lanMode) accessKey = await loadOrCreateAccessKey();
const hookScriptPath = path.join(here, 'status_hook.py');
const activity = startActivityMonitor(path.join(dataDir, 'activity.json'));

function positiveInteger(value, fallback) {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function isLoopbackHost(value) {
  return ['127.0.0.1', 'localhost', '::1'].includes(value);
}

async function loadJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

async function loadOrCreateAccessKey() {
  try {
    const existing = (await readFile(accessKeyFile, 'utf8')).trim();
    if (existing) return existing;
  } catch {
    // A key is created below on first LAN launch.
  }
  const generated = crypto.randomBytes(18).toString('base64url');
  await writeFile(accessKeyFile, `${generated}\n`, { mode: 0o600 });
  return generated;
}

function clampPercent(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.min(100, parsed)) : null;
}

function windowKind(minutes) {
  if (minutes >= 240 && minutes <= 360) return 'five-hour';
  if (minutes >= 9900 && minutes <= 10260) return 'weekly';
  return 'other';
}

function windowLabel(kind, minutes) {
  if (kind === 'five-hour') return '5 小时额度';
  if (kind === 'weekly') return '每周额度';
  if (!minutes) return 'Codex 额度';
  if (minutes % 1440 === 0) return `${minutes / 1440} 天额度`;
  if (minutes % 60 === 0) return `${minutes / 60} 小时额度`;
  return `${minutes} 分钟额度`;
}

function normalizeWindow(window, slot) {
  if (!window || typeof window !== 'object') return null;
  const durationMinutes = Number(window.windowDurationMins);
  if(typeof window.usedPercent!=="number"||window.usedPercent<0||window.usedPercent>100)return null; const usedPercent = clampPercent(window.usedPercent);
  if (!Number.isFinite(durationMinutes) || usedPercent === null) return null;
  const kind = windowKind(durationMinutes);
  const resetsAt = Number(window.resetsAt);
  return {
    id: `${kind}-${slot}-${durationMinutes}`,
    kind,
    label: windowLabel(kind, durationMinutes),
    durationMinutes,
    usedPercent,
    remainingPercent: Math.round((100 - usedPercent) * 10) / 10,
    resetsAt: Number.isFinite(resetsAt) && resetsAt > 0 ? resetsAt : null
  };
}

function normalizeRateLimits(result) {
  const preferred = result?.rateLimitsByLimitId?.codex ?? result?.rateLimits;
  if (!preferred || typeof preferred !== 'object') {
    throw new Error('Codex 未返回可展示的额度窗口。');
  }

  const windows = [
    normalizeWindow(preferred.primary, 'primary'),
    normalizeWindow(preferred.secondary, 'secondary')
  ].filter(Boolean);

  if (windows.length === 0) throw new Error('Codex 未返回可展示的额度窗口。');

  const order = { 'five-hour': 0, weekly: 1, other: 2 };
  windows.sort((a, b) => order[a.kind] - order[b.kind] || a.durationMinutes - b.durationMinutes);

  return {
    updatedAt: new Date().toISOString(),
    source: 'codex-app-server',
    planType: preferred.planType ?? result?.planType ?? null,
    windows
  };
}

let client=null
function connect(){
 const proc=spawn(codexBin,['app-server','--stdio'],{stdio:['pipe','pipe','ignore']})
 let id=0,buffer='',closed=false
 const waiting=new Map()
 function close(error=new Error('服务退出')){
  if(closed)return
  closed=true
  if(client?.proc===proc)client=null
  for(const x of waiting.values()){clearTimeout(x.timer);x.reject(error)}
  waiting.clear()
  proc.stdin.destroy()
  if(proc.exitCode===null&&proc.pid){
   proc.kill()
   setTimeout(()=>{if(proc.exitCode===null&&!proc.signalCode)proc.kill('SIGKILL')},2500).unref()
  }
 }
 function send(msg){proc.stdin.write(JSON.stringify(msg)+'\n')}
 function call(method,params,ms=30000){
  if(closed)return Promise.reject(new Error('服务退出'))
  const seq=++id
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{waiting.delete(seq);reject(new Error(method==='initialize'?'启动超时':'查询超时'))},ms)
   waiting.set(seq,{resolve,reject,timer})
   send({id:seq,method,params})
  })
 }
 proc.on('error',()=>close());proc.on('exit',()=>close());proc.stdin.on('error',()=>close())
 proc.stdout.setEncoding('utf8')
 proc.stdout.on('data',chunk=>{
  buffer+=chunk
  const lines=buffer.split('\n');buffer=lines.pop()
  for(const l of lines){
   let m;try{m=JSON.parse(l)}catch{continue}
   const x=waiting.get(m.id);if(!x||m.method)continue
   clearTimeout(x.timer);waiting.delete(m.id)
   if(m.error)x.reject(new Error('请求被拒'));else x.resolve(m.result)
  }
 })
 const ready=call('initialize',{clientInfo:{name:'codex-mobile-monitor',title:'Codex Mobile Monitor',version:'1.1.0'},capabilities:{experimentalApi:true}},45000).then(()=>{
  send({method:'initialized',params:{}})
  call('hooks/list',{cwds:[here]},10000).then(h=>activity.configure(hooksAreTrusted(h,hookScriptPath))).catch(()=>{})
 })
 return {proc,ready,call,close}
}
process.once('SIGTERM',()=>{client?.close();process.exit(0)})
async function readCodexLimits(){
 const c=client??=connect()
 try{
  await c.ready
  const r=await c.call('account/rateLimits/read',{excludeResetCreditDetails:true})
  return normalizeRateLimits(r)
 }catch(e){c.close();throw e}
}
function snapshotForBrowser() {
  const now = Date.now();
  const freshAt = lastSnapshot?.updatedAt ? Date.parse(lastSnapshot.updatedAt) : NaN;
  const isStale = !!issue || !Number.isFinite(freshAt) || now < freshAt || now - freshAt > 135000;
  const hasData = Array.isArray(lastSnapshot?.windows) && lastSnapshot.windows.length > 0;
  return {
    issue, generatedAt: new Date().toISOString(),
    refreshMinutes,
    staleMinutes,
    hasData,
    status: hasData ? (isStale ? 'stale' : 'ready') : 'unavailable',
    updatedAt: lastSnapshot?.updatedAt ?? null,
    windows: hasData && !isStale ? lastSnapshot.windows : []
  };
}

async function persistSnapshot(snapshot) {
  lastSnapshot = snapshot;
  const cutoff = Date.now() - historyDays * 86400_000;
  history.push({ updatedAt: snapshot.updatedAt, windows: snapshot.windows });
  history = history.filter((sample) => Date.parse(sample.updatedAt) >= cutoff);
  await Promise.all([
    writeFile(currentFile, `${JSON.stringify(snapshot, null, 2)}\n`, { mode: 0o600 }),
    writeFile(historyFile, `${JSON.stringify(history, null, 2)}\n`, { mode: 0o600 })
  ]);
}

let failures=0,retryAt=0;
async function refresh() {
  if(Date.now()<retryAt)return;
  if(busy)return; busy=true;
  try {
    await persistSnapshot(await readCodexLimits()); issue=""; failures=0;retryAt=0;
    console.log(`[${new Date().toLocaleTimeString('zh-CN')}] Codex 额度已更新。`);
  } catch (err) {
    issue=['查询超时','启动超时','请求被拒','服务退出'].includes(err.message)?err.message:'读取失败'; if(++failures>=2)retryAt=Date.now()+240000;
    console.warn(issue);
    console.warn(`[${new Date().toLocaleTimeString('zh-CN')}] 未能更新 Codex 额度；保留上一次可用数据。`);
  } finally {busy=false}
}

function localNetworkAddress() {
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal) return address.address;
    }
  }
  return null;
}

function isAuthorized(requestUrl) {
  return !lanMode || requestUrl.searchParams.get('k') === accessKey;
}

function contentType(file) {
  if (file.endsWith('.html')) return 'text/html; charset=utf-8';
  if (file.endsWith('.css')) return 'text/css; charset=utf-8';
  if (file.endsWith('.js')) return 'text/javascript; charset=utf-8';
  return 'application/octet-stream';
}

const publishedFiles = new Map([
  ['/', 'index.html'],
  ['/index.html', 'index.html'],
  ['/style.css', 'style.css'],
  ['/app.js', 'app.js']
]);

const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");

  function send(status, type, body = '') {
    response.writeHead(status, { 'Content-Type': type });
    response.end(request.method === 'HEAD' ? undefined : body);
  }

  if (!['GET', 'HEAD'].includes(request.method)) {
    response.setHeader('Allow', 'GET, HEAD');
    send(405, 'text/plain; charset=utf-8', '此看板只支持读取。');
    return;
  }

  let requestUrl;
  try {
    // The Host header is untrusted and is not needed to select local files.
    requestUrl = new URL(request.url ?? '/', 'http://localhost');
  } catch {
    send(400, 'text/plain; charset=utf-8', '无效请求。');
    return;
  }
  const isProtectedRoute = ['/', '/index.html', '/api/status', '/api/activity'].includes(requestUrl.pathname);
  if (isProtectedRoute && !isAuthorized(requestUrl)) {
    send(403, 'text/plain; charset=utf-8', '此看板仅供已配对的手机访问。');
    return;
  }
  if (requestUrl.pathname === '/api/status') {
    send(200, 'application/json; charset=utf-8', JSON.stringify(snapshotForBrowser()));
    return;
  }
  if (requestUrl.pathname === '/api/activity') {
    send(200, 'application/json; charset=utf-8', JSON.stringify({...activity.snapshot(),agents:agents.snapshot()}));
    return;
  }
  const relative = publishedFiles.get(requestUrl.pathname);
  if (!relative) {
    send(404, 'text/plain; charset=utf-8', '未找到页面。');
    return;
  }
  const file = path.join(publicDir, relative);
  try {
    const body = await readFile(file);
    send(200, contentType(file), body);
  } catch {
    send(404, 'text/plain; charset=utf-8', '未找到页面。');
  }
});

server.listen(port, host, async () => {
  agents.start();
  const localUrl = `http://127.0.0.1:${port}${lanMode ? "/?k="+accessKey : ""}`;
  console.log(`AI 工作看板已启动：${localUrl}`);
  if (lanMode) {
    const address = localNetworkAddress();
    if (address) console.log(`手机访问地址：http://${address}:${port}/?k=${accessKey}`);
  }
  void refresh();
  setInterval(refresh, refreshMinutes * 60_000).unref();
});
