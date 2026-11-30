// 泉州师范学院 正方教务（/admin/pkgl 新系统）整学期课表适配器（第二套）
(async function main() {
  const BASE = location.origin;
  const KB_PAGE = '/admin/pkgl/xskb/queryKbForXsd';
  const SYKB_API = '/admin/pkgl/xskb/sdpkkbList';
  const SCHEDULE_API = '/admin/api/getZclistByXnxq';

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
    if (typeof picked === 'string' && isNaN(Number(picked))) {
      const at = labels.indexOf(picked);
      return at >= 0 ? at : null;
    }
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

  function stripHtml(s) {
    const d = new DOMParser().parseFromString(String(s == null ? '' : s), 'text/html');
    return (d.body.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function q(params) {
    return Object.keys(params).map(function (k) {
      return encodeURIComponent(k) + '=' + encodeURIComponent(params[k] == null ? '' : params[k]);
    }).join('&');
  }

  async function getText(url, label) {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(label + '请求失败：' + res.status);
    return await res.text();
  }

  async function getJson(url, label) {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) throw new Error(label + '请求失败：' + res.status);
    return await res.json();
  }

  async function fetchPage() {
    const html = await getText(BASE + KB_PAGE, '课表查询页');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const sel = doc.querySelector('select#xnxq1');
    if (!sel) throw new Error('课表页未找到学年学期下拉框，请确认已登录教务系统');
    const options = [];
    let def = 0;
    Array.prototype.forEach.call(sel.querySelectorAll('option'), function (o) {
      const value = (o.value || '').trim();
      const text = (o.textContent || '').trim();
      if (!value || !text) return;
      if (o.selected || o.hasAttribute('selected')) def = options.length;
      options.push({ value: value, text: text });
    });
    if (!options.length) throw new Error('学年学期下拉框为空');
    const hidden = doc.querySelector('input#xnxq');
    if (hidden && hidden.value) {
      const at = options.findIndex(function (o) { return o.value === hidden.value; });
      if (at >= 0) def = at;
    }
    const xhidEl = doc.querySelector('input#xhid');
    const xqdmEl = doc.querySelector('input#xqdm');
    const xhid = xhidEl ? (xhidEl.value || '').trim() : '';
    const xqdm = xqdmEl ? (xqdmEl.value || '').trim() : '';
    if (!xhid) throw new Error('未取得学生课表标识 xhid，请重新登录后重试');
    return { options: options, def: def, xhid: xhid, xqdm: xqdm };
  }

  function parseWeeks(o) {
    const set = new Set();
    const raw = String(o.zcstr || '').trim();
    if (raw) {
      raw.split(/[,，;；]/).forEach(function (part) {
        const p = part.trim();
        const r = p.match(/^(\d+)\s*[-~至]\s*(\d+)$/);
        let a, b;
        if (r) { a = parseInt(r[1], 10); b = parseInt(r[2], 10); }
        else if (/^\d+$/.test(p)) { a = b = parseInt(p, 10); }
        else return;
        if (isNaN(a) || isNaN(b)) return;
        if (b < a) { const t = a; a = b; b = t; }
        for (let w = Math.max(1, a); w <= b && w <= 30; w++) set.add(w);
      });
    } else {
      let zc = String(o.zc || '').trim();
      const odd = zc.indexOf('单') >= 0;
      const even = zc.indexOf('双') >= 0;
      zc = zc.replace(/[（(][单双][)）]/g, '').replace(/周/g, '');
      zc.split(/[,，;；]/).forEach(function (part) {
        const p = part.trim();
        const r = p.match(/^(\d+)\s*[-~至]\s*(\d+)$/);
        let a, b;
        if (r) { a = parseInt(r[1], 10); b = parseInt(r[2], 10); }
        else if (/^\d+$/.test(p)) { a = b = parseInt(p, 10); }
        else return;
        if (isNaN(a) || isNaN(b)) return;
        if (b < a) { const t = a; a = b; b = t; }
        for (let w = Math.max(1, a); w <= b && w <= 30; w++) {
          if (odd && w % 2 === 0) continue;
          if (even && w % 2 === 1) continue;
          set.add(w);
        }
      });
    }
    return Array.from(set).sort(function (a, b) { return a - b; });
  }

  function normalizeCourses(list) {
    const raw = [];
    let bad = 0;
    (Array.isArray(list) ? list : []).forEach(function (o) {
      const name = stripHtml(o.kcmc);
      const position = stripHtml(o.croommc);
      const teacher = stripHtml(o.tmc);
      const day = parseInt(o.xingqi, 10);
      const section = parseInt(o.djc, 10);
      const weeks = parseWeeks(o);
      if (!name || !(day >= 1 && day <= 7) || !(section >= 1 && section <= 20) || !weeks.length) {
        bad++;
        return;
      }
      raw.push({
        name: name, position: position, teacher: teacher, day: day,
        startSection: section, endSection: section, weeks: weeks
      });
    });

    // 同一课程同一天、周次相同的相邻节次合并
    const byWeeks = new Map();
    raw.forEach(function (c) {
      const key = [c.name, c.teacher, c.position, c.day, c.weeks.join(',')].join('|');
      if (!byWeeks.has(key)) byWeeks.set(key, []);
      byWeeks.get(key).push(c);
    });
    const stage1 = [];
    byWeeks.forEach(function (group) {
      group.sort(function (a, b) { return a.startSection - b.startSection; });
      let cur = Object.assign({}, group[0]);
      for (let i = 1; i < group.length; i++) {
        const n = group[i];
        if (n.startSection === cur.endSection + 1 && n.endSection <= 20) cur.endSection = n.endSection;
        else { stage1.push(cur); cur = Object.assign({}, n); }
      }
      stage1.push(cur);
    });

    // 同一课程同一节次合并周次
    const bySlot = new Map();
    stage1.forEach(function (c) {
      const key = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection].join('|');
      if (!bySlot.has(key)) bySlot.set(key, { c: c, weeks: new Set(c.weeks) });
      else c.weeks.forEach(function (w) { bySlot.get(key).weeks.add(w); });
    });
    const courses = [];
    bySlot.forEach(function (v) {
      courses.push({
        name: v.c.name, position: v.c.position, teacher: v.c.teacher, day: v.c.day,
        startSection: v.c.startSection, endSection: v.c.endSection,
        weeks: Array.from(v.weeks).sort(function (a, b) { return a - b; })
      });
    });
    courses.sort(function (a, b) {
      return a.day - b.day || a.startSection - b.startSection || a.name.localeCompare(b.name);
    });
    return { courses: courses, bad: bad };
  }

  function fmtTime(t) {
    const m = String(t || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    return m ? ('0' + m[1]).slice(-2) + ':' + m[2] : '';
  }

  function buildConfig(schedule, courses) {
    if (!schedule) return null;
    const cfg = {};
    const zclist = Array.isArray(schedule.zclist) ? schedule.zclist : [];
    for (let i = 0; i < zclist.length; i++) {
      const m = String(zclist[i].minrq || '').match(/^(\d{4}-\d{2}-\d{2})/);
      if (m) { cfg.semesterStartDate = m[1]; break; }
    }
    let total = parseInt((schedule.jsxq || {}).pkzdzc, 10);
    if (isNaN(total)) total = 0;
    courses.forEach(function (c) {
      c.weeks.forEach(function (w) { if (w > total) total = w; });
    });
    if (total >= 1 && total <= 30) cfg.semesterTotalWeeks = total;
    return Object.keys(cfg).length ? cfg : null;
  }

  // 从作息列表里挑覆盖面最大的一套
  function buildSlots(schedule, courses) {
    if (!schedule) return [];
    const all = Array.isArray(schedule.jcsjszList) ? schedule.jcsjszList : [];
    const sets = new Map();
    all.forEach(function (j) {
      const key = j.pkjcszid || 'default';
      if (!sets.has(key)) sets.set(key, []);
      sets.get(key).push(j);
    });
    let best = [];
    let bestCount = -1;
    sets.forEach(function (arr) {
      let cover = 0;
      courses.forEach(function (c) {
        for (let s = c.startSection; s <= c.endSection; s++) {
          if (arr.some(function (j) { return parseInt(j.jc, 10) === s; })) { cover++; break; }
        }
      });
      if (cover > bestCount) { bestCount = cover; best = arr; }
    });
    const map = new Map();
    best.forEach(function (j) {
      const n = parseInt(j.jc, 10);
      const st = fmtTime(j.kssj);
      const et = fmtTime(j.jssj);
      if (n >= 1 && n <= 20 && st && et && !map.has(n)) {
        map.set(n, { number: n, startTime: st, endTime: et });
      }
    });
    return Array.from(map.values()).sort(function (a, b) { return a.number - b.number; });
  }

  async function runImportFlow() {
    const page = await fetchPage();
    const idx = await select('选择学年学期', page.options.map(function (o) { return o.text; }), page.def);
    if (idx === null) { toast('已取消，未导入'); return; }
    const sem = page.options[idx];
    if (!sem) throw new Error('学年学期选择无效');

    toast('正在读取课表…');
    const params = { xnxq: sem.value, xhid: page.xhid, xqdm: page.xqdm, zdzc: '', zxzc: '', xskbxslx: '0' };
    const results = await Promise.all([
      getJson(BASE + SYKB_API + '?' + q(params), '整学期课表接口').catch(function (e) { return { error: e }; }),
      getJson(BASE + SCHEDULE_API + '?' + q({ xnxq: sem.value, role: '', userId: '', xqid: page.xqdm }), '作息校历接口')
        .catch(function (e) { return { error: e }; })
    ]);
    if (results[0].error) throw results[0].error;

    const kbJson = results[0];
    if (kbJson.ret !== 0 || !Array.isArray(kbJson.data)) {
      throw new Error('整学期课表返回异常：' + (kbJson.msg || '无数据'));
    }
    const normalized = normalizeCourses(kbJson.data);
    if (!normalized.courses.length) {
      throw new Error('课程解析结果为空（原始 ' + kbJson.data.length + ' 条，异常 ' + normalized.bad + ' 条）');
    }

    const schedule = results[1] && !results[1].error ? results[1].data : null;
    const slots = buildSlots(schedule, normalized.courses);
    const config = buildConfig(schedule, normalized.courses);

    let tip = '学期：' + sem.text + '\n课程：' + normalized.courses.length + ' 条';
    tip += '\n跳过：' + normalized.bad + ' 条信息不全的记录';
    if (slots.length) tip += '\n作息：' + slots.length + ' 节';
    const ok = await alert('确认导入', tip + '\n是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await saveCourses(normalized.courses);

    let configFailed = false;
    let slotsFailed = false;
    if (config) {
      try {
        if (!BP || typeof BP.saveCourseConfig !== 'function') throw new Error('no');
        await BP.saveCourseConfig(JSON.stringify(config));
      } catch (e) { configFailed = true; }
    }
    if (slots.length) {
      try {
        if (!BP || typeof BP.savePresetTimeSlots !== 'function') throw new Error('no');
        await BP.savePresetTimeSlots(JSON.stringify(slots));
      } catch (e) { slotsFailed = true; }
    }

    toast('已导入 ' + normalized.courses.length + ' 条课程' +
      (normalized.bad ? '，跳过 ' + normalized.bad + ' 条异常' : '') +
      (configFailed ? '（校历未保存）' : '') +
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
