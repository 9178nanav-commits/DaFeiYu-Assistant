const fs = require("node:fs");
const path = require("node:path");

const MAX_HABITS = 10;
const AUTO_EXTRACT_EVERY = 5;

function cleanPhrase(s) {
  return String(s || "")
    .trim()
    .replace(/^[「『"“'‘]+|[」』"”'’]+$/g, "")
    .replace(/[，,。！？.!?、；;]+$/g, "")
    .trim();
}

function normKey(s) {
  return cleanPhrase(s)
    .toLowerCase()
    .replace(/^(?:请|帮我|给我|我要|我想|来|一下|把)/g, "")
    .replace(/(?:一下|吧)$/g, "")
    .replace(/[\s，,。！？.!?、；;]+/g, "");
}

class HabitStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = { habits: [], recent: [], sinceExtract: 0, autoExtract: true };
    this.load();
  }

  load() {
    if (!this.filePath || !fs.existsSync(this.filePath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      if (raw && typeof raw === "object") {
        this.data = {
          habits: Array.isArray(raw.habits) ? raw.habits.slice(0, MAX_HABITS) : [],
          recent: Array.isArray(raw.recent) ? raw.recent.slice(-40) : [],
          sinceExtract: Number(raw.sinceExtract) || 0,
          autoExtract: raw.autoExtract !== false,
          habitPreset: typeof raw.habitPreset === "string" ? raw.habitPreset : "",
          habitModel: typeof raw.habitModel === "string" ? raw.habitModel : "",
          habitBaseUrl: typeof raw.habitBaseUrl === "string" ? raw.habitBaseUrl : "",
          habitApiKey: typeof raw.habitApiKey === "string" ? raw.habitApiKey : "",
          habitProxy: typeof raw.habitProxy === "string" ? raw.habitProxy : "",
          habitKeysByPreset: raw.habitKeysByPreset && typeof raw.habitKeysByPreset === "object" ? raw.habitKeysByPreset : {},
        };
      }
    } catch {}
  }

  save() {
    if (!this.filePath) return;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = this.filePath + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), "utf8");
      fs.renameSync(tmp, this.filePath);
    } catch {}
  }

  list() {
    return this.data.habits.slice();
  }

  setAutoExtract(enabled) {
    this.data.autoExtract = !!enabled;
    this.save();
  }

  setModelConfig({ habitPreset, habitModel, habitBaseUrl, habitApiKey, habitProxy, habitKeysByPreset } = {}) {
    if (typeof habitPreset === "string") this.data.habitPreset = habitPreset.trim();
    if (typeof habitModel === "string") this.data.habitModel = habitModel.trim();
    if (typeof habitBaseUrl === "string") this.data.habitBaseUrl = habitBaseUrl.trim();
    if (typeof habitApiKey === "string") this.data.habitApiKey = habitApiKey.trim();
    if (typeof habitProxy === "string") this.data.habitProxy = habitProxy.trim();
    if (habitKeysByPreset && typeof habitKeysByPreset === "object") {
      const merged = { ...(this.data.habitKeysByPreset || {}) };
      for (const [k, v] of Object.entries(habitKeysByPreset)) {
        if (typeof v === "string") merged[k] = v.trim();
      }
      this.data.habitKeysByPreset = merged;
    }
    this.save();
  }

  modelConfig() {
    return {
      habitPreset: this.data.habitPreset || "",
      habitModel: this.data.habitModel || "",
      habitBaseUrl: this.data.habitBaseUrl || "",
      habitApiKey: this.data.habitApiKey || "",
      habitProxy: this.data.habitProxy || "",
      habitKeysByPreset: this.data.habitKeysByPreset || {},
    };
  }

  add(item) {
    const clean = {
      id: item.id || "h_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      kind: item.kind === "shortcut" ? "shortcut" : "rule",
      trigger: cleanPhrase(item.trigger || ""),
      actionText: cleanPhrase(item.actionText || ""),
      app: cleanPhrase(item.app || ""),
      note: cleanPhrase(item.note || "").slice(0, 60),
      source: item.source || "manual",
      createdAt: item.createdAt || new Date().toISOString(),
    };
    if (clean.kind === "shortcut" && (!clean.trigger || !clean.actionText)) return null;
    if (clean.kind === "rule" && !clean.note) return null;

    // Deduplicate by trigger (shortcut) or normalized note (rule)
    const idx = this.data.habits.findIndex((h) => {
      if (clean.kind === "shortcut" && h.kind === "shortcut") {
        return normKey(h.trigger) === normKey(clean.trigger);
      }
      if (clean.kind === "rule" && h.kind === "rule") {
        return normKey(h.note) === normKey(clean.note);
      }
      return false;
    });
    if (idx >= 0) {
      this.data.habits[idx] = { ...this.data.habits[idx], ...clean, id: this.data.habits[idx].id };
      this.lastError = "";
      this.save();
      return this.data.habits[idx];
    } else {
      if (this.data.habits.length >= MAX_HABITS) {
        // Evict oldest auto habit first; never silently delete a user's manual habit
        const autoIdx = this.data.habits.findIndex((h) => h.source === "auto");
        if (autoIdx >= 0) {
          this.data.habits.splice(autoIdx, 1);
        } else {
          this.lastError = `习惯已满 ${MAX_HABITS} 条，请先删除一条旧习惯再添加`;
          return null;
        }
      }
      this.data.habits.push(clean);
    }
    this.lastError = "";
    this.save();
    return clean;
  }

  remove(id) {
    const before = this.data.habits.length;
    this.data.habits = this.data.habits.filter((h) => h.id !== id);
    if (this.data.habits.length !== before) this.save();
    return this.data.habits.length !== before;
  }

  removeByQuery(query) {
    const q = cleanPhrase(query);
    if (!this.data.habits.length) return null;
    if (!q || /^(?:刚才|上一条|最后一条|刚才那条|那条|这个)/.test(q)) {
      const removed = this.data.habits.pop();
      this.save();
      return removed;
    }
    const nq = normKey(q);
    if (!nq) return null;
    const idx = this.data.habits.findIndex((h) => {
      const nt = h.trigger ? normKey(h.trigger) : "";
      const nn = h.note ? normKey(h.note) : "";
      const na = h.actionText ? normKey(h.actionText) : "";
      if (nt && nt === nq) return true;
      if (nq.length < 2) return false;
      return (
        (nt && (nt.includes(nq) || (nt.length >= 2 && nq.includes(nt)))) ||
        (nn && nn.includes(nq)) ||
        (na && na.includes(nq))
      );
    });
    if (idx < 0) return null;
    const [removed] = this.data.habits.splice(idx, 1);
    this.save();
    return removed;
  }

  clearAll() {
    this.data.habits = [];
    this.save();
  }

  recordCommand(text) {
    const clean = cleanPhrase(text);
    if (!clean || clean.length < 2 || clean.length > 80) return false;
    if (/^(?:下滑|上滑|往下|往上|暂停|播放|下一个|上一个|没事了|算了|取消|停止)$/.test(clean)) {
      return false;
    }
    const now = Date.now();
    const curKey = normKey(clean);
    const charOverlap = (a, b) => {
      if (!a || !b) return 0;
      if (a === b || a.includes(b) || b.includes(a)) return 1;
      const sa = new Set([...a]);
      const sb = new Set([...b]);
      let inter = 0;
      for (const ch of sa) if (sb.has(ch)) inter++;
      if (inter < 3) return 0;
      return (2 * inter) / Math.max(1, sa.size + sb.size);
    };
    // Deduplicate retries of the same/similar command within 10 minutes so debugging retries aren't mistaken for habits
    const dupIdx = this.data.recent.findIndex((r) => {
      const ts = Date.parse(r?.at || "");
      if (!Number.isFinite(ts) || now - ts > 10 * 60 * 1000) return false;
      return charOverlap(curKey, normKey(r.text || "")) >= 0.6;
    });
    if (dupIdx >= 0) {
      this.data.recent[dupIdx] = { text: clean, at: new Date(now).toISOString() };
      this.save();
      return false;
    }
    this.data.recent.push({ text: clean, at: new Date(now).toISOString() });
    if (this.data.recent.length > 40) this.data.recent = this.data.recent.slice(-40);
    this.data.sinceExtract += 1;
    this.save();
    return this.data.autoExtract && this.data.sinceExtract >= AUTO_EXTRACT_EVERY;
  }

  resetExtractCounter() {
    this.data.sinceExtract = 0;
    this.save();
  }

  recentTexts() {
    return this.data.recent.map((r) => r.text);
  }

  recentEntries() {
    return this.data.recent.map((r) => {
      const d = new Date(r.at || "");
      if (Number.isNaN(d.getTime())) return r.text;
      const pad = (n) => String(n).padStart(2, "0");
      const stamp = `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
      return `[${stamp}] ${r.text}`;
    });
  }

  // Parse a structured payload from the LLM's save_habit tool call ("trigger=>action" or concise rule)
  saveFromModel(payloadText) {
    const raw = cleanPhrase(payloadText);
    if (!raw) return null;
    const arrow = /^(.{1,20}?)\s*(?:=>|->|→|＝|=)\s*(.+)$/.exec(raw);
    if (arrow && arrow[1] && arrow[2]) {
      return this.add({
        kind: "shortcut",
        trigger: cleanPhrase(arrow[1]),
        actionText: cleanPhrase(arrow[2]),
        source: "voice",
      });
    }
    const colon = /^([^\s:：]{1,14})[:：]\s*(.+)$/.exec(raw);
    if (colon && colon[1] && colon[2]) {
      return this.add({
        kind: "rule",
        app: cleanPhrase(colon[1]),
        note: cleanPhrase(colon[2]).slice(0, 60),
        source: "voice",
      });
    }
    const appHints = ["微信", "qq音乐", "qq", "edge", "chrome", "抖音", "b站", "小红书", "网易云", "夸克", "剪映", "飞书", "钉钉"];
    const lower = raw.toLowerCase();
    const hitApp = appHints.find((a) => lower.includes(a)) || "";
    return this.add({ kind: "rule", app: hitApp, note: raw.slice(0, 60), source: "voice" });
  }

  // Layer 2: Instant local shortcut match (0 API cost when mapping to local open/commands)
  matchShortcut(text) {
    const q = normKey(text);
    if (!q) return null;
    for (const h of this.data.habits) {
      if (h.kind !== "shortcut" || !h.trigger || !h.actionText) continue;
      if (normKey(h.trigger) === q) return h;
    }
    return null;
  }

  // Resolve a single app/window alias from saved shortcut habits (e.g. "反重力" -> "Antigravity")
  resolveAlias(name) {
    const q = normKey(name);
    if (!q) return name;
    for (const h of this.data.habits) {
      if (h.kind !== "shortcut" || !h.trigger || !h.actionText) continue;
      if (normKey(h.trigger) !== q) continue;
      const target = cleanPhrase(h.actionText);
      // Only treat concise single-target phrases (not multi-step instructions) as direct app/window aliases
      if (target && target.length <= 40 && !/[，,。！？.!?、；;\n]|然后|并且|接着|再去|再点|发送|输入|告诉|搜索/.test(target)) {
        return target.replace(/^(?:打开|启动)\s*/, "").trim() || target;
      }
    }
    return name;
  }

  // Layer 3: Inject saved shortcuts/aliases and preference rules for Vision LLM (capped at 10 tiny lines total)
  relevantPrompt() {
    const lines = [];
    for (const h of this.data.habits) {
      if (h.kind === "shortcut" && h.trigger && h.actionText) {
        lines.push(`- 「${h.trigger}」 means / maps to: ${h.actionText}`);
      } else if (h.kind === "rule" && h.note) {
        lines.push(h.app && !h.note.includes(h.app) ? `- [${h.app}] ${h.note}` : `- ${h.note}`);
      }
    }
    if (!lines.length) return "";
    return "User personal habits & aliases (follow strictly when relevant):\n" + lines.join("\n");
  }
}

module.exports = { HabitStore, MAX_HABITS };
