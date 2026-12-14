# -*- coding: utf-8 -*-
"""
CodePal 语音输入 —— 离线语音识别常驻进程

协议：stdin / stdout 逐行 JSON
  启动完成  -> {"ready": true, "load": 2.1}
  请求      -> {"id": 1, "wav": "C:/path/a.wav"}
  响应      -> {"id": 1, "text": "识别出的文字"}
  出错      -> {"id": 1, "error": "原因"}
  退出      -> {"bye": true}

模型：FunASR Paraformer-large（ONNX 量化版），纯离线，不联网。
"""
import json
import os
import sys
import tempfile
import time
import wave


def log(*args):
    print(*args, file=sys.stderr, flush=True)


def make_silence(path, seconds=0.6, rate=16000):
    """生成一段静音 wav，用于开机预热，避免首次请求慢 4 秒"""
    n = int(seconds * rate)
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(b"\x00\x00" * n)


def main():
    model_dir = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "funasr-model")
    threads = int(os.environ.get("ASR_THREADS", "4"))

    t0 = time.time()
    from funasr_onnx import Paraformer
    model = Paraformer(model_dir, batch_size=1, quantize=True, intra_op_num_threads=threads)

    # 预热：跑一次静音，把 onnxruntime 的首次开销吃掉
    tmp = os.path.join(tempfile.gettempdir(), "codepal_asr_warmup.wav")
    try:
        make_silence(tmp)
        model(tmp)
    except Exception as e:
        log("[asr] warmup 失败（不影响使用）:", e)
    finally:
        try:
            os.remove(tmp)
        except OSError:
            pass

    load = round(time.time() - t0, 2)
    print(json.dumps({"ready": True, "load": load}), flush=True)
    log("[asr] 模型就绪，用时 %.2fs" % load)

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception:
            print(json.dumps({"error": "请求不是合法 JSON"}), flush=True)
            continue
        if req.get("bye"):
            print(json.dumps({"bye": True}), flush=True)
            break

        rid = req.get("id")
        wav = req.get("wav")
        try:
            if not wav or not os.path.exists(wav):
                raise RuntimeError("音频文件不存在")
            out = model(wav)
            text = ""
            if out:
                first = out[0]
                if isinstance(first, dict):
                    text = first.get("preds", "")
                else:
                    text = first
                # paraformer 返回 (文字, [逐字token])，取第一项
                if isinstance(text, (list, tuple)):
                    text = text[0] if text and isinstance(text[0], str) else "".join(
                        x for x in text if isinstance(x, str))
                if not isinstance(text, str):
                    text = str(text)
            print(json.dumps({"id": rid, "text": (text or "").strip()}, ensure_ascii=False), flush=True)
        except Exception as e:
            print(json.dumps({"id": rid, "error": str(e)}, ensure_ascii=False), flush=True)
        finally:
            try:
                if wav:
                    os.remove(wav)
            except OSError:
                pass


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        log("[asr] 致命错误:", e)
        sys.exit(1)
