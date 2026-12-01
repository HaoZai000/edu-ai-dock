(async function main() {
  const BP = typeof shiguangBridgePromise !== 'undefined' ? await shiguangBridgePromise : null;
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

  async function save(name, payload, failMsg) {
    if (!BP || typeof BP[name] !== 'function') throw new Error('桥未就绪，请重试');
    const ok = await BP[name](JSON.stringify(payload));
    if (ok === false || ok === 'false' || ok === null) throw new Error(failMsg);
  }

  function finish() {
    if (BD && typeof BD.notifyTaskCompletion === 'function') {
      try { BD.notifyTaskCompletion(); } catch (e) {}
    }
  }

  const ORIGIN = location.origin;
  const PAGE_URL = ORIGIN + '/kbcx/xskbcxZccx_cxXskbcxIndex.html?gnmkdm=N2154&layout=default';
  const API_KB = ORIGIN + '/kbcx/xskbcxMobile_cxXsKb.html?gnmkdm=N2154';
  const API_TS = ORIGIN + '/jzgl/skxxMobile_cxRsdjc.html?gnmkdm=N2154';

  function pickSelect(doc, id) {
    const sel = doc.querySelector('#' + id) || doc.querySelector('select[name="' + id + '"]');
    if (!sel) return { opts: [], idx: 0 };
    const all = Array.prototype.slice.call(sel.querySelectorAll('option'));
    const opts = [];
    all.forEach(function (o) {
      const value = (o.value || '').trim();
      const text = (o.textContent || '').trim();
      if (!value || !text || /^-{2,}/.test(text)) return;
      opts.push({ value: value, text: text });
    });
    let idx = 0;
    for (let i = 0; i < all.length; i++) {
      if (!all[i].selected) continue;
      const v = (all[i].value || '').trim();
      for (let j = 0; j < opts.length; j++) {
        if (opts[j].value === v) { idx = j; break; }
      }
      break;
    }
    return { opts: opts, idx: idx };
  }

  function parseWeeks(text) {
    const weeks = {};
    String(text || '').split(/[,，、;；]/).forEach(function (segment) {
      const onlyOdd = segment.indexOf('单') >= 0;
      const onlyEven = segment.indexOf('双') >= 0;
      const s = segment.replace(/[周（）()单双]/g, '');
      const re = /(\d{1,2})\s*(?:[-—~至]\s*(\d{1,2}))?/g;
      let m;
      while ((m = re.exec(s))) {
        let a = parseInt(m[1], 10);
        let b = m[2] ? parseInt(m[2], 10) : a;
        if (isNaN(a) || isNaN(b)) continue;
        if (b < a) { const t = a; a = b; b = t; }
        for (let w = Math.max(1, a); w <= b && w <= 30; w++) {
          if (onlyOdd && w % 2 === 0) continue;
          if (onlyEven && w % 2 === 1) continue;
          weeks[w] = true;
        }
      }
    });
    return Object.keys(weeks).map(Number).sort(function (x, y) { return x - y; });
  }

  function parseSections(text) {
    const nums = String(text || '').match(/\d+/g);
    if (!nums || !nums.length) return null;
    const start = parseInt(nums[0], 10);
    const end = parseInt(nums[nums.length - 1], 10);
    if (isNaN(start) || isNaN(end) || start < 1 || end > 20 || end < start) return null;
    return { startSection: start, endSection: end };
  }

  function normalizeCourses(list) {
    const good = [];
    let skipped = 0;
    (list || []).forEach(function (item) {
      if (!item) { skipped++; return; }
      const name = String(item.kcmc || '').trim();
      const teacher = String(item.xm || '').trim();
      const position = String(item.cdmc || '').trim();
      let day = parseInt(item.xqj, 10);
      if (!(day >= 1 && day <= 7) && item.xqjmc) {
        day = '一二三四五六日'.indexOf(String(item.xqjmc).replace(/^星期/, '')) + 1;
      }
      const sec = parseSections(item.jcs || item.jc || item.jcor);
      const weeks = parseWeeks(item.zcd);
      if (!name || !(day >= 1 && day <= 7) || !sec || !weeks.length) { skipped++; return; }
      good.push({
        name: name, position: position, teacher: teacher, day: day,
        startSection: sec.startSection, endSection: sec.endSection, weeks: weeks
      });
    });
    return { list: good, skipped: skipped };
  }

  function mergeCourses(list) {
    const map = new Map();
    list.forEach(function (c) {
      const key = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection].join('|');
      if (!map.has(key)) map.set(key, { c: c, weeks: new Set(c.weeks) });
      else c.weeks.forEach(function (w) { map.get(key).weeks.add(w); });
    });
    const flat = [];
    map.forEach(function (v) {
      flat.push({
        name: v.c.name, position: v.c.position, teacher: v.c.teacher,
        day: v.c.day, startSection: v.c.startSection, endSection: v.c.endSection,
        weeks: Array.from(v.weeks).sort(function (a, b) { return a - b; })
      });
    });
    flat.sort(function (a, b) {
      return a.day - b.day || a.startSection - b.startSection || a.name.localeCompare(b.name);
    });
    const out = [];
    flat.forEach(function (c) {
      const prev = out[out.length - 1];
      if (prev && prev.name === c.name && prev.teacher === c.teacher && prev.position === c.position &&
          prev.day === c.day && prev.endSection + 1 === c.startSection &&
          prev.weeks.join(',') === c.weeks.join(',')) {
        prev.endSection = c.endSection;
      } else {
        out.push(Object.assign({}, c));
      }
    });
    return out;
  }

  async function postForm(url, params) {
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: new URLSearchParams(params).toString()
    });
    if (!res.ok) throw new Error('接口请求失败（HTTP ' + res.status + '）');
    const text = await res.text();
    if (!text) throw new Error('接口无响应');
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('接口返回非 JSON（可能登录已失效）'); }
    // 部分接口会把 JSON 再包一层字符串
    if (data && typeof data === 'string') {
      try { data = JSON.parse(data); } catch (e) {}
    }
    return data;
  }

  async function fetchAcademicOptions() {
    const res = await fetch(PAGE_URL, { credentials: 'include' });
    if (!res.ok) throw new Error('课表查询页读取失败（HTTP ' + res.status + '），请重新登录教务系统');
    const html = await res.text();
    if (!html || html.length < 200) throw new Error('课表查询页读取失败，请重新登录教务系统');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const year = pickSelect(doc, 'xnm');
    const term = pickSelect(doc, 'xqm');
    if (!year.opts.length || !term.opts.length) throw new Error('未找到学年/学期下拉框（xnm/xqm）');
    const zsTexts = Array.prototype.map.call(doc.querySelectorAll('#zs option'), function (o) {
      return (o.textContent || '').trim();
    }).filter(function (t) { return t; });
    let startDate = '';
    for (let i = 0; i < zsTexts.length; i++) {
      const m = zsTexts[i].match(/(\d{4}-\d{2}-\d{2})/);
      if (m) { startDate = m[1]; break; }
    }
    return { year: year, term: term, startDate: startDate, totalWeeks: zsTexts.length };
  }

  async function chooseSemester() {
    const ac = await fetchAcademicOptions();
    const yi = await select('选择学年', ac.year.opts.map(function (o) { return o.text; }), ac.year.idx);
    if (yi === null) return null;
    const ti = await select('选择学期', ac.term.opts.map(function (o) { return o.text; }), ac.term.idx);
    if (ti === null) return null;
    const y = ac.year.opts[yi];
    const t = ac.term.opts[ti];
    if (!y || !t) throw new Error('学年/学期选择无效');
    // 周历信息只对默认学期有效
    const useConfig = yi === ac.year.idx && ti === ac.term.idx;
    return {
      xnm: y.value, xqm: t.value, label: y.text + ' ' + t.text,
      startDate: useConfig ? ac.startDate : '',
      totalWeeks: useConfig ? ac.totalWeeks : 0
    };
  }

  async function fetchTimeSlots(xnm, xqm, xqhId) {
    if (!xqhId) return [];
    const data = await postForm(API_TS, { xnm: xnm, xqm: xqm, xqh_id: xqhId });
    const slots = [];
    (Array.isArray(data) ? data : []).forEach(function (it) {
      const n = parseInt(it.jcmc, 10);
      const s = String(it.qssj || '').trim().slice(0, 5);
      const e = String(it.jssj || '').trim().slice(0, 5);
      if (!isNaN(n) && n >= 1 && n <= 20 && /^\d{1,2}:\d{2}$/.test(s) && /^\d{1,2}:\d{2}$/.test(e)) {
        slots.push({ number: n, startTime: s, endTime: e });
      }
    });
    slots.sort(function (a, b) { return a.number - b.number; });
    return slots;
  }

  async function runImportFlow() {
    const sem = await chooseSemester();
    if (!sem) { toast('已取消，未导入'); return; }

    toast('正在读取课表…');
    const kb = await postForm(API_KB, { xnm: sem.xnm, xqm: sem.xqm, doType: 'app', kblx: '2', xh: '' });
    const list = kb && kb.kbList;
    if (!Array.isArray(list) || !list.length) throw new Error('课表接口没有返回课程（' + sem.label + '）');

    const xqhId = (list[0] && list[0].xqh_id) || '';
    const timeSlots = await fetchTimeSlots(sem.xnm, sem.xqm, xqhId).catch(function () { return []; });

    const normalized = normalizeCourses(list);
    const courses = mergeCourses(normalized.list);
    if (!courses.length) {
      throw new Error('没有可用课程（原始 ' + list.length + ' 条，跳过 ' + normalized.skipped + ' 条）');
    }

    let tip = '学期：' + sem.label + '，课程 ' + courses.length + ' 条';
    if (normalized.skipped) tip += '，跳过 ' + normalized.skipped + ' 条信息不全';
    if (timeSlots.length) tip += '，作息 ' + timeSlots.length + ' 节';
    const ok = await alert('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await save('saveImportedCourses', courses, '课程保存失败');
    if (sem.startDate && sem.totalWeeks > 0) {
      await save('saveCourseConfig', {
        semesterStartDate: sem.startDate,
        semesterTotalWeeks: sem.totalWeeks
      }, '学期配置保存失败');
    }
    if (timeSlots.length) await save('savePresetTimeSlots', timeSlots, '作息保存失败');

    toast('已导入 ' + courses.length + ' 条课程' +
      (normalized.skipped ? '，跳过 ' + normalized.skipped + ' 条异常' : '') +
      (timeSlots.length ? '，作息 ' + timeSlots.length + ' 节' : ''));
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
