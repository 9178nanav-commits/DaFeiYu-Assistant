import argparse
import base64
import ctypes
from ctypes import wintypes
import datetime
import difflib
import io
import json
import os
import re
import ssl
import subprocess
import sys
import threading
import time
import urllib.request
import uuid
import wave
from email.parser import BytesParser
from email.policy import default
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageGrab
from rapidocr_onnxruntime import RapidOCR

# Ensure DPI awareness so ImageGrab & Win32 coordinates match 1:1 physical pixels on any DPI scaling.
try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)
except Exception:
    try:
        ctypes.windll.user32.SetProcessDPIAware()
    except Exception:
        pass

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
os.chdir(BASE_DIR)
DATA_DIR = os.environ.get("OPENSKY_DATA_DIR") or os.path.join(BASE_DIR, "data")
os.makedirs(DATA_DIR, exist_ok=True)
USER_DIR = os.environ.get("OPENSKY_USER_DIR") or (
    os.path.join(os.environ["APPDATA"], "DaFeiYu-Assistant")
    if os.environ.get("APPDATA")
    else DATA_DIR
)
os.makedirs(USER_DIR, exist_ok=True)
for _fn in ("portable_config.json", "wake_words.txt", "usage_ledger.json"):
    _dst = os.path.join(USER_DIR, _fn)
    _src = os.path.join(DATA_DIR, _fn)
    if not os.path.isfile(_dst) and os.path.isfile(_src):
        try:
            with open(_src, "rb") as _rf, open(_dst, "wb") as _wf:
                _wf.write(_rf.read())
        except Exception:
            pass

KWS_DIR = os.path.join("models", "kws")
WAKE_WORDS_FILE = os.path.join(USER_DIR, "wake_words.txt")
# Keep compiled KWS path relative ASCII so sherpa-onnx C++ works even with Chinese usernames/paths
COMPILED_KWS_FILE = os.path.join("data", "keywords_compiled.txt")
USAGE_LEDGER_FILE = os.path.join(USER_DIR, "usage_ledger.json")
CONFIG_FILE = os.path.join(USER_DIR, "portable_config.json")

_ledger_lock = threading.Lock()
USD_TO_CNY = 7.25

# Approximate per-1M token pricing in USD (as of 2026-12)
MODEL_RATES_USD = {
    "qwen3.8-flash": (0.11, 0.372),
    "qwen3-vl-plus": (0.138, 1.38),
    "qwen3.7-plus": (0.276, 1.103),
    "deepseek-flash": (0.14, 0.28),
    "deepseek-v4-pro": (0.55, 2.19),
    "gemini-3.5-flash-lite": (0.30, 2.50),
    "gemini-3-flash-preview": (0.50, 3.00),
    "gemini-3.1-pro-preview": (1.25, 10.00),
    "gemini-4-live": (0.50, 3.00),
}


def load_config() -> dict:
    if os.path.isfile(CONFIG_FILE):
        try:
            with open(CONFIG_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
                if isinstance(data, dict):
                    return data
        except Exception:
            pass
    return {}


def _make_ssl_context():
    ctx = ssl.create_default_context()
    if hasattr(ssl, "OP_IGNORE_UNEXPECTED_EOF"):
        ctx.options |= ssl.OP_IGNORE_UNEXPECTED_EOF
    return ctx


def get_openers(cfg: dict | None = None):
    ssl_handler = urllib.request.HTTPSHandler(context=_make_ssl_context())
    direct = urllib.request.build_opener(urllib.request.ProxyHandler({}), ssl_handler)
    proxy_url = ((cfg or load_config()).get("proxy") or os.environ.get("HTTPS_PROXY") or os.environ.get("HTTP_PROXY") or "").strip()
    if proxy_url:
        proxied = urllib.request.build_opener(urllib.request.ProxyHandler({"http": proxy_url, "https": proxy_url}), ssl_handler)
    else:
        proxied = urllib.request.build_opener(ssl_handler)
    return direct, proxied


def _open_with_retry(opener, req_factory, timeout: float = 18.0, retries: int = 2):
    last_exc = None
    for attempt in range(retries + 1):
        try:
            with opener.open(req_factory(), timeout=timeout) as resp:
                return resp.read()
        except urllib.error.HTTPError:
            raise
        except Exception as exc:
            last_exc = exc
            if attempt < retries:
                time.sleep(0.35 * (attempt + 1))
                continue
            raise last_exc


def _load_ledger():
    if os.path.isfile(USAGE_LEDGER_FILE):
        try:
            with open(USAGE_LEDGER_FILE, "r", encoding="utf-8") as f:
                data = json.load(f)
                if isinstance(data, dict):
                    return data
        except Exception:
            pass
    return {"days": {}, "total_cny": 0.0, "total_calls": 0}


def _save_ledger(data):
    tmp = USAGE_LEDGER_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(tmp, USAGE_LEDGER_FILE)


def record_usage(provider: str = "", model: str = "", prompt_tokens: int = 0, completion_tokens: int = 0, asr_ms: int = 0, asr_cny_per_sec: float = 0.0):
    today = datetime.date.today().isoformat()
    in_rate, out_rate = MODEL_RATES_USD.get((model or "").lower(), (0.20, 1.00))
    cost_usd = (prompt_tokens * in_rate + completion_tokens * out_rate) / 1_000_000.0
    cost_cny = cost_usd * USD_TO_CNY
    if asr_ms > 0:
        secs = max(1, (int(asr_ms) + 999) // 1000)
        if asr_cny_per_sec > 0:
            cost_cny += secs * asr_cny_per_sec
        else:
            cost_cny += secs * (0.058 / 3600.0) * USD_TO_CNY
    with _ledger_lock:
        data = _load_ledger()
        day = data["days"].setdefault(today, {
            "calls": 0,
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "asr_seconds": 0,
            "cost_cny": 0.0,
            "by_model": {},
        })
        if prompt_tokens or completion_tokens:
            day["calls"] += 1
            data["total_calls"] = data.get("total_calls", 0) + 1
        day["prompt_tokens"] += int(prompt_tokens)
        day["completion_tokens"] += int(completion_tokens)
        if asr_ms > 0:
            day["asr_seconds"] += max(1, (int(asr_ms) + 999) // 1000)
        day["cost_cny"] = round(day["cost_cny"] + cost_cny, 6)
        data["total_cny"] = round(data.get("total_cny", 0.0) + cost_cny, 6)
        if model:
            m = day["by_model"].setdefault(model, {"calls": 0, "tokens": 0, "cost_cny": 0.0})
            m["calls"] += 1
            m["tokens"] += int(prompt_tokens) + int(completion_tokens)
            m["cost_cny"] = round(m["cost_cny"] + cost_cny, 6)
        _save_ledger(data)
        return day


def query_balance_and_usage(active_provider: str = ""):
    cfg = load_config()
    direct_opener, _ = get_openers(cfg)
    today_key = datetime.date.today().isoformat()
    with _ledger_lock:
        data = _load_ledger()
        today = data["days"].get(today_key, {
            "calls": 0,
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "asr_seconds": 0,
            "cost_cny": 0.0,
        })
        total_cny = data.get("total_cny", 0.0)

    prov = (active_provider or cfg.get("preset") or "").lower().strip()
    balance_text = ""
    level = "ok"

    # DeepSeek real balance when DeepSeek key is configured
    ds_key = ""
    if cfg.get("preset") == "deepseek":
        ds_key = (cfg.get("apiKey") or "").strip()
    elif cfg.get("asrMode") == "deepseek":
        ds_key = (cfg.get("asrApiKey") or "").strip()
    if ds_key:
        try:
            req = urllib.request.Request(
                "https://api.deepseek.com/user/balance",
                headers={"Authorization": f"Bearer {ds_key}"},
                method="GET",
            )
            with direct_opener.open(req, timeout=6) as resp:
                bdata = json.loads(resp.read().decode("utf-8"))
            infos = bdata.get("balance_infos") or []
            if infos:
                info = infos[0]
                cur = info.get("currency", "CNY")
                sym = "¥" if cur == "CNY" else "$"
                val = float(info.get("total_balance", 0))
                balance_text = f"DeepSeek 余额 {sym}{val:.2f}"
                if (cur == "CNY" and val >= 10) or (cur != "CNY" and val >= 3):
                    level = "rich"
                elif (cur == "CNY" and val < 2) or (cur != "CNY" and val < 0.5):
                    level = "low"
                else:
                    level = "ok"
        except Exception as exc:
            print(f"[balance] deepseek query failed: {exc}", flush=True)

    today_toks = int(today.get("prompt_tokens", 0)) + int(today.get("completion_tokens", 0))
    tok_str = f"{today_toks / 1000:.1f}k" if today_toks >= 1000 else str(today_toks)
    today_cost = float(today.get("cost_cny", 0.0))
    usage_str = f"今日 {today.get('calls', 0)} 次 ({tok_str} tok) 约 ¥{today_cost:.3f}"
    if balance_text:
        summary = f"{balance_text} · {usage_str}"
    else:
        summary = f"{usage_str} · 累计约 ¥{total_cny:.3f}"
    return {
        "ok": True,
        "balance_text": balance_text,
        "level": level,
        "today": today,
        "total_cny": round(total_cny, 4),
        "summary": summary,
    }


print("Loading RapidOCR (ONNX CPU, 4 threads) ...", flush=True)
ocr_engine = RapidOCR(
    det_use_cuda=False,
    cls_use_cuda=False,
    rec_use_cuda=False,
    use_angle_cls=False,
    intra_op_num_threads=4,
    det_limit_side_len=960,
)
print("RapidOCR loaded.", flush=True)

_kws_lock = threading.Lock()
_kws = None
_kws_stream = None
_kws_words = []
_kws_mtime = 0.0
_kws_last_check = 0.0


def load_wake_words_list() -> list[str]:
    if not os.path.isfile(WAKE_WORDS_FILE):
        return ["大肥鱼", "小爱"]
    words = []
    with open(WAKE_WORDS_FILE, "r", encoding="utf-8") as f:
        for line in f:
            s = line.strip()
            if s and not s.startswith("#"):
                words.append(s)
    return words or ["大肥鱼"]


def init_kws(words: list[str] | None = None):
    global _kws, _kws_stream, _kws_words, _kws_mtime
    import sherpa_onnx
    from pypinyin import lazy_pinyin, Style

    if words is None:
        words = load_wake_words_list()
    valid_tokens = set()
    with open(os.path.join(KWS_DIR, "tokens.txt"), encoding="utf-8") as f:
        for line in f:
            p = line.strip().split()
            if p:
                valid_tokens.add(p[0])

    en_lex = {}
    en_phone = os.path.join(KWS_DIR, "en.phone")
    if os.path.isfile(en_phone):
        with open(en_phone, encoding="utf-8") as f:
            for line in f:
                parts = line.strip().split()
                if len(parts) >= 2:
                    en_lex.setdefault(parts[0].lower(), parts[1:])

    compiled = []
    for phrase in words:
        toks = []
        for seg in re.findall(r"[\u4e00-\u9fff]+|[a-zA-Z]+", phrase):
            if re.match(r"^[a-zA-Z]+$", seg):
                phones = en_lex.get(seg.lower())
                if phones:
                    toks.extend(phones)
            else:
                inits = lazy_pinyin(seg, style=Style.INITIALS, strict=False)
                finals = lazy_pinyin(seg, style=Style.FINALS_TONE, strict=False)
                for ini, fin in zip(inits, finals):
                    if ini and ini in valid_tokens:
                        toks.append(ini)
                    if fin in valid_tokens:
                        toks.append(fin)
        if toks:
            clean_p = phrase.strip()
            cjk_len = sum(1 for ch in clean_p if "\u4e00" <= ch <= "\u9fff")
            # Stricter boost/threshold for short 2-char wake words (e.g. "小爱") to cut false wakeups
            if (0 < cjk_len <= 2) or len(toks) <= 3:
                compiled.append(" ".join(toks) + " :1.6 #0.35 @" + clean_p)
            else:
                compiled.append(" ".join(toks) + " @" + clean_p)

    with open(COMPILED_KWS_FILE, "w", encoding="utf-8") as f:
        f.write("\n".join(compiled) + "\n")

    with _kws_lock:
        _kws = sherpa_onnx.KeywordSpotter(
            tokens=os.path.join(KWS_DIR, "tokens.txt"),
            encoder=os.path.join(KWS_DIR, "encoder-epoch-13-avg-2-chunk-16-left-64.int8.onnx"),
            decoder=os.path.join(KWS_DIR, "decoder-epoch-13-avg-2-chunk-16-left-64.onnx"),
            joiner=os.path.join(KWS_DIR, "joiner-epoch-13-avg-2-chunk-16-left-64.int8.onnx"),
            keywords_file=COMPILED_KWS_FILE,
            num_threads=2,
            keywords_score=2.5,
            keywords_threshold=0.12,
        )
        _kws_stream = _kws.create_stream()
        _kws_words = words
        try:
            _kws_mtime = os.path.getmtime(WAKE_WORDS_FILE)
        except OSError:
            pass
    print(f"KWS loaded with wake words: {words}", flush=True)


def maybe_reload_kws():
    global _kws_last_check
    now = time.monotonic()
    if now - _kws_last_check < 2.0:
        return
    _kws_last_check = now
    try:
        if os.path.isfile(WAKE_WORDS_FILE):
            mt = os.path.getmtime(WAKE_WORDS_FILE)
            if mt != _kws_mtime:
                init_kws()
    except Exception as exc:
        print(f"[kws] hot-reload failed: {exc}", flush=True)


def feed_kws_pcm(pcm_bytes: bytes, sr: int = 24000):
    maybe_reload_kws()
    if _kws is None or not pcm_bytes:
        return {"detected": False}
    audio = np.frombuffer(pcm_bytes, dtype=np.int16).astype(np.float32) / 32768.0
    if sr != 16000 and len(audio) > 0:
        new_len = int(round(len(audio) * 16000 / sr))
        x_old = np.linspace(0.0, 1.0, len(audio), endpoint=False)
        x_new = np.linspace(0.0, 1.0, new_len, endpoint=False)
        audio = np.interp(x_new, x_old, audio).astype(np.float32)
    with _kws_lock:
        _kws_stream.accept_waveform(16000, audio)
        while _kws.is_ready(_kws_stream):
            _kws.decode_stream(_kws_stream)
            res = _kws.get_result(_kws_stream)
            if res:
                _kws.reset_stream(_kws_stream)
                return {"detected": True, "keyword": res.strip(), "words": _kws_words}
    return {"detected": False, "words": _kws_words}


try:
    init_kws()
except Exception as exc:
    print(f"KWS init failed: {exc}", flush=True)


def wav_bytes_to_float32(data: bytes):
    with wave.open(io.BytesIO(data), "rb") as wf:
        nch = wf.getnchannels()
        sw = wf.getsampwidth()
        sr = wf.getframerate()
        frames = wf.readframes(wf.getnframes())
    if not frames:
        return np.zeros(0, dtype=np.float32), 16000
    if sw == 2:
        audio = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
    elif sw == 4:
        audio = np.frombuffer(frames, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        raise ValueError(f"Unsupported sample width: {sw}")
    if nch > 1:
        audio = audio.reshape(-1, nch).mean(axis=1)
    if sr != 16000 and len(audio) > 0:
        new_len = int(round(len(audio) * 16000 / sr))
        x_old = np.linspace(0.0, 1.0, len(audio), endpoint=False)
        x_new = np.linspace(0.0, 1.0, new_len, endpoint=False)
        audio = np.interp(x_new, x_old, audio).astype(np.float32)
        sr = 16000
    return audio, sr


def wav_duration_ms(data: bytes) -> int:
    try:
        audio, sr = wav_bytes_to_float32(data)
        return int(round(len(audio) * 1000.0 / max(1, sr)))
    except Exception:
        return 1000


def is_silent_wav(data: bytes) -> bool:
    try:
        audio, _ = wav_bytes_to_float32(data)
        return len(audio) == 0 or float(np.sqrt(np.mean(audio * audio))) < 0.003
    except Exception:
        return False


def transcribe_audio(wav_bytes: bytes) -> str:
    if is_silent_wav(wav_bytes):
        return ""
    cfg = load_config()
    direct_opener, proxy_opener = get_openers(cfg)
    asr_mode = (cfg.get("asrMode") or "bailian").lower().strip()
    asr_key = (cfg.get("asrApiKey") or cfg.get("apiKey") or "").strip()
    if not asr_key:
        raise ValueError("尚未配置语音识别 API Key，请右键大肥鱼打开配置向导。")

    if asr_mode == "bailian":
        # Alibaba Cloud Bailian qwen3-asr-flash (single-key Chinese+English ASR, direct in China!)
        b64 = base64.b64encode(wav_bytes).decode("ascii")
        user_apps = [str(x).strip() for x in (cfg.get("myApps") or []) if str(x).strip()][:20]
        if user_apps:
            sys_ctx = "Windows桌面语音控制指令，用户常用软件：" + ", ".join(user_apps) + "；常用操作：最小化, 最大化, 标签页"
        else:
            sys_ctx = "Windows桌面语音控制指令，常用操作：浏览器, 最小化, 最大化, 标签页"
        payload = {
            "model": "qwen3-asr-flash",
            "messages": [
                {"role": "system", "content": [{"type": "text", "text": sys_ctx}]},
                {
                    "role": "user",
                    "content": [{
                        "type": "input_audio",
                        "input_audio": {"data": "data:audio/wav;base64," + b64},
                    }],
                },
            ],
            "asr_options": {"language": "zh"},
        }
        raw_body = json.dumps(payload).encode("utf-8")
        raw_resp = _open_with_retry(
            direct_opener,
            lambda: urllib.request.Request(
                "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
                data=raw_body,
                headers={"Authorization": f"Bearer {asr_key}", "Content-Type": "application/json"},
                method="POST",
            ),
            timeout=18,
            retries=2,
        )
        data = json.loads(raw_resp.decode("utf-8"))
        text = (data.get("choices") or [{}])[0].get("message", {}).get("content") or ""
        if "Windows桌面语音控制指令" in text or "用户常用软件：" in text or "常用操作：最小化" in text:
            text = ""
        try:
            record_usage(provider="bailian", model="qwen3-asr-flash", asr_ms=wav_duration_ms(wav_bytes), asr_cny_per_sec=0.00022)
        except Exception:
            pass
    elif asr_mode == "gemini":
        url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent?key={asr_key}"
        payload = {
            "contents": [{
                "role": "user",
                "parts": [
                    {"text": "把这段语音逐字转写为简体中文（保留英文软件名），只输出纯文本，不要任何解释。"},
                    {"inlineData": {"mimeType": "audio/wav", "data": base64.b64encode(wav_bytes).decode("ascii")}},
                ],
            }],
            "generationConfig": {"temperature": 0.0, "maxOutputTokens": 128},
        }
        raw_body = json.dumps(payload).encode("utf-8")
        raw_resp = _open_with_retry(
            proxy_opener,
            lambda: urllib.request.Request(url, data=raw_body, headers={"Content-Type": "application/json"}, method="POST"),
            timeout=18,
            retries=2,
        )
        data = json.loads(raw_resp.decode("utf-8"))
        parts = data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
        text = "".join(p.get("text", "") for p in parts if isinstance(p, dict))
    elif asr_mode == "openai_whisper":
        base = (cfg.get("asrBaseUrl") or cfg.get("baseUrl") or "https://api.openai.com/v1").rstrip("/")
        boundary = "----OpenAIWhisper" + uuid.uuid4().hex
        body = (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="model"\r\n\r\n'
            f"whisper-1\r\n"
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="file"; filename="command.wav"\r\n'
            f"Content-Type: audio/wav\r\n\r\n"
        ).encode("utf-8") + wav_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")
        use_opener = proxy_opener if (cfg.get("proxy") or "").strip() else direct_opener
        raw_resp = _open_with_retry(
            use_opener,
            lambda: urllib.request.Request(
                f"{base}/audio/transcriptions",
                data=body,
                headers={
                    "Authorization": f"Bearer {asr_key}",
                    "Content-Type": f"multipart/form-data; boundary={boundary}",
                    "Content-Length": str(len(body)),
                },
                method="POST",
            ),
            timeout=18,
            retries=2,
        )
        data = json.loads(raw_resp.decode("utf-8"))
        text = data.get("text") or ""
    else:
        # DeepSeek official ASR (direct in China)
        boundary = "----DeepSeekASR" + uuid.uuid4().hex
        body = (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="file"; filename="command.wav"\r\n'
            f"Content-Type: audio/wav\r\n\r\n"
        ).encode("utf-8") + wav_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")
        raw_resp = _open_with_retry(
            direct_opener,
            lambda: urllib.request.Request(
                "https://api.deepseek.com/v1/tools/asr",
                data=body,
                headers={
                    "Authorization": f"Bearer {asr_key}",
                    "Content-Type": f"multipart/form-data; boundary={boundary}",
                    "Content-Length": str(len(body)),
                },
                method="POST",
            ),
            timeout=18,
            retries=2,
        )
        data = json.loads(raw_resp.decode("utf-8"))
        if data.get("duration_ms"):
            try:
                record_usage(provider="deepseek", model="deepseek-asr", asr_ms=int(data["duration_ms"]))
            except Exception:
                pass
        text = data.get("text") or ""

    return re.sub(r"<[^>]+>", "", text).strip().rstrip("，,。！？.!?、；;")


def _make_test_wav() -> bytes:
    buf = io.BytesIO()
    sr = 16000
    t = np.linspace(0.0, 0.4, int(sr * 0.4), endpoint=False)
    samples = (np.sin(2.0 * np.pi * 440.0 * t) * 0.08 * 32767.0).astype(np.int16)
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(samples.tobytes())
    return buf.getvalue()


def test_asr_config(req: dict):
    asr_mode = (req.get("asrMode") or "bailian").lower().strip()
    asr_key = (req.get("asrApiKey") or req.get("apiKey") or "").strip()
    proxy = (req.get("proxy") or "").strip()
    if not asr_key:
        return {"ok": False, "error": "请先粘贴听写 API Key"}
    wav_bytes = _make_test_wav()
    direct_opener, proxy_opener = get_openers({"proxy": proxy})
    t0 = time.perf_counter()
    try:
        if asr_mode == "bailian":
            b64 = base64.b64encode(wav_bytes).decode("ascii")
            payload = {
                "model": "qwen3-asr-flash",
                "messages": [{"role": "user", "content": [{"type": "input_audio", "input_audio": {"data": "data:audio/wav;base64," + b64}}]}],
            }
            http_req = urllib.request.Request(
                "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
                data=json.dumps(payload).encode("utf-8"),
                headers={"Authorization": f"Bearer {asr_key}", "Content-Type": "application/json"},
                method="POST",
            )
            with direct_opener.open(http_req, timeout=15) as resp:
                json.loads(resp.read().decode("utf-8"))
            label = "阿里云百炼 qwen3-asr-flash"
        elif asr_mode == "gemini":
            url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent?key={asr_key}"
            payload = {
                "contents": [{"role": "user", "parts": [{"text": "转写语音，没声音返回空"}, {"inlineData": {"mimeType": "audio/wav", "data": base64.b64encode(wav_bytes).decode("ascii")}}]}],
                "generationConfig": {"temperature": 0.0, "maxOutputTokens": 16},
            }
            http_req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"), headers={"Content-Type": "application/json"}, method="POST")
            with proxy_opener.open(http_req, timeout=15) as resp:
                json.loads(resp.read().decode("utf-8"))
            label = "Google Gemini 原生听写"
        elif asr_mode == "openai_whisper":
            base = (req.get("asrBaseUrl") or req.get("baseUrl") or "").strip().rstrip("/")
            if not base:
                return {"ok": False, "error": "请填写听写兼容接口的 Base URL"}
            boundary = "----TestWhisper" + uuid.uuid4().hex
            body = (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="model"\r\n\r\n'
                f"whisper-1\r\n"
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="file"; filename="test.wav"\r\n'
                f"Content-Type: audio/wav\r\n\r\n"
            ).encode("utf-8") + wav_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")
            opener = proxy_opener if proxy else direct_opener
            http_req = urllib.request.Request(
                f"{base}/audio/transcriptions",
                data=body,
                headers={"Authorization": f"Bearer {asr_key}", "Content-Type": f"multipart/form-data; boundary={boundary}", "Content-Length": str(len(body))},
                method="POST",
            )
            with opener.open(http_req, timeout=15) as resp:
                json.loads(resp.read().decode("utf-8"))
            label = "自定义兼容听写"
        else:
            boundary = "----TestDeepSeekASR" + uuid.uuid4().hex
            body = (
                f"--{boundary}\r\n"
                f'Content-Disposition: form-data; name="file"; filename="test.wav"\r\n'
                f"Content-Type: audio/wav\r\n\r\n"
            ).encode("utf-8") + wav_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")
            http_req = urllib.request.Request(
                "https://api.deepseek.com/v1/tools/asr",
                data=body,
                headers={"Authorization": f"Bearer {asr_key}", "Content-Type": f"multipart/form-data; boundary={boundary}", "Content-Length": str(len(body))},
                method="POST",
            )
            with direct_opener.open(http_req, timeout=15) as resp:
                json.loads(resp.read().decode("utf-8"))
            label = "DeepSeek 官方 ASR"
        dt = int((time.perf_counter() - t0) * 1000)
        return {"ok": True, "message": f"听写连通正常！{label}（{dt}ms）"}
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            detail = e.read().decode("utf-8")[:160]
        except Exception:
            pass
        if e.code == 401:
            return {"ok": False, "error": "听写 API Key 无效或未启用（401）"}
        if e.code == 402:
            return {"ok": False, "error": "听写账户余额不足（402）"}
        return {"ok": False, "error": f"听写接口返回 {e.code}：{detail}"}
    except Exception as e:
        hint = "（如访问海外接口请填代理）" if asr_mode == "gemini" else "（请检查网络）"
        return {"ok": False, "error": f"听写连接失败：{e} {hint}"}


def _clean_chat_url(base: str) -> str:
    b = (base or "").strip().rstrip("/")
    if b.lower().endswith("/chat/completions"):
        return b
    return b + "/chat/completions"


def _habit_extra_for(url: str, preset_hint: str = ""):
    u = (url or "").lower()
    p = (preset_hint or "").lower()
    if p == "bailian" or "dashscope.aliyuncs.com" in u:
        return {"enable_thinking": False}
    if "api.deepseek.com" in u:
        return {"thinking": {"type": "disabled"}}
    if p == "gemini" or "generativelanguage.googleapis.com" in u:
        return {"reasoning_effort": "minimal"}
    return {}


def _resolve_habit_llm(req: dict):
    disk_cfg = load_config()
    draft = req.get("visionDraft") if isinstance(req.get("visionDraft"), dict) else {}
    cfg = {**disk_cfg, **{k: v for k, v in draft.items() if v is not None}}
    h_preset = (req.get("habitPreset") or disk_cfg.get("habitPreset") or "").lower().strip()
    h_model = (req.get("habitModel") or disk_cfg.get("habitModel") or "").strip()
    h_base = (req.get("habitBaseUrl") or disk_cfg.get("habitBaseUrl") or "").strip().rstrip("/")
    h_key = (req.get("habitApiKey") or disk_cfg.get("habitApiKey") or "").strip()
    # Explicit custom preset must NOT silently inherit Tab 1's overseas proxy when left blank;
    # Gemini can inherit Tab 1's manual proxy if left blank (and still falls back to system proxy).
    explicit_proxy = (req.get("habitProxy") if "habitProxy" in req else disk_cfg.get("habitProxy") or "").strip()
    effective_proxy = explicit_proxy if h_preset == "custom" else (explicit_proxy or (cfg.get("proxy") or "").strip())
    direct_opener, proxy_opener = get_openers({"proxy": effective_proxy})

    # Explicit habit platform presets (independent of vision platform)
    if h_preset == "bailian":
        url = _clean_chat_url("https://dashscope.aliyuncs.com/compatible-mode/v1")
        model = h_model or "qwen3.7-plus"
        bailian_key = h_key or ((cfg.get("keysByPreset") or {}).get("bailian") or "").strip()
        if not bailian_key and (cfg.get("preset") or "bailian").lower().strip() == "bailian":
            bailian_key = (cfg.get("apiKey") or "").strip()
        if not bailian_key:
            raise ValueError("请填写百炼 API Key（或先在 API 与模型页配置百炼 Key）")
        return url, model, bailian_key, direct_opener, _habit_extra_for(url, "bailian")

    if h_preset == "deepseek":
        url = _clean_chat_url(h_base or "https://api.deepseek.com/v1")
        model = h_model or "deepseek-flash"
        ds_key = (
            h_key
            or ((cfg.get("keysByPreset") or {}).get("deepseek") or "").strip()
            or ((cfg.get("asrKeysByMode") or {}).get("deepseek") or "").strip()
        )
        if not ds_key and (cfg.get("preset") or "").lower().strip() == "deepseek":
            ds_key = (cfg.get("apiKey") or "").strip()
        if not ds_key:
            raise ValueError("请先填写 DeepSeek API Key")
        return url, model, ds_key, direct_opener, _habit_extra_for(url, "deepseek")

    if h_preset == "gemini":
        url = _clean_chat_url(h_base or "https://generativelanguage.googleapis.com/v1beta/openai")
        model = h_model or "gemini-3-flash-preview"
        gm_key = h_key or ((cfg.get("keysByPreset") or {}).get("gemini") or "").strip()
        if not gm_key and (cfg.get("preset") or "").lower().strip() == "gemini":
            gm_key = (cfg.get("apiKey") or "").strip()
        if not gm_key:
            raise ValueError("请先填写 Google Gemini API Key")
        # Always use proxy_opener for Gemini so Windows system proxy works when manual proxy is empty
        return url, model, gm_key, proxy_opener, _habit_extra_for(url, "gemini")

    if h_preset == "custom" or (h_base and h_key and h_model):
        if not h_base or not h_key or not h_model:
            raise ValueError("自定义习惯模型需要同时填写模型名、接口地址和 API Key")
        url = _clean_chat_url(h_base)
        opener = proxy_opener if explicit_proxy else direct_opener
        return url, h_model, h_key, opener, _habit_extra_for(url, "custom")

    # Default "auto": follow vision platform with a strong pure-text model
    api_key = h_key or (cfg.get("apiKey") or "").strip()
    preset = (cfg.get("preset") or "bailian").lower().strip()
    base_url = (h_base or cfg.get("baseUrl") or "").strip().rstrip("/")
    if not api_key:
        raise ValueError("未配置 API Key，请先在「API 与模型」页填写 Key")

    if preset == "bailian":
        url = _clean_chat_url(base_url or "https://dashscope.aliyuncs.com/compatible-mode/v1")
        model = h_model or "qwen3.7-plus"
        return url, model, api_key, direct_opener, _habit_extra_for(url, "bailian")
    if preset == "deepseek":
        url = _clean_chat_url(base_url or "https://api.deepseek.com/v1")
        model = h_model or "deepseek-flash"
        return url, model, api_key, direct_opener, _habit_extra_for(url, "deepseek")
    if preset == "gemini":
        url = _clean_chat_url(base_url or "https://generativelanguage.googleapis.com/v1beta/openai")
        model = h_model or "gemini-3-flash-preview"
        return url, model, api_key, proxy_opener, _habit_extra_for(url, "gemini")
    if not base_url or not (h_model or cfg.get("model")):
        raise ValueError("自定义接口未配置接口地址或模型名")
    url = _clean_chat_url(base_url)
    return url, (h_model or cfg.get("model")), api_key, (proxy_opener if effective_proxy else direct_opener), _habit_extra_for(url, "custom")


def test_habit_llm(req: dict):
    try:
        url, model, api_key, opener, extra = _resolve_habit_llm(req)
    except Exception as exc:
        return {"ok": False, "error": str(exc)}
    t0 = time.perf_counter()
    body = {
        "model": model,
        "messages": [{"role": "user", "content": "回复OK"}],
        "max_tokens": 16,
        **extra,
    }
    try:
        raw_body = json.dumps(body).encode("utf-8")
        raw_resp = _open_with_retry(
            opener,
            lambda: urllib.request.Request(
                url,
                data=raw_body,
                headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                method="POST",
            ),
            timeout=15,
            retries=1,
        )
        json.loads(raw_resp.decode("utf-8"))
        dt = int((time.perf_counter() - t0) * 1000)
        think_note = "已关思考" if extra else "接口默认"
        return {"ok": True, "message": f"连通成功！当前习惯模型：{model}（{think_note}，{dt}ms）", "model": model}
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            detail = e.read().decode("utf-8")[:160]
        except Exception:
            pass
        if e.code == 401:
            return {"ok": False, "error": "习惯模型 API Key 无效（401）"}
        if e.code == 402:
            return {"ok": False, "error": "习惯模型账户余额不足（402）"}
        return {"ok": False, "error": f"接口返回 {e.code}：{detail}"}
    except Exception as exc:
        return {"ok": False, "error": f"连接失败：{exc}"}


def parse_natural_habit(req: dict):
    sentence = str(req.get("text") or "").strip()
    if not sentence:
        return {"ok": False, "error": "请先输入一句话描述你的习惯"}
    try:
        url, model, api_key, opener, extra = _resolve_habit_llm(req)
    except Exception as exc:
        return {"ok": False, "error": str(exc)}

    prompt = (
        "你是桌面语音助手的习惯解析器。请把用户的这句大白话解析成 1 条干净的 JSON 对象，只输出纯 JSON，不要任何解释或代码块。\n"
        "判断规则：\n"
        "1. 如果用户是把某个简短口令绑定成一串操作（例如「听歌就是打开QQ音乐然后放歌」「搬砖就是开微信和Edge」），输出：\n"
        '   {"kind":"shortcut","trigger":"简短触发词(2-10字)","actionText":"清晰可执行的操作指令(保留完整步骤)"}\n'
        "2. 如果用户是在表达一条操作偏好/避坑/别名规则（例如「微信里老王备注是王建国」「平时默认用Edge不用Chrome」），输出：\n"
        '   {"kind":"rule","app":"相关软件名或空串","note":"简短清晰的规则(35字以内)"}\n'
        f"用户输入：{sentence}"
    )
    body = {
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "max_tokens": 300,
        "temperature": 0.1,
        **extra,
    }
    try:
        raw_body = json.dumps(body).encode("utf-8")
        raw_resp = _open_with_retry(
            opener,
            lambda: urllib.request.Request(
                url,
                data=raw_body,
                headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                method="POST",
            ),
            timeout=18,
            retries=1,
        )
        data = json.loads(raw_resp.decode("utf-8"))
        content = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or "{}"
        m = re.search(r"\{[\s\S]*\}", content)
        obj = json.loads(m.group(0)) if m else None
        if not isinstance(obj, dict):
            return {"ok": False, "error": "模型未返回有效习惯结构"}
        return {"ok": True, "habit": obj, "model": model}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def extract_habits_from_history(req: dict):
    commands = [str(x).strip() for x in (req.get("commands") or []) if str(x).strip()][-40:]
    existing = [str(x).strip() for x in (req.get("existing") or []) if str(x).strip()]
    if len(commands) < 3:
        return {"ok": True, "habits": [], "message": "近期记录还太少（至少需要 3 条有效指令）"}
    try:
        url, model, api_key, opener, extra = _resolve_habit_llm(req)
    except Exception as exc:
        return {"ok": False, "error": str(exc)}

    prompt = (
        "你是桌面语音助手的习惯提炼专家。请审阅用户近期发出的桌面操控指令（每条前面带有时间戳），**只提炼出跨时段明显重复出现（同类操作/偏好重复多次）或明确纠正过的稳定习惯**，最多返回 2 条；如果没有明显重复规律，必须直接输出 []，绝不编造、绝不把一次性偶然操作或几分钟内的连续调试重试当成习惯！\n"
        "严格输出纯 JSON 数组，不要解释，不要 markdown 代码块。格式：\n"
        '[{"kind":"shortcut","trigger":"简短口令(2-10字)","actionText":"具体可执行指令"} 或 {"kind":"rule","app":"关联软件名或空串","note":"简短操控偏好(35字内)"}]\n'
        f"已有习惯（不要重复）：{json.dumps(existing, ensure_ascii=False)}\n"
        f"近期指令：{json.dumps(commands, ensure_ascii=False)}"
    )
    body = {
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "max_tokens": 400,
        "temperature": 0.1,
        **extra,
    }
    try:
        raw_body = json.dumps(body).encode("utf-8")
        raw_resp = _open_with_retry(
            opener,
            lambda: urllib.request.Request(
                url,
                data=raw_body,
                headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                method="POST",
            ),
            timeout=18,
            retries=1,
        )
        data = json.loads(raw_resp.decode("utf-8"))
        content = ((data.get("choices") or [{}])[0].get("message") or {}).get("content") or "[]"
        m = re.search(r"\[[\s\S]*\]", content)
        items = json.loads(m.group(0)) if m else []
        if not isinstance(items, list):
            items = []
        return {"ok": True, "habits": items[:2], "model": model}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def list_available_models(req: dict):
    disk_cfg = load_config()
    draft = req.get("visionDraft") if isinstance(req.get("visionDraft"), dict) else {}
    cfg = {**disk_cfg, **{k: v for k, v in draft.items() if v is not None}}

    preset = (req.get("preset") or cfg.get("preset") or "bailian").lower().strip()
    cfg_preset = (cfg.get("preset") or "bailian").lower().strip()
    api_key = (req.get("apiKey") or "").strip()
    base_url = (req.get("baseUrl") or "").strip().rstrip("/")
    req_proxy = (req.get("proxy") or "").strip()
    proxy = req_proxy if preset == "custom" else (req_proxy or (cfg.get("proxy") or "").strip())

    if preset == "bailian":
        base_url = base_url or "https://dashscope.aliyuncs.com/compatible-mode/v1"
        api_key = api_key or ((cfg.get("keysByPreset") or {}).get("bailian") or "").strip()
        if not api_key and cfg_preset == "bailian":
            api_key = (cfg.get("apiKey") or "").strip()
    elif preset == "deepseek":
        base_url = base_url or "https://api.deepseek.com/v1"
        api_key = (
            api_key
            or ((cfg.get("keysByPreset") or {}).get("deepseek") or "").strip()
            or ((cfg.get("asrKeysByMode") or {}).get("deepseek") or "").strip()
        )
        if not api_key and cfg_preset == "deepseek":
            api_key = (cfg.get("apiKey") or "").strip()
    elif preset == "gemini":
        base_url = base_url or "https://generativelanguage.googleapis.com/v1beta/openai"
        api_key = api_key or ((cfg.get("keysByPreset") or {}).get("gemini") or "").strip()
        if not api_key and cfg_preset == "gemini":
            api_key = (cfg.get("apiKey") or "").strip()

    if not base_url:
        return {"ok": False, "error": "请先填写服务地址"}
    if not api_key:
        return {"ok": False, "error": "请先粘贴密钥（API Key）"}

    b = base_url.rstrip("/")
    if b.lower().endswith("/chat/completions"):
        b = b[:-17]
    url = b + "/models"

    direct_opener, proxy_opener = get_openers({"proxy": proxy})
    if preset == "gemini":
        opener = proxy_opener
    elif preset == "custom":
        opener = proxy_opener if proxy else direct_opener
    else:
        opener = direct_opener

    try:
        http_req = urllib.request.Request(
            url,
            headers={"Authorization": f"Bearer {api_key}", "Accept": "application/json"},
            method="GET",
        )
        with opener.open(http_req, timeout=12) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        raw_items = data.get("data") if isinstance(data, dict) else (data if isinstance(data, list) else [])
        if not raw_items and isinstance(data, dict) and isinstance(data.get("models"), list):
            raw_items = data.get("models")
        ids = []
        seen = set()
        for item in raw_items or []:
            mid = ""
            if isinstance(item, str):
                mid = item.strip()
            elif isinstance(item, dict):
                mid = str(item.get("id") or item.get("name") or "").strip()
                if mid.startswith("models/"):
                    mid = mid[7:]
            if mid and mid not in seen:
                seen.add(mid)
                ids.append(mid)
        ids.sort()
        if not ids:
            return {"ok": False, "error": "未查到可用模型，请直接在下方手动输入模型名"}
        return {"ok": True, "models": ids, "count": len(ids)}
    except urllib.error.HTTPError as e:
        if e.code == 401:
            return {"ok": False, "error": "密钥无效（401），请检查是否复制完整"}
        if e.code in (404, 405):
            return {"ok": False, "error": "该服务不支持自动拉取列表，请在下方手动输入模型名"}
        return {"ok": False, "error": f"拉取失败（HTTP {e.code}），可手动输入模型名"}
    except Exception as e:
        hint = "（如访问海外服务请先填代理）" if preset in ("gemini", "custom") else ""
        return {"ok": False, "error": f"拉取失败：{e} {hint}".strip()}


def test_api_config(req: dict):
    if (req.get("testType") or "").lower().strip() == "asr":
        return test_asr_config(req)
    preset = (req.get("preset") or "bailian").lower().strip()
    api_key = (req.get("apiKey") or "").strip()
    model = (req.get("model") or "").strip()
    base_url = (req.get("baseUrl") or "").strip().rstrip("/")
    proxy = (req.get("proxy") or "").strip()
    if not api_key:
        return {"ok": False, "error": "请先粘贴 API Key"}

    direct_opener, proxy_opener = get_openers({"proxy": proxy})
    if preset == "bailian":
        url = (base_url or "https://dashscope.aliyuncs.com/compatible-mode/v1") + "/chat/completions"
        model = model or "qwen3.8-flash"
        opener = direct_opener
        body = {"model": model, "enable_thinking": False, "messages": [{"role": "user", "content": "hi"}], "max_tokens": 5}
    elif preset == "deepseek":
        url = "https://api.deepseek.com/v1/chat/completions"
        model = model or "deepseek-flash"
        opener = direct_opener
        body = {"model": model, "thinking": {"type": "disabled"}, "messages": [{"role": "user", "content": "hi"}], "max_tokens": 5}
    elif preset == "gemini":
        url = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
        model = model or "gemini-3-flash-preview"
        opener = proxy_opener
        body = {"model": model, "reasoning_effort": "minimal", "messages": [{"role": "user", "content": "hi"}], "max_tokens": 5}
    else:
        if not base_url or not model:
            return {"ok": False, "error": "自定义接口需要同时填写 Base URL 和模型名"}
        url = base_url + "/chat/completions"
        opener = proxy_opener if proxy else direct_opener
        body = {"model": model, "messages": [{"role": "user", "content": "hi"}], "max_tokens": 5}

    t0 = time.perf_counter()
    try:
        http_req = urllib.request.Request(
            url,
            data=json.dumps(body).encode("utf-8"),
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
            method="POST",
        )
        with opener.open(http_req, timeout=15) as resp:
            json.loads(resp.read().decode("utf-8"))
        dt = int((time.perf_counter() - t0) * 1000)
        return {"ok": True, "message": f"连接成功！模型 {model} 响应正常（{dt}ms）"}
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            detail = e.read().decode("utf-8")[:160]
        except Exception:
            pass
        if e.code == 401:
            return {"ok": False, "error": "API Key 无效或未启用（401），请检查是否复制完整"}
        if e.code == 402:
            return {"ok": False, "error": "账户余额不足（402），请先充值"}
        return {"ok": False, "error": f"接口返回 {e.code}：{detail}"}
    except Exception as e:
        hint = "（如访问海外模型请填写代理地址）" if preset == "gemini" else "（请检查网络连接）"
        return {"ok": False, "error": f"连接失败：{e} {hint}"}


def parse_multipart(content_type: str, body: bytes) -> bytes | None:
    raw = f"Content-Type: {content_type}\r\n\r\n".encode("utf-8") + body
    msg = BytesParser(policy=default).parsebytes(raw)
    for part in msg.iter_parts():
        if part.get_param("name", header="content-disposition") == "file":
            return part.get_payload(decode=True)
    return None


def norm_text(s: str) -> str:
    return re.sub(r"[\s·•\-_—:：,，.。!！?？()（）\[\]【】\"'“”‘’]+", "", (s or "").lower())


def _ocr_search(img: Image.Image, query: str, ox: int, oy: int, full_w: int, full_h: int):
    arr = np.array(img)[:, :, ::-1]
    result, _ = ocr_engine(arr)
    if not result:
        return []
    q = norm_text(query)
    candidates = []
    for box, text, conf in result:
        t = norm_text(text)
        if not t:
            continue
        xs = [p[0] + ox for p in box]
        ys = [p[1] + oy for p in box]
        cx = (min(xs) + max(xs)) / 2.0
        cy = (min(ys) + max(ys)) / 2.0
        nx = int(round(cx * 1000 / full_w))
        ny = int(round(cy * 1000 / full_h))
        score = 0.0
        if t == q:
            score = 100.0
        elif q in t:
            score = 85.0 - min(20.0, (len(t) - len(q)) * 2.0)
        elif t in q and len(t) >= 2:
            score = 70.0 * (len(t) / len(q))
        else:
            ratio = difflib.SequenceMatcher(None, q, t).ratio()
            if ratio >= 0.65:
                score = ratio * 65.0
        if score > 0:
            candidates.append({
                "text": text,
                "x": max(0, min(1000, nx)),
                "y": max(0, min(1000, ny)),
                "score": round(score, 1),
                "conf": round(float(conf), 2),
            })
    candidates.sort(key=lambda c: (-c["score"], -c["conf"]))
    return candidates


def run_ocr_find(query: str, image_b64: str | None = None, region: dict | None = None, hint_x=None, hint_y=None):
    t0 = time.perf_counter()
    if image_b64:
        raw = base64.b64decode(image_b64.split(",", 1)[-1])
        full_img = Image.open(io.BytesIO(raw)).convert("RGB")
    else:
        full_img = ImageGrab.grab().convert("RGB")
    full_w, full_h = full_img.size
    candidates = []
    if not region and hint_x is not None and hint_y is not None:
        hx, hy = float(hint_x), float(hint_y)
        region = {
            "x0": max(0, hx - 110),
            "y0": max(0, hy - 110),
            "x1": min(1000, hx + 110),
            "y1": min(1000, hy + 110),
        }
    if region:
        x0 = max(0, int(full_w * region.get("x0", 0) / 1000))
        y0 = max(0, int(full_h * region.get("y0", 0) / 1000))
        x1 = min(full_w, int(full_w * region.get("x1", 1000) / 1000))
        y1 = min(full_h, int(full_h * region.get("y1", 1000) / 1000))
        if x1 > x0 + 10 and y1 > y0 + 10:
            candidates = _ocr_search(full_img.crop((x0, y0, x1, y1)), query, x0, y0, full_w, full_h)
    if not candidates:
        candidates = _ocr_search(full_img, query, 0, 0, full_w, full_h)
    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    if not candidates:
        return {"found": False, "elapsed_ms": elapsed_ms, "matches": []}
    best = candidates[0]
    return {
        "found": True,
        "x": best["x"],
        "y": best["y"],
        "text": best["text"],
        "score": best["score"],
        "elapsed_ms": elapsed_ms,
        "matches": candidates[:5],
    }


def run_zoom_crop(nx: float, ny: float, size: int = 480, mark_x=None, mark_y=None):
    img = ImageGrab.grab().convert("RGB")
    full_w, full_h = img.size
    size = max(240, min(900, int(size)))
    cx = int(round(full_w * nx / 1000.0))
    cy = int(round(full_h * ny / 1000.0))
    half = size // 2
    x0 = max(0, min(full_w - size, cx - half))
    y0 = max(0, min(full_h - size, cy - half))
    x1 = min(full_w, x0 + size)
    y1 = min(full_h, y0 + size)

    crop = img.crop((x0, y0, x1, y1))
    draw = ImageDraw.Draw(crop, "RGBA")
    cw, ch = crop.size
    try:
        font = ImageFont.load_default(size=14)
    except Exception:
        font = None
    for i in range(1, 4):
        gx_px = int(cw * i / 4)
        gy_px = int(ch * i / 4)
        gx_val = int(round((x0 + gx_px) * 1000 / full_w))
        gy_val = int(round((y0 + gy_px) * 1000 / full_h))
        draw.line([(gx_px, 0), (gx_px, ch)], fill=(255, 60, 60, 150), width=1)
        draw.line([(0, gy_px), (cw, gy_px)], fill=(255, 60, 60, 150), width=1)
        draw.rectangle([(gx_px + 2, 2), (gx_px + 58, 22)], fill=(0, 0, 0, 210))
        draw.text((gx_px + 5, 4), f"x={gx_val}", fill=(255, 240, 60, 255), font=font)
        draw.rectangle([(2, gy_px + 2), (58, gy_px + 22)], fill=(0, 0, 0, 210))
        draw.text((5, gy_px + 4), f"y={gy_val}", fill=(255, 240, 60, 255), font=font)

    if mark_x is not None and mark_y is not None:
        mx = int(round(full_w * float(mark_x) / 1000.0)) - x0
        my = int(round(full_h * float(mark_y) / 1000.0)) - y0
        if 0 <= mx <= cw and 0 <= my <= ch:
            r = 16
            draw.ellipse([(mx - r, my - r), (mx + r, my + r)], outline=(255, 30, 30, 255), width=3)
            draw.line([(mx - r - 8, my), (mx + r + 8, my)], fill=(255, 30, 30, 255), width=3)
            draw.line([(mx, my - r - 8), (mx, my + r + 8)], fill=(255, 30, 30, 255), width=3)
            lx = min(cw - 54, max(4, mx + 18))
            ly = min(ch - 22, max(4, my - 22))
            draw.rectangle([(lx, ly), (lx + 48, ly + 19)], fill=(210, 20, 20, 230))
            draw.text((lx + 4, ly + 2), "LAST", fill=(255, 255, 255, 255), font=font)

    buf = io.BytesIO()
    crop.save(buf, format="JPEG", quality=90)
    b64 = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
    return {
        "image": b64,
        "rect": {
            "x0": int(round(x0 * 1000 / full_w)),
            "y0": int(round(y0 * 1000 / full_h)),
            "x1": int(round(x1 * 1000 / full_w)),
            "y1": int(round(y1 * 1000 / full_h)),
        },
    }


user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32
WM_CLOSE = 0x0010
SW_MINIMIZE = 6
SW_MAXIMIZE = 3
SW_RESTORE = 9
VK_VOLUME_MUTE = 0xAD
VK_VOLUME_DOWN = 0xAE
VK_VOLUME_UP = 0xAF
KEYEVENTF_KEYUP = 0x0002


def adjust_volume(mode: str, steps: int = 5):
    mode = (mode or "").lower().strip()
    steps = max(1, min(25, int(steps)))
    if mode == "mute":
        user32.keybd_event(VK_VOLUME_MUTE, 0, 0, 0)
        user32.keybd_event(VK_VOLUME_MUTE, 0, KEYEVENTF_KEYUP, 0)
        return {"ok": True, "message": "已切换静音"}
    vk = VK_VOLUME_UP if mode == "up" else VK_VOLUME_DOWN
    for _ in range(steps):
        user32.keybd_event(vk, 0, 0, 0)
        user32.keybd_event(vk, 0, KEYEVENTF_KEYUP, 0)
    return {"ok": True, "message": "已调大音量" if mode == "up" else "已调小音量"}


WINDOW_ALIASES = {
    "浏览器": ["msedge", "chrome", "edge", "firefox"],
    "browser": ["msedge", "chrome", "edge", "firefox"],
    "网页": ["msedge", "chrome", "edge"],
    "edge": ["msedge", "edge"],
    "edge浏览器": ["msedge", "edge"],
    "谷歌": ["chrome"],
    "谷歌浏览器": ["chrome"],
    "chrome": ["chrome"],
    "微信": ["weixin", "wechat"],
    "qq": ["qq"],
    "qq音乐": ["qqmusic"],
    "网易云音乐": ["cloudmusic", "网易云"],
    "酷狗音乐": ["kugou", "酷狗"],
    "钉钉": ["dingtalk", "钉钉"],
    "飞书": ["feishu", "lark", "飞书"],
    "wegame": ["wegame", "tgp_daemon"],
    "英雄联盟": ["leagueclient", "leagueoflegends", "leagueclientux"],
    "lol": ["leagueclient", "leagueoflegends", "leagueclientux"],
    "抖音": ["抖音", "douyin"],
    "夸克": ["quark", "夸克"],
    "剪映": ["jianying", "剪映"],
    "网易云": ["cloudmusic", "网易云"],
    "酷狗": ["kugou", "酷狗"],
    "记事本": ["notepad", "记事本"],
    "资源管理器": ["explorer"],
    "文件夹": ["explorer"],
}


def get_process_name(pid: int) -> str:
    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    h = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not h:
        return ""
    try:
        buf = ctypes.create_unicode_buffer(260)
        size = wintypes.DWORD(260)
        if kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size)):
            return os.path.splitext(os.path.basename(buf.value))[0].lower()
    finally:
        kernel32.CloseHandle(h)
    return ""


def list_visible_windows():
    windows = []
    WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def callback(hwnd, _):
        if not user32.IsWindowVisible(hwnd):
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        if length <= 0:
            return True
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        title = buf.value.strip()
        if not title or title in ("Opensky", "Opensky Pet", "大肥鱼桌宠", "大肥鱼语音助手", "大肥鱼语音助手配置", "大肥鱼语音助手 · 快速配置", "Program Manager", "Microsoft Text Input Application"):
            return True
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        proc = get_process_name(pid.value)
        windows.append({"hwnd": int(hwnd), "pid": int(pid.value), "process": proc, "title": title})
        return True

    user32.EnumWindows(WNDENUMPROC(callback), 0)
    return windows


PROTECTED_PROCS = {
    "system", "idle", "registry", "smss", "csrss", "wininit", "winlogon",
    "services", "lsass", "lsaiso", "svchost", "dwm", "explorer", "taskhostw",
    "sihost", "ctfmon", "fontdrvhost", "conhost", "audiodg", "spoolsv",
    "searchindexer", "runtimebroker", "shellexperiencehost",
    "startmenuexperiencehost", "applicationframehost", "msmpeng",
    "securityhealthservice", "electron", "python", "pythonw",
    "cmd", "powershell", "pwsh",
}


def list_all_windows():
    windows = []
    WNDENUMPROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

    def callback(hwnd, _):
        length = user32.GetWindowTextLengthW(hwnd)
        if length <= 0:
            return True
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        title = buf.value.strip()
        if not title:
            return True
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        proc = get_process_name(pid.value)
        if proc:
            windows.append({"hwnd": int(hwnd), "pid": int(pid.value), "process": proc, "title": title})
        return True

    user32.EnumWindows(WNDENUMPROC(callback), 0)
    return windows


def list_running_processes():
    import csv
    procs = []
    try:
        out = subprocess.check_output(
            ["tasklist", "/FO", "CSV", "/NH"],
            creationflags=0x08000000,
            timeout=5,
        )
        text = out.decode("mbcs", errors="replace")
        for row in csv.reader(text.splitlines()):
            if len(row) < 2:
                continue
            exe = row[0].strip()
            try:
                pid = int(row[1].strip())
            except Exception:
                continue
            stem = os.path.splitext(exe)[0].lower()
            if stem:
                procs.append({"stem": stem, "exe": exe, "pid": pid})
    except Exception:
        pass
    return procs


def kill_app_by_query(query: str):
    q = norm_text(query)
    if len(q) < 2 or q in ("窗口", "当前窗口", "这个窗口", "它", "系统", "桌面", "windows"):
        return {"ok": False, "error": f"出于安全原因，不支持模糊结束「{query}」，请指定具体软件名"}

    keys = WINDOW_ALIASES.get(q, [q])
    self_pids = {os.getpid(), os.getppid()}
    running = list_running_processes()
    running_by_stem = {}
    for p in running:
        running_by_stem.setdefault(p["stem"], []).append(p)

    # 1. Exact or prefix match against running process names
    target_stems = []
    for k in keys:
        kn = norm_text(k)
        if not kn:
            continue
        for stem in running_by_stem:
            ns = norm_text(stem)
            if ns == kn and stem not in target_stems:
                target_stems.append(stem)
    if not target_stems:
        for k in keys:
            kn = norm_text(k)
            if len(kn) < 3:
                continue
            for stem in running_by_stem:
                ns = norm_text(stem)
                if (ns.startswith(kn) or kn in ns) and stem not in target_stems:
                    target_stems.append(stem)

    # 2. Fallback: match against ALL top-level windows (including system-tray hidden windows!)
    if not target_stems:
        all_wins = list_all_windows()
        for w in all_wins:
            p = norm_text(w["process"])
            t = norm_text(w["title"])
            if any(k == p or k == t or (len(k) >= 2 and (k in t or k in p)) for k in keys):
                if w["process"] and w["process"] not in target_stems:
                    target_stems.append(w["process"])
                    break

    if not target_stems:
        return {"ok": False, "error": f"当前未找到正在运行的「{query}」进程"}

    # Filter protected system/self processes
    safe_stems = [s for s in target_stems if s.lower() not in PROTECTED_PROCS]
    if not safe_stems:
        return {"ok": False, "error": f"「{query}」属于受保护的系统或核心进程，已拒绝强制结束"}

    killed_names = []
    killed_count = 0
    for stem in safe_stems[:3]:
        items = [p for p in running_by_stem.get(stem, []) if p["pid"] not in self_pids]
        if not items:
            continue
        exe_name = items[0]["exe"]
        try:
            r = subprocess.run(
                ["taskkill", "/F", "/T", "/IM", exe_name],
                capture_output=True,
                creationflags=0x08000000,
                timeout=6,
            )
            if r.returncode == 0:
                killed_names.append(exe_name)
                killed_count += len(items)
        except Exception:
            pass

    if not killed_names:
        return {"ok": False, "error": f"未能结束「{query}」进程（可能需要更高权限或进程已退出）"}
    return {"ok": True, "message": f"已彻底结束进程：{', '.join(killed_names)}（共 {killed_count} 个）"}


def manage_window(action: str, query: str = ""):
    if action == "kill":
        return kill_app_by_query(query)
    wins = list_visible_windows()
    if action == "list":
        return {"ok": True, "windows": [{"process": w["process"], "title": w["title"]} for w in wins[:20]]}

    q = norm_text(query)
    if not q or q in ("窗口", "当前窗口", "这个窗口", "它"):
        if not wins:
            return {"ok": False, "error": "没有找到可操作的窗口"}
        target = wins[0]
    else:
        keys = WINDOW_ALIASES.get(q, [q])
        exact = []
        matched = []
        for w in wins:
            p = norm_text(w["process"])
            t = norm_text(w["title"])
            if p in keys or t in keys:
                exact.append(w)
            elif any(k in p or k in t for k in keys):
                matched.append(w)
        matched = exact or matched
        if not matched:
            return {"ok": False, "error": f"当前没有找到打开的「{query}」窗口"}
        target = matched[0]

    hwnd = target["hwnd"]
    if action == "close":
        user32.PostMessageW(hwnd, WM_CLOSE, 0, 0)
        return {"ok": True, "message": f"已关闭 {target['title']}"}
    if action == "minimize":
        user32.ShowWindow(hwnd, SW_MINIMIZE)
        return {"ok": True, "message": f"已最小化 {target['title']}"}
    if action == "maximize":
        user32.ShowWindow(hwnd, SW_MAXIMIZE)
        user32.SetForegroundWindow(hwnd)
        return {"ok": True, "message": f"已最大化 {target['title']}"}
    if action == "focus":
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, SW_RESTORE)
        user32.SetForegroundWindow(hwnd)
        return {"ok": True, "message": f"已切换到 {target['title']}"}
    return {"ok": False, "error": f"未知窗口操作: {action}"}


FILE_TYPE_EXTS = {
    "压缩包": {".zip", ".rar", ".7z", ".tar", ".gz", ".tgz"},
    "压缩文件": {".zip", ".rar", ".7z", ".tar", ".gz", ".tgz"},
    "文档": {".docx", ".doc", ".pdf", ".txt", ".md", ".rtf"},
    "word": {".docx", ".doc"},
    "pdf": {".pdf"},
    "表格": {".xlsx", ".xls", ".csv"},
    "excel": {".xlsx", ".xls", ".csv"},
    "ppt": {".pptx", ".ppt"},
    "幻灯片": {".pptx", ".ppt"},
    "图片": {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"},
    "照片": {".png", ".jpg", ".jpeg", ".webp", ".heic"},
    "截图": {".png", ".jpg", ".jpeg", ".webp"},
    "视频": {".mp4", ".mkv", ".mov", ".webm", ".avi"},
    "音频": {".mp3", ".wav", ".flac", ".m4a", ".aac"},
    "安装包": {".exe", ".msi"},
}

SKIP_SCAN_DIRS = {
    "windows", "program files", "program files (x86)", "programdata", "appdata",
    "$recycle.bin", "system volume information", "node_modules", ".git", "__pycache__",
    "venv", "venvs", ".venv", "runtime", "models", "steamlibrary", "windowsapps",
    "msocache", "perflogs", "recovery", "miniconda3", "anaconda3", "conda",
    "cache", ".cache", "temp", "tmp", ".secrets", ".ssh", ".aws", ".gnupg",
    "electron-userdata", "site-packages", "lib", "libs", "packages",
}

BLOCKED_SECRET_DIRS = {".secrets", ".ssh", ".aws", ".gnupg", ".kube"}
BLOCKED_SECRET_FILES = {
    "portable_config.json", "habits.json", "oauth_creds.json", "preferences.json",
    "id_rsa", "id_ed25519", ".env", ".env.local", ".netrc", ".npmrc",
    "cookies", "login data", "key4.db", "logins.json",
}

try:
    from pypinyin import lazy_pinyin as _lazy_pinyin
except Exception:
    _lazy_pinyin = None


def _is_blocked_secret_path(p: str) -> bool:
    try:
        real = os.path.normcase(os.path.realpath(p)).replace("/", "\\")
    except Exception:
        real = os.path.normcase(os.path.abspath(p)).replace("/", "\\")
    parts = [seg for seg in real.split("\\") if seg]
    if any(seg in BLOCKED_SECRET_DIRS for seg in parts):
        return True
    base = parts[-1] if parts else ""
    if base in BLOCKED_SECRET_FILES or base.startswith(".env."):
        return True
    return False


def _to_pinyin_str(text: str) -> str:
    if _lazy_pinyin is None:
        return text.lower()
    try:
        return "".join(_lazy_pinyin(text)).lower()
    except Exception:
        return text.lower()


def _has_cjk(text: str) -> bool:
    return any("\u4e00" <= ch <= "\u9fff" for ch in text)


def find_local_files(req: dict):
    from collections import deque

    query = str(req.get("query") or "").strip()
    limit = max(1, min(12, int(req.get("limit") or 8)))
    if not query:
        return {"ok": False, "error": "请提供要查找的文件关键词"}

    t0 = time.perf_counter()
    raw_tokens = [t.strip() for t in re.split(r"[\s,，、/\\+]+", query) if t.strip()]
    wanted_exts = set()
    keywords = []
    for tok in raw_tokens:
        low = tok.lower()
        clean_tok = re.sub(r"^(?:这个|那个|我的|一下|把|叫|名为)", "", tok)
        clean_tok = re.sub(r"(?:的|文件)$", "", clean_tok).strip()
        low_clean = clean_tok.lower()
        if low in FILE_TYPE_EXTS:
            wanted_exts |= FILE_TYPE_EXTS[low]
            continue
        if low_clean in FILE_TYPE_EXTS:
            wanted_exts |= FILE_TYPE_EXTS[low_clean]
            continue
        matched_suffix = False
        for k_type, exts in FILE_TYPE_EXTS.items():
            if len(clean_tok) > len(k_type) and low_clean.endswith(k_type):
                wanted_exts |= exts
                stem = clean_tok[: -len(k_type)].strip()
                if stem:
                    keywords.append(stem)
                matched_suffix = True
                break
        if matched_suffix:
            continue
        if re.fullmatch(r"\.?[a-z0-9]{2,5}", low) and ("." + low.lstrip(".")) in {
            ".zip", ".rar", ".7z", ".pdf", ".docx", ".doc", ".xlsx", ".xls", ".pptx", ".ppt",
            ".png", ".jpg", ".jpeg", ".mp4", ".mp3", ".txt", ".md", ".csv", ".exe", ".msi", ".webm", ".gif",
        }:
            wanted_exts.add("." + low.lstrip("."))
            continue
        if clean_tok and clean_tok not in ("文件", "东西", "资料", "桌面", "下载", "助手"):
            keywords.append(clean_tok)

    if not keywords and not wanted_exts:
        keywords = [query]

    kw_infos = []
    for kw in keywords:
        low = kw.lower()
        has_cn = _has_cjk(kw)
        kw_infos.append((low, _to_pinyin_str(kw) if has_cn else low, has_cn))

    # Tiered BFS roots with per-tier budgets so Desktop/Downloads/OneDrive are NEVER starved
    home = os.path.expanduser("~")
    onedrive = os.environ.get("OneDrive") or os.path.join(home, "OneDrive")
    seen_roots = set()

    def build_tier(paths_with_depth):
        out = []
        for p, md in paths_with_depth:
            if not p or not os.path.isdir(p):
                continue
            norm = os.path.normcase(os.path.realpath(p))
            if norm in seen_roots:
                continue
            seen_roots.add(norm)
            out.append((os.path.abspath(p), md))
        return out

    tier_user = build_tier([
        (os.path.join(home, "Desktop"), 3),
        (os.path.join(home, "Downloads"), 3),
        (os.path.join(onedrive, "Desktop"), 3),
        (os.path.join(onedrive, "桌面"), 3),
        (os.path.join(home, "Documents"), 3),
        (os.path.join(onedrive, "Documents"), 3),
        (os.path.join(home, "Pictures"), 2),
        (os.path.join(home, "Videos"), 2),
    ])
    tier_app_parent = build_tier([(os.path.dirname(BASE_DIR), 2)])
    tier_drives = build_tier([("D:\\", 2), ("E:\\", 2), ("F:\\", 2)])

    now = time.time()
    candidates = {}

    def score_file(full_path: str, name: str, st):
        if _is_blocked_secret_path(full_path):
            return
        low_name = name.lower()
        ext = os.path.splitext(low_name)[1]
        score = 0
        matched_kws = 0
        name_py = None
        for kw_low, kw_py, has_cn in kw_infos:
            if kw_low in low_name:
                score += 70
                matched_kws += 1
            elif has_cn:
                if name_py is None:
                    name_py = _to_pinyin_str(name)
                if kw_py and kw_py in name_py:
                    score += 50
                    matched_kws += 1
                else:
                    cn_chars = [c for c in kw_low if "\u4e00" <= c <= "\u9fff"]
                    if len(cn_chars) >= 3:
                        hits = sum(1 for c in set(cn_chars) if c in low_name)
                        if hits >= max(2, len(set(cn_chars)) - 1):
                            score += 28
                            matched_kws += 1
        if kw_infos and matched_kws == 0:
            return
        if kw_infos and matched_kws == len(kw_infos):
            score += 30
        if wanted_exts:
            if ext in wanted_exts:
                score += 40
            else:
                score -= 25
        if score <= 0:
            return
        age = max(0.0, now - st.st_mtime)
        if age < 86400:
            score += 22
        elif age < 86400 * 7:
            score += 12
        norm_p = os.path.normcase(full_path)
        prev = candidates.get(norm_p)
        if prev is None or score > prev[0]:
            candidates[norm_p] = (score, st.st_mtime, full_path, name, st.st_size)

    def bfs_scan(roots_list, budget_sec: float):
        if not roots_list:
            return
        deadline = time.perf_counter() + budget_sec
        q = deque((rp, md) for rp, md in roots_list)
        visited = set()
        while q and time.perf_counter() < deadline:
            cur, depth_left = q.popleft()
            norm_c = os.path.normcase(cur)
            if norm_c in visited:
                continue
            visited.add(norm_c)
            try:
                with os.scandir(cur) as it:
                    for entry in it:
                        if time.perf_counter() >= deadline:
                            return
                        try:
                            ename = entry.name
                            if entry.is_dir(follow_symlinks=False):
                                low_d = ename.lower()
                                if (
                                    depth_left > 0
                                    and low_d not in SKIP_SCAN_DIRS
                                    and low_d not in BLOCKED_SECRET_DIRS
                                    and not ename.startswith("$")
                                ):
                                    q.append((entry.path, depth_left - 1))
                            elif entry.is_file(follow_symlinks=False):
                                st = entry.stat(follow_symlinks=False)
                                score_file(entry.path, ename, st)
                        except OSError:
                            continue
            except OSError:
                continue

    bfs_scan(tier_user, 0.7)
    bfs_scan(tier_app_parent, 0.3)
    bfs_scan(tier_drives, 0.5)

    ranked = sorted(candidates.values(), key=lambda x: (x[0], x[1]), reverse=True)[:limit]
    files = []
    for _, mtime, full_path, name, size_bytes in ranked:
        files.append({
            "name": name,
            "path": full_path,
            "size_mb": round(size_bytes / (1024 * 1024), 2),
            "modified": time.strftime("%Y-%m-%d %H:%M", time.localtime(mtime)),
        })
    dt = int((time.perf_counter() - t0) * 1000)
    print(f"[files] find '{query}' -> {len(files)} hits ({dt}ms)", flush=True)
    return {"ok": True, "files": files, "elapsed_ms": dt}


def copy_file_to_clipboard(req: dict):
    import struct

    raw_path = str(req.get("path") or "").strip().strip('"').strip("'")
    if not raw_path:
        return {"ok": False, "error": "缺少文件路径"}
    try:
        real_path = os.path.realpath(raw_path)
    except Exception:
        return {"ok": False, "error": "无效的文件路径"}
    if _is_blocked_secret_path(raw_path) or _is_blocked_secret_path(real_path):
        return {"ok": False, "error": "出于隐私安全，禁止复制密钥或敏感配置文件"}
    if not os.path.isfile(real_path):
        return {"ok": False, "error": f"找不到该文件（仅支持复制单个文件，不支持复制整个目录）：{raw_path}"}

    # Dedicated WinDLL instances avoid mutating global ctypes.windll signatures
    u32 = ctypes.WinDLL("user32", use_last_error=True)
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    u32.OpenClipboard.argtypes = [wintypes.HWND]
    u32.OpenClipboard.restype = wintypes.BOOL
    u32.EmptyClipboard.argtypes = []
    u32.EmptyClipboard.restype = wintypes.BOOL
    u32.SetClipboardData.argtypes = [wintypes.UINT, ctypes.c_void_p]
    u32.SetClipboardData.restype = ctypes.c_void_p
    u32.CloseClipboard.argtypes = []
    u32.CloseClipboard.restype = wintypes.BOOL
    k32.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
    k32.GlobalAlloc.restype = ctypes.c_void_p
    k32.GlobalLock.argtypes = [ctypes.c_void_p]
    k32.GlobalLock.restype = ctypes.c_void_p
    k32.GlobalUnlock.argtypes = [ctypes.c_void_p]
    k32.GlobalUnlock.restype = wintypes.BOOL
    k32.GlobalFree.argtypes = [ctypes.c_void_p]
    k32.GlobalFree.restype = ctypes.c_void_p

    # DROPFILES header (20 bytes): pFiles=20, pt.x=0, pt.y=0, fNC=0, fWide=1
    payload = struct.pack("<IiiII", 20, 0, 0, 0, 1) + real_path.encode("utf-16le") + b"\x00\x00\x00\x00"
    GMEM_MOVEABLE = 0x0002
    GMEM_ZEROINIT = 0x0040
    CF_HDROP = 15

    hmem = k32.GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, len(payload))
    if not hmem:
        return {"ok": False, "error": "分配剪贴板内存失败"}
    ptr = k32.GlobalLock(hmem)
    if not ptr:
        k32.GlobalFree(hmem)
        return {"ok": False, "error": "锁定剪贴板内存失败"}
    ctypes.memmove(ptr, payload, len(payload))
    k32.GlobalUnlock(hmem)

    opened = False
    for _ in range(6):
        if u32.OpenClipboard(None):
            opened = True
            break
        time.sleep(0.03)
    if not opened:
        k32.GlobalFree(hmem)
        return {"ok": False, "error": "剪贴板正被其他程序占用，请稍后重试"}

    try:
        if not u32.EmptyClipboard():
            k32.GlobalFree(hmem)
            return {"ok": False, "error": "清空剪贴板失败"}
        if not u32.SetClipboardData(CF_HDROP, hmem):
            k32.GlobalFree(hmem)
            return {"ok": False, "error": "写入剪贴板文件对象失败"}
        # Clipboard now owns hmem; do NOT GlobalFree it.
    finally:
        u32.CloseClipboard()

    name = os.path.basename(real_path)
    print(f"[files] copied to clipboard (CF_HDROP): {name}", flush=True)
    return {"ok": True, "name": name, "path": real_path, "message": f"已将文件「{name}」复制到剪贴板"}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        if args and isinstance(args[0], str) and "POST /kws " in args[0]:
            return
        print(f"[helper] {fmt % args}", flush=True)

    def send_json(self, code: int, obj: dict):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def read_json(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def do_GET(self):
        if self.path == "/health":
            cfg = load_config()
            return self.send_json(200, {
                "status": "ok",
                "asr": cfg.get("asrMode", "bailian"),
                "kws": _kws is not None,
                "wake_words": _kws_words,
                "features": ["asr", "ocr", "windows", "zoom", "kws", "balance", "test"],
            })
        if self.path == "/windows":
            return self.send_json(200, manage_window("list"))
        if self.path == "/wakewords":
            return self.send_json(200, {"ok": True, "words": _kws_words})
        if self.path.startswith("/balance"):
            prov = ""
            if "provider=" in self.path:
                prov = self.path.split("provider=", 1)[1].split("&", 1)[0]
            return self.send_json(200, query_balance_and_usage(prov))
        self.send_json(404, {"error": "not found"})

    def do_POST(self):
        try:
            if self.path == "/inference":
                length = int(self.headers.get("Content-Length", "0"))
                body = self.rfile.read(length)
                file_bytes = parse_multipart(self.headers.get("Content-Type", ""), body)
                if not file_bytes:
                    return self.send_json(400, {"error": "missing file"})
                text = transcribe_audio(file_bytes)
                print(f"[asr] -> {text}", flush=True)
                return self.send_json(200, {"text": text})

            if self.path == "/test-config":
                req = self.read_json()
                return self.send_json(200, test_api_config(req))

            if self.path == "/habits/extract":
                req = self.read_json()
                return self.send_json(200, extract_habits_from_history(req))

            if self.path == "/habits/parse":
                req = self.read_json()
                return self.send_json(200, parse_natural_habit(req))

            if self.path == "/habits/test":
                req = self.read_json()
                return self.send_json(200, test_habit_llm(req))

            if self.path == "/list-models":
                req = self.read_json()
                return self.send_json(200, list_available_models(req))

            if self.path == "/files/find":
                req = self.read_json()
                return self.send_json(200, find_local_files(req))

            if self.path == "/files/copy":
                req = self.read_json()
                return self.send_json(200, copy_file_to_clipboard(req))

            if self.path == "/ocr":
                req = self.read_json()
                res = run_ocr_find(
                    req.get("query", ""),
                    req.get("image"),
                    req.get("region"),
                    req.get("x"),
                    req.get("y"),
                )
                print(f"[ocr] '{req.get('query')}' -> found={res['found']} ({res.get('x')},{res.get('y')}) {res['elapsed_ms']}ms", flush=True)
                return self.send_json(200, res)

            if self.path == "/zoom":
                req = self.read_json()
                res = run_zoom_crop(
                    float(req.get("x", 500)),
                    float(req.get("y", 500)),
                    int(req.get("size", 480)),
                    req.get("mark_x"),
                    req.get("mark_y"),
                )
                return self.send_json(200, res)

            if self.path.startswith("/kws/reset"):
                if _kws is not None:
                    with _kws_lock:
                        _kws.reset_stream(_kws_stream)
                return self.send_json(200, {"ok": True})

            if self.path.startswith("/kws"):
                length = int(self.headers.get("Content-Length", "0"))
                pcm = self.rfile.read(length) if length > 0 else b""
                sr = int(self.headers.get("X-Sample-Rate", "24000"))
                res = feed_kws_pcm(pcm, sr)
                if res.get("detected"):
                    print(f"[kws] WAKE DETECTED -> {res['keyword']}", flush=True)
                return self.send_json(200, res)

            if self.path == "/wakewords":
                req = self.read_json()
                words = [str(w).strip() for w in (req.get("words") or []) if str(w).strip()]
                if not words:
                    return self.send_json(400, {"error": "wake words cannot be empty"})
                with open(WAKE_WORDS_FILE, "w", encoding="utf-8") as f:
                    f.write("\n".join(words) + "\n")
                init_kws(words)
                return self.send_json(200, {"ok": True, "words": _kws_words})

            if self.path == "/usage/record":
                req = self.read_json()
                day = record_usage(
                    provider=str(req.get("provider", "")),
                    model=str(req.get("model", "")),
                    prompt_tokens=int(req.get("prompt_tokens", 0)),
                    completion_tokens=int(req.get("completion_tokens", 0)),
                )
                return self.send_json(200, {"ok": True, "today": day})

            if self.path == "/volume":
                req = self.read_json()
                res = adjust_volume(req.get("mode", "down"), req.get("steps", 5))
                return self.send_json(200, res)

            if self.path == "/windows":
                req = self.read_json()
                res = manage_window(req.get("action", "list"), req.get("query", ""))
                return self.send_json(200, res)

            self.send_json(404, {"error": "not found"})
        except (BrokenPipeError, ConnectionAbortedError, ConnectionResetError):
            pass
        except urllib.error.HTTPError as exc:
            detail = ""
            try:
                detail = exc.read().decode("utf-8", errors="replace")[:300]
            except Exception:
                pass
            print(f"[helper] HTTP {exc.code} on {self.path}: {detail}", flush=True)
            try:
                self.send_json(500, {"error": f"HTTP {exc.code}: {detail or exc.reason}"})
            except OSError:
                pass
        except Exception as exc:
            print(f"[helper] error on {self.path}: {exc}", flush=True)
            try:
                self.send_json(500, {"error": str(exc)})
            except OSError:
                pass


def watch_parent_stdin():
    try:
        sys.stdin.read()
    except Exception:
        pass
    print("[helper] parent stdin closed, exiting cleanly.", flush=True)
    os._exit(0)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=int(os.environ.get("OPENSKY_WHISPER_PORT", "8178")))
    parser.add_argument("--watch-stdin", action="store_true")
    args = parser.parse_args()
    if args.watch_stdin:
        threading.Thread(target=watch_parent_stdin, daemon=True).start()
    print(f"DaFeiYu Portable Helper listening on http://127.0.0.1:{args.port}", flush=True)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    server.serve_forever()
