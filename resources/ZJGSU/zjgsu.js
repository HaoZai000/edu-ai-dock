(async function main() {
  const BP = typeof shiguangBridgePromise !== 'undefined' ? shiguangBridgePromise : null;
  const BD = typeof shiguangBridge !== 'undefined' ? shiguangBridge : null;

  function toast(msg) {
    if (BD && typeof BD.showToast === 'function') {
      try { BD.showToast(msg); return; } catch (e) { return; }
    }
    try {
      const r = BP && typeof BP.showToast === 'function' ? BP.showToast(msg) : null;
      if (r && typeof r.catch === 'function') r.catch(function () {});
    } catch (e) {}
  }

  async function alert(title, content, confirmText) {
    if (!BP || typeof BP.showAlert !== 'function') return true;
    return (await BP.showAlert(title, content, confirmText || '确定')) !== false;
  }

  // 只有一个选项时直接使用，不再弹选择框
  async function select(title, labels, def) {
    if (!labels.length) throw new Error('未找到可选项：' + title);
    if (labels.length === 1) return 0;
    if (!BP || typeof BP.showSingleSelection !== 'function') throw new Error('桥未就绪，请重试');
    const picked = await BP.showSingleSelection(title, JSON.stringify(labels), def);
    if (picked === null || picked === undefined) return null;
    const n = Number(picked);
    if (!isFinite(n) || n < 0) return null;
    return n < labels.length ? n : def;
  }

  async function saveCourses(courses) {
    if (!BP || typeof BP.saveImportedCourses !== 'function') throw new Error('桥未就绪，请重试');
    const ok = await BP.saveImportedCourses(JSON.stringify(courses));
    if (ok === false || ok === 'false' || ok === null) throw new Error('课程保存失败');
  }

  function finish() {
    if (BD && typeof BD.notifyTaskCompletion === 'function') {
      try { BD.notifyTaskCompletion(); } catch (e) {}
    }
  }

  const BASE = location.origin;
  const INDEX_PATHS = [
    '/jwglxt/kbcx/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151&layout=default',
    '/jwglxt/kbcx/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151'
  ];
  const KB_PATH = '/jwglxt/kbcx/xskbcx_cxXsgrkb.html?gnmkdm=N2151';
  const JC_PATH = '/jwglxt/kbcx/xskbcx_cxRjc.html?gnmkdm=N2151';
  const CAL_PATH = '/jwglxt/kbcx/xskbcxZccx_cxZcByXnxq.html?gnmkdm=N2154';

  async function requestText(url, options) {
    let res;
    try {
      res = await fetch(url, options);
    } catch (e) {
      throw new Error('无法连接教务系统，请确认已登录并稍后重试');
    }
    if (!res.ok) throw new Error('接口请求失败（HTTP ' + res.status + '）');
    return await res.text();
  }

  async function postJson(path, body) {
    const text = await requestText(BASE + path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: body
    });
    try {
      return JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch (e) {
      throw new Error('课表接口返回异常，请重新登录教务系统');
    }
  }

  function parseWeeks(raw) {
    const out = new Set();
    if (!raw) return [];
    const parts = String(raw).split(/[,，;；]/);
    for (let pi = 0; pi < parts.length; pi++) {
      let seg = parts[pi].trim();
      if (!seg) continue;
      const onlyOdd = seg.indexOf('单') >= 0;
      const onlyEven = seg.indexOf('双') >= 0;
      seg = seg.replace(/第/g, '').replace(/[周（）()单双\s]/g, '');
      if (!seg) continue;
      const push = function (w) {
        if (w < 1 || w > 30) return;
        if (onlyOdd && w % 2 === 0) return;
        if (onlyEven && w % 2 === 1) return;
        out.add(w);
      };
      const range = seg.match(/^(\d+)\s*[-~—]\s*(\d+)$/);
      if (range) {
        const a = parseInt(range[1], 10);
        const b = parseInt(range[2], 10);
        for (let w = Math.min(a, b); w <= Math.max(a, b); w++) push(w);
      } else if (/^\d+$/.test(seg)) {
        push(parseInt(seg, 10));
      }
    }
    return Array.from(out).sort(function (a, b) { return a - b; });
  }

  // 解析 jcs 节次：支持 "1-2"、"6-6"、"6" 以及顿号/逗号分隔的多段
  function parseSections(raw) {
    const s = String(raw || '').replace(/第/g, '').replace(/节/g, '').trim();
    if (!s) return null;
    const parts = s.split(/[,，;；、]/);
    let lo = 0;
    let hi = 0;
    let found = false;
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i].trim();
      if (!seg) continue;
      const m = seg.match(/^(\d+)(?:\s*[-~—至]\s*(\d+))?$/);
      if (!m) continue;
      const a = parseInt(m[1], 10);
      const b = m[2] ? parseInt(m[2], 10) : a;
      const s0 = Math.min(a, b);
      const e0 = Math.max(a, b);
      if (!found) {
        lo = s0;
        hi = e0;
        found = true;
      } else {
        if (s0 < lo) lo = s0;
        if (e0 > hi) hi = e0;
      }
    }
    return found ? { startSection: lo, endSection: hi } : null;
  }

  function normalizeCourses(list) {
    const base = [];
    let skipped = 0;
    for (let i = 0; i < list.length; i++) {
      const c = list[i] || {};
      const name = String(c.kcmc || '').trim();
      const teacher = String(c.xm || '').trim();
      const position = String(c.cdmc || c.cdbh || '').trim();
      const day = parseInt(c.xqj, 10);
      const sec = parseSections(c.jcs || c.jcor || '');
      const weeks = parseWeeks(c.zcd || '');
      if (!name || !(day >= 1 && day <= 7) || !sec || !weeks.length) { skipped++; continue; }
      base.push({
        name: name,
        teacher: teacher,
        position: position,
        day: day,
        startSection: sec.startSection,
        endSection: sec.endSection,
        weeks: weeks
      });
    }

    // 同课同周次下把相邻节次并成一段
    const byW = new Map();
    const s1 = [];
    for (let bi = 0; bi < base.length; bi++) {
      const c = base[bi];
      const k = [c.name, c.teacher, c.position, c.day].join('\u0001') + '\u0002' + c.weeks.join(',');
      const a = byW.get(k) || [];
      let done = false;
      for (let i = 0; i < a.length; i++) {
        const x = a[i];
        if (x.endSection + 1 === c.startSection) { x.endSection = c.endSection; done = true; break; }
        if (c.endSection + 1 === x.startSection) { x.startSection = c.startSection; done = true; break; }
      }
      if (!done) {
        const cp = Object.assign({}, c, { weeks: c.weeks.slice() });
        a.push(cp);
        s1.push(cp);
      }
      byW.set(k, a);
    }

    // 同课同节次合并周次
    const byS = new Map();
    for (let si = 0; si < s1.length; si++) {
      const c = s1[si];
      const k = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection].join('\u0001');
      const p = byS.get(k);
      if (p) {
        p.weeks = Array.from(new Set(p.weeks.concat(c.weeks))).sort(function (a, b) { return a - b; });
      } else {
        byS.set(k, Object.assign({}, c, { weeks: c.weeks.slice() }));
      }
    }

    return { courses: Array.from(byS.values()), skipped: skipped };
  }

  function readOptions(sel) {
    if (!sel) return [];
    let os = sel.options;
    if (!os) {
      try { os = sel.querySelectorAll('option'); } catch (e) { os = []; }
    }
    const out = [];
    if (!os) return out;
    for (let i = 0; i < os.length; i++) {
      const o = os[i];
      const v = String(o.value != null ? o.value : '').trim();
      if (!v || v === '00') continue;
      out.push({
        v: v,
        t: String(o.textContent != null ? o.textContent : (o.text != null ? o.text : '')).trim(),
        s: !!o.selected
      });
    }
    return out;
  }

  function looksLikeYearOption(o) {
    return /^20\d{2}\s*[-—–~至]\s*20\d{2}$/.test(o.t) || /^(19|20)\d{2}$/.test(o.v);
  }

  function looksLikeTermOption(o) {
    return /^(3|12|16)$/.test(o.v) || /^[123]$/.test(o.t);
  }

  // 在若干下拉框里找出学年、学期两个选择框：先认 id/name，再按选项内容兜底
  function pickSelects(items) {
    let y = [];
    let t = [];
    let yItem = null;
    let tItem = null;
    for (let ii = 0; ii < items.length; ii++) {
      const it = items[ii];
      if (!it.opts.length) continue;
      if (!y.length && /xnm|xnd/.test(it.idn)) { y = it.opts; yItem = it; }
      else if (!t.length && /xqm|xqd/.test(it.idn)) { t = it.opts; tItem = it; }
    }
    if (!y.length || !t.length) {
      let bestY = null;
      let bestYS = 0;
      let bestT = null;
      let bestTS = 0;
      for (let ii = 0; ii < items.length; ii++) {
        const it = items[ii];
        if (!it.opts.length) continue;
        let ys = 0;
        let ts = 0;
        for (let oi = 0; oi < it.opts.length; oi++) {
          const o = it.opts[oi];
          if (looksLikeYearOption(o)) ys++;
          if (looksLikeTermOption(o)) ts++;
        }
        if (ys >= 2 && ys > bestYS) { bestYS = ys; bestY = it; }
        if (ts >= 2 && it.opts.length <= 6 && ts > bestTS) { bestTS = ts; bestT = it; }
      }
      if (!y.length && bestY && bestY !== tItem) { y = bestY.opts; yItem = bestY; }
      if (!t.length && bestT && bestT !== yItem) { t = bestT.opts; tItem = bestT; }
    }
    return { y: y, t: t };
  }

  // 从 DOM 读取：用户正停在课表查询页时，下拉框就在当前页面里，不用再发请求
  function collectFromDom(doc) {
    if (!doc) return { y: [], t: [] };
    const items = [];
    try {
      const selects = doc.querySelectorAll('select');
      for (let i = 0; i < selects.length; i++) {
        const s = selects[i];
        items.push({
          idn: ((s.id || '') + ' ' + (s.name || '')).toLowerCase(),
          opts: readOptions(s)
        });
      }
    } catch (e) {
      return { y: [], t: [] };
    }
    return pickSelects(items);
  }

  // 正则兜底：DOMParser 不可用或解析异常时直接扫 HTML 源码
  function collectFromHtml(html) {
    const src = String(html || '');
    const items = [];
    const selectRe = /<select\b([^>]*)>([\s\S]*?)<\/select>/gi;
    let sm;
    while ((sm = selectRe.exec(src))) {
      const attrs = sm[1] || '';
      const body = sm[2] || '';
      const idParts = [];
      const idRe = /\b(?:id|name)\s*=\s*["']?([^"'\s>]+)/gi;
      let im;
      while ((im = idRe.exec(attrs))) idParts.push(im[1]);
      const opts = [];
      const optRe = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
      let om;
      while ((om = optRe.exec(body))) {
        const oa = om[1] || '';
        const vm = oa.match(/\bvalue\s*=\s*["']?([^"'\s>]*)/i);
        const v = vm ? String(vm[1]).trim() : '';
        if (!v || v === '00') continue;
        const label = String(om[2] || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ').trim();
        opts.push({ v: v, t: label, s: /\bselected\b/i.test(oa) });
      }
      items.push({ idn: idParts.join(' ').toLowerCase(), opts: opts });
    }
    return pickSelects(items);
  }

  function looksLikeLoginPage(html) {
    const s = String(html || '');
    if (!s) return false;
    return /login_slogin|cas\/login|id\s*=\s*["']?cs_login|name\s*=\s*["']?yhm/i.test(s);
  }

  // 取学年/学期下拉框：当前页面里就有就直接用；没有再去请求课表查询页解析
  async function collectSemesterOptions() {
    const onPage = collectFromDom(typeof document !== 'undefined' ? document : null);
    if (onPage.y.length && onPage.t.length) return onPage;

    const merged = { y: onPage.y.slice(), t: onPage.t.slice() };
    let sawLoginPage = false;
    for (let i = 0; i < INDEX_PATHS.length; i++) {
      let html = '';
      try {
        html = await requestText(BASE + INDEX_PATHS[i], { credentials: 'same-origin' });
      } catch (e) {
        continue;
      }
      if (looksLikeLoginPage(html)) { sawLoginPage = true; continue; }
      let got = { y: [], t: [] };
      try {
        got = collectFromDom(new DOMParser().parseFromString(html, 'text/html'));
      } catch (e) {
        got = { y: [], t: [] };
      }
      if (!got.y.length || !got.t.length) {
        const fromHtml = collectFromHtml(html);
        if (!got.y.length) got.y = fromHtml.y;
        if (!got.t.length) got.t = fromHtml.t;
      }
      if (!merged.y.length && got.y.length) merged.y = got.y;
      if (!merged.t.length && got.t.length) merged.t = got.t;
      if (merged.y.length && merged.t.length) return merged;
    }
    if (merged.y.length && merged.t.length) return merged;
    if (sawLoginPage) throw new Error('教务登录已失效，请在当前页面重新登录后再点导入');
    throw new Error('未找到学年/学期下拉框，请确认已登录教务系统');
  }

  // 页面默认停在下一学期（选课学期），这里按当前日期推算应看的学年学期
  function defaultComboIndex(y, t) {
    const now = new Date();
    const month = now.getMonth() + 1;
    const year = now.getFullYear();
    let xnm = String(year);
    let xqm = '3';
    if (month >= 8) {
      xnm = String(year);
      xqm = '3';
    } else if (month === 1) {
      xnm = String(year - 1);
      xqm = '3';
    } else {
      xnm = String(year - 1);
      xqm = '12';
    }
    for (let i = 0; i < y.length; i++) {
      if (y[i].v !== xnm) continue;
      for (let j = 0; j < t.length; j++) {
        if (t[j].v === xqm) return i * t.length + j;
      }
    }
    // 找不到时退回页面默认选中项
    let yi = -1;
    let ti = -1;
    for (let i = 0; i < y.length; i++) if (y[i].s) { yi = i; break; }
    for (let i = 0; i < t.length; i++) if (t[i].s) { ti = i; break; }
    if (yi >= 0 && ti >= 0) return yi * t.length + ti;
    return 0;
  }

  function normalizeClock(v) {
    const m = String(v || '').trim().match(/^(\d{1,2}):(\d{2})/);
    if (!m) return '';
    return (m[1].length === 1 ? '0' + m[1] : m[1]) + ':' + m[2];
  }

  async function fetchTimeSlots(sem) {
    try {
      const rj = await postJson(JC_PATH,
        'xnm=' + encodeURIComponent(sem.xnm) + '&xqm=' + encodeURIComponent(sem.xqm));
      if (!Array.isArray(rj)) return [];
      const list = [];
      for (let i = 0; i < rj.length; i++) {
        const r = rj[i];
        if (!r || r.jcmc == null || !r.qssj || !r.jssj) continue;
        const slot = {
          number: parseInt(r.jcmc, 10),
          startTime: normalizeClock(r.qssj),
          endTime: normalizeClock(r.jssj)
        };
        if (!(slot.number >= 1)) continue;
        if (!/^\d{1,2}:\d{2}$/.test(slot.startTime) || !/^\d{1,2}:\d{2}$/.test(slot.endTime)) continue;
        list.push(slot);
      }
      list.sort(function (a, b) { return a.number - b.number; });
      return list;
    } catch (e) {
      return [];
    }
  }

  // 校历：第一周的起始日期 + 总周数
  async function fetchSemesterConfig(sem) {
    try {
      const cal = await postJson(CAL_PATH,
        'xnm=' + encodeURIComponent(sem.xnm) + '&xqm=' + encodeURIComponent(sem.xqm));
      if (!Array.isArray(cal) || !cal.length) return null;
      let first = null;
      for (let i = 0; i < cal.length; i++) {
        const it = cal[i] || {};
        if (String(it.zs) === '1' || String(it.zsmc) === '1') { first = it; break; }
      }
      if (!first) first = cal[0] || {};
      const m = String(first.rq || first.zcrq || first.ksrq || '').match(/(\d{4}-\d{2}-\d{2})/);
      if (!m) return null;
      let totalWeeks = 0;
      for (let i = 0; i < cal.length; i++) {
        const n = parseInt(cal[i] && cal[i].zs, 10);
        if (n > totalWeeks) totalWeeks = n;
      }
      if (!totalWeeks) totalWeeks = cal.length;
      return { semesterStartDate: m[1], semesterTotalWeeks: totalWeeks };
    } catch (e) {
      return null;
    }
  }

  async function runImportFlow() {
    toast('正在读取课表…');
    const got = await collectSemesterOptions();
    if (!got.y.length || !got.t.length) throw new Error('未找到学年/学期下拉框，请确认已登录教务系统');

    // 学年 × 学期组合
    const combos = [];
    const labels = [];
    for (let yi = 0; yi < got.y.length; yi++) {
      const a = got.y[yi];
      for (let ti = 0; ti < got.t.length; ti++) {
        const b = got.t[ti];
        combos.push({ xnm: a.v, xqm: b.v });
        labels.push(a.t + ' ' + b.t);
      }
    }
    const def = defaultComboIndex(got.y, got.t);

    const pick = await select('选择学年学期', labels, def);
    if (pick === null) { toast('已取消，未导入'); return; }
    const sem = combos[pick];
    if (!sem) throw new Error('学年学期选择无效');
    const semLabel = labels[pick];

    const kb = await postJson(KB_PATH,
      'xnm=' + encodeURIComponent(sem.xnm) + '&xqm=' + encodeURIComponent(sem.xqm) +
      '&kzlx=ck&xsdm=');
    const list = kb && Array.isArray(kb.kbList) ? kb.kbList : null;
    if (!list) throw new Error('课表接口返回异常，请重新登录教务系统');
    if (!list.length) throw new Error('该学期暂未查询到课程，请确认已选课或换一个学期试试');

    const result = normalizeCourses(list);
    const courses = result.courses;
    if (!courses.length) throw new Error('没有有效课程');

    const slots = await fetchTimeSlots(sem);
    const cfg = await fetchSemesterConfig(sem);

    let tip = '学期：' + semLabel + '，课程 ' + courses.length + ' 条';
    if (result.skipped) tip += '，跳过 ' + result.skipped + ' 条信息不全';
    if (slots.length) tip += '，作息 ' + slots.length + ' 节';
    if (cfg) tip += '，第 1 周从 ' + cfg.semesterStartDate + ' 开始，共 ' + cfg.semesterTotalWeeks + ' 周';
    const ok = await alert('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await saveCourses(courses);

    let configFailed = false;
    if (cfg) {
      try {
        if (BP && typeof BP.saveCourseConfig === 'function') {
          const savedCfg = await BP.saveCourseConfig(JSON.stringify(cfg));
          if (savedCfg === false || savedCfg === 'false' || savedCfg === null) configFailed = true;
        } else {
          configFailed = true;
        }
      } catch (e) { configFailed = true; }
    }

    let slotsFailed = false;
    if (slots.length) {
      try {
        if (BP && typeof BP.savePresetTimeSlots === 'function') {
          const savedSlots = await BP.savePresetTimeSlots(JSON.stringify(slots));
          if (savedSlots === false || savedSlots === 'false' || savedSlots === null) slotsFailed = true;
        } else {
          slotsFailed = true;
        }
      } catch (e) { slotsFailed = true; }
    }

    toast('已导入 ' + courses.length + ' 条课程' +
      (result.skipped ? '，跳过 ' + result.skipped + ' 条异常' : '') +
      (configFailed ? '（学期配置未保存）' : '') +
      (slotsFailed ? '（作息未保存）' : ''));
    finish();
  }

  try {
    await runImportFlow();
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    await alert('导入失败', msg, '知道了');
    toast('导入失败：' + msg);
  }
})();
