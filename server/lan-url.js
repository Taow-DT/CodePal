// 供启动脚本调用：输出手机可访问的地址
// 独立进程里 mobileReady 默认 false，会错误回退到 3000，
// 所以这里实测一下 80 端口到底通不通，再决定用哪个。
const net = require('net');
const netbase = require('./netbase');

function probePort(p, timeout = 400) {
  return new Promise((resolve) => {
    const s = new net.Socket();
    let done = false;
    const finish = (v) => { if (!done) { done = true; try { s.destroy(); } catch (e) {} resolve(v); } };
    s.setTimeout(timeout);
    s.on('connect', () => finish(true));
    s.on('error', () => finish(false));
    s.on('timeout', () => finish(false));
    s.connect(p, '127.0.0.1');
  });
}

(async () => {
  const mp = netbase.mobilePort();
  const ok = await probePort(mp);
  netbase.setMobileReady(ok);
  console.log(netbase.getBase());
})();
