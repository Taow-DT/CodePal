// 语音识别管理器：懒启动一个常驻 Python 进程（FunASR Paraformer），复用它处理所有请求
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const CONFIG_FILE = path.join(__dirname, 'config.json');

function asrConfig() {
  try {
    const c = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    return c.asr || {};
  } catch (e) {
    return {};
  }
}

let child = null;
let starting = null;
let ready = false;
let buf = '';
let seq = 0;
const pending = new Map();
let pythonUsed = '';
let loadSeconds = null;
let lastError = '';

function pythonCandidates(c) {
  const list = [];
  if (c.python) list.push(c.python);
  list.push(
    'E:/py3.11/python.exe',
    'C:/Python311/python.exe',
    'python',
    'python3'
  );
  return list;
}

// 只挑「能 import funasr_onnx」的解释器，避免用系统的 3.13 跑到一半报缺包
// 注意：偶发 status=5（并发探测 / 杀软扫盘扫到 python.exe）不是真的缺包，必须重试一次，
// 否则会把可用的解释器判成不可用，导致整个语音功能不可用。
function probePython(p) {
  let last = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = spawnSync(p, ['-c', 'import funasr_onnx'], { timeout: 30000, windowsHide: true, encoding: 'utf8' });
      const why = r.status === 0 ? 'ok'
        : (r.error ? 'error=' + r.error.message : 'status=' + r.status + ' ' + String(r.stderr || '').trim().split('\n').pop());
      console.log('[asr] 探测 Python: ' + p + ' -> ' + why + (attempt ? ' (第' + (attempt + 1) + '次)' : ''));
      if (r.status === 0) return p;
      last = why;
    } catch (e) {
      last = 'exception=' + e.message;
      console.log('[asr] 探测 Python 异常: ' + p + ' -> ' + e.message);
    }
  }
  return null;
}

function pickPython(c) {
  if (pickPython._cache) return pickPython._cache;
  for (const p of pythonCandidates(c)) {
    const ok = probePython(p);
    if (ok) {
      pickPython._cache = ok;
      return ok;
    }
  }
  return null;
}

function rejectAll(err) {
  for (const [, p] of pending) {
    clearTimeout(p.timer);
    p.reject(err);
  }
  pending.clear();
}

function start() {
  if (starting) return starting;
  const c = asrConfig();
  if (c.enabled === false) return Promise.reject(new Error('语音输入已在 server/config.json 中关闭'));

  const py = pickPython(c);
  if (!py) {
    return Promise.reject(new Error(
      '找不到装有 funasr_onnx 的 Python。请执行：E:/py3.11/python.exe -m pip install funasr-onnx sherpa-onnx，或在 server/config.json 的 asr.python 里指定解释器路径'
    ));
  }
  pythonUsed = py;

  const daemonPath = path.isAbsolute(c.daemon || '')
    ? c.daemon
    : path.resolve(__dirname, c.daemon || '../asr/asr_daemon.py');
  const modelDir = path.isAbsolute(c.modelDir || '')
    ? c.modelDir
    : path.resolve(__dirname, c.modelDir || '../asr/funasr-model');

  if (!fs.existsSync(daemonPath)) return Promise.reject(new Error('找不到识别脚本：' + daemonPath));
  if (!fs.existsSync(modelDir)) return Promise.reject(new Error('找不到语音模型目录：' + modelDir));

  child = spawn(py, ['-u', daemonPath, modelDir], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    env: Object.assign({}, process.env, { ASR_THREADS: String(c.threads || 4) })
  });

  child.stderr.on('data', d => {
    const s = d.toString().trim();
    if (s) console.log('[asr]', s);
  });

  starting = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      lastError = '语音识别启动超时（模型加载太慢）';
      try { child.kill(); } catch (e) {}
      child = null; starting = null; ready = false;
      reject(new Error(lastError));
    }, Number(c.startTimeout || 90000));

    child.stdout.on('data', d => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch (e) { continue; }

        if (msg.ready) {
          ready = true;
          loadSeconds = msg.load;
          clearTimeout(timer);
          console.log(`[asr] 语音识别就绪，模型加载 ${msg.load}s`);
          resolve(true);
          continue;
        }
        if (msg.id != null && pending.has(msg.id)) {
          const p = pending.get(msg.id);
          pending.delete(msg.id);
          clearTimeout(p.timer);
          if (msg.error) p.reject(new Error(msg.error));
          else p.resolve(msg.text || '');
        }
      }
    });

    child.on('exit', code => {
      ready = false;
      child = null;
      starting = null;
      rejectAll(new Error('语音识别进程已退出（code=' + code + '）'));
      if (code !== 0) console.log('[asr] 进程退出 code=' + code);
    });

    child.on('error', e => {
      lastError = e.message;
      ready = false;
      clearTimeout(timer);
      reject(new Error('启动语音识别失败：' + e.message));
    });
  });

  return starting;
}

async function ensureReady() {
  if (ready && child) return;
  await start();
}

function transcribe(wavPath, timeoutMs) {
  return ensureReady().then(() => new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('识别超时'));
    }, timeoutMs || Number(asrConfig().timeout || 45000));
    pending.set(id, { resolve, reject, timer });
    try {
      child.stdin.write(JSON.stringify({ id, wav: wavPath }) + '\n');
    } catch (e) {
      clearTimeout(timer);
      pending.delete(id);
      reject(new Error('写入识别进程失败：' + e.message));
    }
  }));
}

function saveAudio(base64, ext) {
  const raw = String(base64 || '').replace(/^data:[^,]*,/, '');
  if (!raw) throw new Error('没有收到音频数据');
  const data = Buffer.from(raw, 'base64');
  if (!data.length) throw new Error('音频数据为空');
  if (data.length > 20 * 1024 * 1024) throw new Error('音频过大（上限 20MB）');
  const file = path.join(os.tmpdir(), 'codepal_asr_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8) + (ext || '.wav'));
  fs.writeFileSync(file, data);
  return file;
}

function status() {
  return {
    enabled: asrConfig().enabled !== false,
    ready,
    loading: !!starting && !ready,
    python: pythonUsed,
    load: loadSeconds,
    engine: 'FunASR Paraformer-large (ONNX, 离线)',
    lastError: lastError || undefined
  };
}

let warmRetry = 0;
function warmup() {
  if (!asrConfig().warmup) return;
  ensureReady().then(() => { warmRetry = 0; }).catch(e => {
    console.log('[asr] 预热失败：' + e.message);
    if (warmRetry < 3) {
      warmRetry++;
      const t = setTimeout(warmup, 20000);
      if (t.unref) t.unref();
      console.log('[asr] 20 秒后重试预热（第 ' + warmRetry + ' 次）');
    }
  });
}

module.exports = { transcribe, saveAudio, status, warmup, ensureReady };
