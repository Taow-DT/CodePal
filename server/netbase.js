// 计算手机能访问到的地址（局域网 IP），用于生成扫码二维码
const os = require('os');
const config = require('./config.json');

// 排除虚拟网卡，避免二维码指向 VMware / Docker / WSL 这类手机根本连不上的网段
const VIRTUAL = /vmware|virtualbox|vethernet|hyper-?v|wsl|docker|loopback|tailscale|zerotier|tap|tun|npcap/i;

function rank(ip) {
  if (/^192\.168\./.test(ip)) return 0;
  if (/^10\./.test(ip)) return 1;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2;
  if (/^169\.254\./.test(ip)) return 9; // 未连上网时的自分配地址
  return 3;
}

function detectLanIp() {
  const list = [];
  const ifs = os.networkInterfaces();
  Object.keys(ifs).forEach(name => {
    (ifs[name] || []).forEach(i => {
      if (i.family !== 'IPv4' && i.family !== 4) return;
      if (i.internal) return;
      if (/^169\.254\./.test(i.address)) return; // APIPA：网卡没连上时自分配的地址，手机连不上
      list.push({ name: name, ip: i.address, virtual: VIRTUAL.test(name) });
    });
  });
  const real = list.filter(x => !x.virtual).sort((a, b) => rank(a.ip) - rank(b.ip));
  if (real.length) return { ip: real[0].ip, iface: real[0].name, candidates: list };
  const any = list.sort((a, b) => rank(a.ip) - rank(b.ip));
  return { ip: any.length ? any[0].ip : '127.0.0.1', iface: any.length ? any[0].name : '', candidates: list };
}

function port() {
  return process.env.PORT || config.port || 3000;
}

// 手机入口端口：默认 80，微信内置浏览器对非标准端口的 http 页面拦截很严
function mobilePort() {
  return Number(process.env.MOBILE_PORT || config.mobilePort || 80);
}

// 80 端口只有真正监听成功后才敢用在二维码里，否则回退到主端口
let mobileReady = false;
function setMobileReady(v) { mobileReady = !!v; }

// 配置里写了非回环地址就尊重配置，否则用探测到的局域网 IP
function getBase() {
  const configured = String(config.publicBaseUrl || '').replace(/\/+$/, '');
  if (configured && !/\/\/(127\.0\.0\.1|localhost)(:|$|\/)/.test(configured)) return configured;
  const mp = mobileReady ? mobilePort() : port();
  return 'http://' + detectLanIp().ip + (mp === 80 ? '' : ':' + mp);
}

module.exports = { detectLanIp, getBase, port, mobilePort, setMobileReady };
