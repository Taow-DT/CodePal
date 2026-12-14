# 语音识别（asr/）

CodePal 的语音输入靠这里的**本地离线模型**，不联网、不上传音频、不产生费用。

## 组成

| 文件 | 作用 |
| --- | --- |
| `asr_daemon.py` | 常驻识别进程，stdin/stdout 逐行 JSON 通信，模型只加载一次 |
| `funasr-model/` | FunASR Paraformer-large（ONNX 量化版，约 228MB），**不在仓库里，需自行下载** |

## 一次性安装

### 1. 装 Python 依赖

需要一个 **Python 3.10 / 3.11**（3.13 部分依赖还没轮子，别用）：

```bash
# 以 E:/py3.11/python.exe 为例
E:/py3.11/python.exe -m pip install funasr-onnx onnxruntime
```

装完自检（必须无报错）：

```bash
E:/py3.11/python.exe -c "import funasr_onnx; print('ok')"
```

### 2. 下模型

模型目录需要包含这 4 个文件：

```
funasr-model/
├── model_quant.onnx      约 228MB，量化后的声学模型
├── tokens.json           词表
├── am.mvn                倒谱均值方差归一化参数
└── config.yaml           模型结构配置
```

从 ModelScope 下载 **Paraformer-large ONNX 量化版**（如 `pengzhendong/paraformer-zh`），
把上述文件放进 `asr/funasr-model/`。

> 国内直连 GitHub Releases 往往只有十几 KB/s，ModelScope 快很多，优先用它。

### 3. 指到你的解释器

改 `server/config.json`：

```json
{
  "asr": {
    "enabled": true,
    "python": "E:/py3.11/python.exe",
    "daemon": "../asr/asr_daemon.py",
    "modelDir": "../asr/funasr-model",
    "threads": 4,
    "warmup": true
  }
}
```

## 验证

```bash
# 1) 服务是否起来
curl http://127.0.0.1:3000/health

# 2) 模型是否就绪（首次要等 5~15 秒加载，loading:true 表示正在加载）
curl http://127.0.0.1:3000/api/asr/status
# {"enabled":true,"ready":true,"loading":false,"python":"E:/py3.11/python.exe","load":9.37,...}
```

`ready:true` 就说明能用了。`lastError` 有内容时按提示修（通常是解释器路径或模型文件缺失）。

## 性能参考

| 指标 | 实测值 |
| --- | --- |
| 模型加载 | 9.4 秒（含预热，只发生一次） |
| 5 秒语音识别 | 0.19 ~ 0.42 秒 |
| 常驻内存 | 约 495MB |

想省内存：把 `asr.warmup` 改成 `false`，变成第一次点语音才加载（会多等约 9 秒）。

## 常见问题

| 现象 | 原因 | 解法 |
| --- | --- | --- |
| 提示"语音服务没开" | 直接双击了 exe，`127.0.0.1:3000` 没监听 | 用 `CodePal 一键启动.vbs` 打开 |
| `status` 里 `ready:false` 且有 `lastError` | 找不到装了 `funasr-onnx` 的解释器 | 改 `asr.python` 指向正确的 `python.exe` |
| 一直 `loading:true` 不结束 | 模型文件不全或损坏 | 检查 `funasr-model/` 里 4 个文件是否齐、`model_quant.onnx` 是否 228MB |
| 说了没反应/不自动结束 | 环境太吵或麦克风增益太低 | 再点一下 🎤 手动结束；或换有麦克风权限的环境 |
