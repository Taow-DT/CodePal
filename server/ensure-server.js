// 幂等的登录服务启动器：
//   已在运行 -> 立刻退出（几乎零耗时）
//   未运行   -> 以无窗口方式后台拉起 index.js，然后等它就绪（约 1 秒）
// 供 一键启动.vbs / 启动脚本 / 开机自启 调用。
const http = require('http');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const PORT = Number(process.env.PORT || 3000);
const READY_TIMEOUT = 6000;    // 最多等 6 秒（正常 1 秒就绪，别让启动脚本干等）
const POLL_INTERVAL = 80;      // 80ms 一探，比 ping 快 16 倍

const CWD = __dirname;

function probe() {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const req = http.get({ host: '127.0.0.1', port: PORT, path: '/health', timeout: 600 }, (res) => {
      res.resume();
      finish(res.statusCode === 200);
    });
    req.on('error', () => finish(false));
    req.on('timeout', () => { req.destroy(); finish(false); });
  });
}

function startDetached() {
  const logPath = path.join(CWD, 'server.log');
  const out = fs.openSync(logPath, 'a');
  const child = spawn(process.execPath, [path.join(CWD, 'index.js')], {
    cwd: CWD,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', out, out]
  });
  child.unref();
  return child.pid;
}

(async () => {
  if (await probe()) {
    console.log('READY');
    process.exit(0);
  }

  const pid = startDetached();
  const deadline = Date.now() + READY_TIMEOUT;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_INTERVAL));
    if (await probe()) {
      console.log('STARTED ' + pid);
      process.exit(0);
    }
  }
  console.log('TIMEOUT');
  process.exit(1);
})();
