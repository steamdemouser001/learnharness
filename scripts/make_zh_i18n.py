"""Build patch/zh-i18n.js from zh-dict.json + embedded rules."""
import json
import os

DICT = json.load(open('zh-dict.json', encoding='utf-8'))
DICT['Why explanations'] = '为什么解释'
DICT['Extract'] = '提取'

# Extra short labels found by live DOM inspection (not caught by static scan).
DICT.update({
    "All": "全部",
    "No sessions yet.": "还没有会话。",
    "Background agents": "后台智能体",
    "Chains": "推理链",
    "Extract files…": "提取文件…",
    "Teach": "教学",
    "Dictate": "听写",
    "Start session": "开始会话",
    "Send": "发送",
    "General": "通用",
    "+ Add a provider": "+ 添加提供商",
    "Dictation": "听写",
    "Choose an engine": "选择引擎",
    "not set": "未设置",
    "What do you want to learn?": "你想学什么？",
    "Search…": "搜索…",
    "Search sessions": "搜索会话",
    "Attach files": "附加文件",
    "Add folder": "添加文件夹",
    "Move outside folders": "移出文件夹",
    "Home": "首页",
    "Close sidebar": "关闭侧边栏",
    "Settings": "设置",
    "Knowledge graph": "知识图谱",
    "Start a session to begin learning.": "开始一个会话即可学习。",
    "Attach your material with the paperclip or drag and drop.": "使用回形针附加材料，或拖放文件。",
})

# Live-inspection extras collected from the running UI (settings dialog etc.).
if os.path.exists('patch/extra-dict.json'):
    DICT.update(json.load(open('patch/extra-dict.json', encoding='utf-8')))

# 社区插件汉化词典与规则（activity-heatmap / backdrop / study-timer / usage-tracker）
if os.path.exists('patch/plugin-dict.json'):
    DICT.update(json.load(open('patch/plugin-dict.json', encoding='utf-8')))

PLUGIN_RULES = []
POST_RULES = []
if os.path.exists('patch/plugin-rules.json'):
    _pr = json.load(open('patch/plugin-rules.json', encoding='utf-8'))
    PLUGIN_RULES = _pr.get('rules', [])
    POST_RULES = _pr.get('postRules', [])


def js_rules(items, global_flag=False):
    out = []
    for item in items:
        flags = item.get('flags', '')
        if global_flag and 'g' not in flags:
            flags += 'g'
        flag_part = ', ' + json.dumps(flags) if flags else ''
        out.append('[new RegExp(' + json.dumps(item['re'], ensure_ascii=False) + flag_part + '), ' + json.dumps(item['to'], ensure_ascii=False) + ']')
    return '[\n    ' + ',\n    '.join(out) + '\n  ]'


os.makedirs('patch', exist_ok=True)

JS_TEMPLATE = r'''/* LearnHarness 简体中文界面翻译补丁 (runtime DOM translator)
 * 由 patch/zh-i18n.js 注入；不修改应用源码，仅替换渲染后的界面文本。
 * 词典条目: __COUNT__ 条
 */
(function () {
  if (window.__LH_ZH_I18N__) return;
  window.__LH_ZH_I18N__ = true;

  var DICT = __DICT__;

  // 动态文本规则（带数字/插值的界面文案）
  var RULES = [
    [/^Version\s+(\d+(?:\.\d+)*)$/, "版本 $1"],
    [/^(\d+)\s+of\s+(\d+)$/, "$1 / $2"],
    [/^(\d+)\s+selected$/, "已选择 $1 项"],
    [/^(\d+)\s+more$/, "还有 $1 项"],
    [/^Showing\s+(\d+)\s+of\s+(\d+)$/, "显示 $1 / $2"],
    [/^(\d+)\s+results?$/, "$1 个结果"],
    [/^(\d+)\s+chars?$/, "$1 个字符"],
    [/^(\d+)\s+items?$/, "$1 项"],
    [/^(\d+)\s+sessions?$/, "$1 个会话"],
    [/^(\d+)\s+nodes?$/, "$1 个节点"],
    [/^(\d+)\s+plugins?$/, "$1 个插件"],
    [/^(\d+)\s+propositions?$/, "$1 个命题"],
    [/^·\s*(\d+)\s+chains?$/, "· $1 条推理链"],
    [/^(\d+)\s+chains?$/, "$1 条推理链"]
  ];

  // 社区插件（activity-heatmap / backdrop / study-timer / usage-tracker）动态文案规则
  var PLUGIN_RULES = __PLUGIN_RULES__;
  // 已翻译文本中的内嵌英文单位/片段（全局替换）
  var POST_RULES = __POST_RULES__;

  var SKIP_SELECTOR = ".lh-prose, code, pre, kbd, samp, .katex, [contenteditable='true'], [contenteditable=''], [data-lh-zh-skip]";
  var SKIP_ATTR_SELECTOR = ".lh-prose, code, pre, kbd, samp, .katex, [data-lh-zh-skip]";
  var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEXTAREA: 1, CODE: 1, PRE: 1, KBD: 1, SAMP: 1 };
  var ATTRS = ["placeholder", "title", "aria-label", "alt", "data-placeholder", "aria-placeholder"];

  function inSkip(node) {
    var el = node.nodeType === 1 ? node : node.parentElement;
    if (!el) return true;
    if (SKIP_TAGS[el.tagName]) return true;
    try { if (el.closest && el.closest(SKIP_SELECTOR)) return true; } catch (e) {}
    return false;
  }

  function inSkipAttr(el) {
    if (!el) return true;
    if (SKIP_TAGS[el.tagName]) return true;
    try { if (el.closest && el.closest(SKIP_ATTR_SELECTOR)) return true; } catch (e) {}
    return false;
  }

  function postProcess(text) {
    for (var i = 0; i < POST_RULES.length; i++) {
      text = text.replace(POST_RULES[i][0], POST_RULES[i][1]);
    }
    return text;
  }

  function translateCore(core) {
    if (Object.prototype.hasOwnProperty.call(DICT, core)) return postProcess(DICT[core]);
    var i;
    for (i = 0; i < RULES.length; i++) {
      if (RULES[i][0].test(core)) return postProcess(core.replace(RULES[i][0], RULES[i][1]));
    }
    for (i = 0; i < PLUGIN_RULES.length; i++) {
      if (PLUGIN_RULES[i][0].test(core)) return postProcess(core.replace(PLUGIN_RULES[i][0], PLUGIN_RULES[i][1]));
    }
    // 插件文本中的前导项目符号 "· xxx"
    var bullet = /^·\s+([\s\S]+)$/.exec(core);
    if (bullet) {
      var bz = translateCore(bullet[1]);
      if (bz !== null) return "· " + bz;
    }
    // 插件文本中以 " · " 拼接的多段句子：逐段翻译
    if (core.indexOf(" · ") !== -1) {
      var parts = core.split(" · ");
      var changed = false, out = [];
      for (i = 0; i < parts.length; i++) {
        var pz = translateCore(parts[i]);
        if (pz !== null) { out.push(pz); changed = true; } else out.push(parts[i]);
      }
      if (changed) return out.join(" · ");
    }
    return null;
  }

  // 长段落（如插件脚注）：按句拆分后逐句翻译
  function translateSentences(core) {
    if (core.length < 60 || !/[.!?]\s/.test(core)) return null;
    var pieces = core.split(/(?<=[.!?])\s+/);
    if (pieces.length < 2) return null;
    var changed = false, out = [];
    for (var i = 0; i < pieces.length; i++) {
      var z = translateCore(pieces[i]);
      if (z !== null) { out.push(z); changed = true; } else out.push(pieces[i]);
    }
    return changed ? out.join(" ") : null;
  }

  function translateTextValue(value) {
    if (!value) return null;
    var m = /^(\s*)([\s\S]*?)(\s*)$/.exec(value);
    var core = m[2];
    if (!core) return null;
    // 注意：不因文本含中文而直接跳过——插件日期等文本可能中英混排
    //（如 "1月1日周一: 25 min"），规则均为英文锚定，不会重复改写中文文本。
    var zh = translateCore(core);
    if (zh === null) zh = translateSentences(core);
    if (zh === null) return null;
    return m[1] + zh + m[3];
  }

  function processTextNode(node) {
    var value = node.nodeValue;
    if (!value || value.length > 4000 || !/[A-Za-z]/.test(value)) return;
    if (inSkip(node)) return;
    var zh = translateTextValue(value);
    if (zh !== null && zh !== value) node.nodeValue = zh;
  }

  function processAttrs(el) {
    if (!el || !el.getAttribute) return;
    if (inSkipAttr(el)) return;
    for (var i = 0; i < ATTRS.length; i++) {
      var a = ATTRS[i];
      var v = el.getAttribute(a);
      if (!v || !/[A-Za-z]/.test(v)) continue;
      var zh = translateTextValue(v);
      if (zh !== null && zh !== v) el.setAttribute(a, zh);
    }
  }

  function walkText(root) {
    if (!root) return;
    if (root.nodeType === 3) { processTextNode(root); return; }
    if (root.nodeType !== 1 && root.nodeType !== 9 && root.nodeType !== 11) return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    var nodes = [];
    var n;
    while ((n = walker.nextNode())) nodes.push(n);
    for (var i = 0; i < nodes.length; i++) processTextNode(nodes[i]);
    if (root.querySelectorAll) {
      var all = root.querySelectorAll("[placeholder],[title],[aria-label],[alt],[data-placeholder],[aria-placeholder]");
      for (var j = 0; j < all.length; j++) processAttrs(all[j]);
    }
    if (root.nodeType === 1) processAttrs(root);
  }

  function processNode(node) {
    if (!node) return;
    if (node.nodeType === 3) processTextNode(node);
    else if (node.nodeType === 1) { processAttrs(node); walkText(node); }
  }

  var pending = false;
  var queue = [];
  function schedule(node) {
    queue.push(node);
    if (pending) return;
    pending = true;
    // setTimeout instead of requestAnimationFrame: rAF can be throttled or
    // suspended in background / non-composited webviews.
    setTimeout(function () {
      pending = false;
      var items = queue; queue = [];
      for (var i = 0; i < items.length; i++) processNode(items[i]);
    }, 16);
  }

  var started = false;
  function rescan() {
    if (document.body) walkText(document.body);
  }
  function start() {
    if (started || !document.body) return;
    started = true;
    walkText(document.body);
    var mo = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var m = mutations[i];
        if (m.type === "characterData") schedule(m.target);
        else if (m.type === "childList") {
          for (var j = 0; j < m.addedNodes.length; j++) schedule(m.addedNodes[j]);
        } else if (m.type === "attributes") schedule(m.target);
      }
    });
    mo.observe(document.documentElement, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ATTRS
    });
    // React hydration replaces SSR text with fresh English nodes after first
    // paint; a few full rescans cover the hydration window.
    setTimeout(rescan, 400);
    setTimeout(rescan, 1200);
    setTimeout(rescan, 2500);
  }

  if (document.body) {
    start();
  } else {
    document.addEventListener("DOMContentLoaded", start);
    // Fallback if DOMContentLoaded already fired before this script ran.
    var tries = 0;
    var timer = setInterval(function () {
      if (document.body) { clearInterval(timer); start(); }
      else if (++tries > 200) clearInterval(timer);
    }, 50);
  }
})();
'''

dict_json = json.dumps(DICT, ensure_ascii=False, indent=1)
js = (JS_TEMPLATE.replace('__DICT__', dict_json)
      .replace('__COUNT__', str(len(DICT)))
      .replace('__PLUGIN_RULES__', js_rules(PLUGIN_RULES))
      .replace('__POST_RULES__', js_rules(POST_RULES, global_flag=True)))
open('patch/zh-i18n.js', 'w', encoding='utf-8').write(js)
json.dump(DICT, open('patch/zh-dict.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print('wrote patch/zh-i18n.js', len(js), 'bytes,', len(DICT), 'entries')
