// 复用原 CodePal 的 DeepSeek Key：读它的 config.json
const fs = require('fs');
const path = require('path');
const os = require('os');
const LOCAL = path.join(__dirname, 'config.json');
function norm(p) {
  const s = String(p || '');
  const m = s.match(/^\/([a-zA-Z])\/(.*)$/);
  if (m) return m[1].toUpperCase() + ':\\' + m[2].replace(/\//g, '\\');
  // 相对路径按「server 的上一层目录」（即 exe / config.json 所在目录）解析，避免依赖启动时的 cwd
  if (s && !path.isAbsolute(s)) return path.resolve(__dirname, '..', s);
  return s;
}
function read(p) { try { return JSON.parse(fs.readFileSync(norm(p), 'utf8')); } catch (e) { return null; } }
function resolveLlm() {
  const local = read(LOCAL) || {};
  if (local.codepalConfigPath) {
    const c = read(local.codepalConfigPath);
    if (c && c.llm && c.llm.api_key) return Object.assign({}, c.llm, { source: '原 CodePal 配置' });
  }
  if (process.env.CODEPAL_CONFIG) {
    const c = read(process.env.CODEPAL_CONFIG);
    if (c && c.llm && c.llm.api_key) return Object.assign({}, c.llm, { source: '环境变量配置' });
  }
  return { base_url: 'https://api.deepseek.com/v1', api_key: local.deepseek?.api_key || '', model: local.deepseek?.model || 'deepseek-chat', source: '本地配置' };
}
module.exports = { resolveLlm };
