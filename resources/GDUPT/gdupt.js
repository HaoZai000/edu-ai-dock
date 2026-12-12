// 广东石油化工学院（webvpn2.gdupt.edu.cn，金智教务 + WebVPN）整学期课表适配器
(async function main() {
  const BP = typeof shiguangBridgePromise === 'undefined' ? null : await shiguangBridgePromise;
  const BD = typeof shiguangBridge !== 'undefined' ? shiguangBridge : null;

  // 同步桥只用来提示与结束任务，必须判空
  function toast(msg) {
    if (!BD || typeof BD.showToast !== 'function') return;
    try { BD.showToast(msg); } catch (e) {}
  }

  async function alert(title, content, confirmText) {
    if (!BP || typeof BP.showAlert !== 'function') return true;
    return (await BP.showAlert(title, content, confirmText || '确定')) !== false;
  }

  // 只有一个选项时直接采用，不再弹选择框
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

  // 保存失败一律抛错，避免误报导入成功
  function ensure(result, label) {
    if (result === false || result === 'false' || result === null) throw new Error(label + '失败');
  }

  async function saveCourses(courses) {
    if (!BP || typeof BP.saveImportedCourses !== 'function') throw new Error('桥未就绪，请重试');
    ensure(await BP.saveImportedCourses(JSON.stringify(courses)), '课程保存');
  }

  async function saveConfig(cfg) {
    if (!BP || typeof BP.saveCourseConfig !== 'function') throw new Error('桥未就绪，请重试');
    ensure(await BP.saveCourseConfig(JSON.stringify(cfg)), '学期配置保存');
  }

  async function saveSlots(slots) {
    if (!BP || typeof BP.savePresetTimeSlots !== 'function') throw new Error('桥未就绪，请重试');
    ensure(await BP.savePresetTimeSlots(JSON.stringify(slots)), '作息保存');
  }

  function finish() {
    if (!BD || typeof BD.notifyTaskCompletion !== 'function') return;
    try { BD.notifyTaskCompletion(); } catch (e) {}
  }

  // 教务接口在 WebVPN 的 /https/<主机码>/ 前缀下，优先从当前地址推导
  const VPN_BASE = (function () {
    const m = location.pathname.match(/^\/https\/[^/]+\//);
    return location.origin + (m ? m[0] : '/https/77726476706e69737468656265737421fae0598869376c456e1cc7a99c406d3637/');
  })();

  async function getText(path) {
    const res = await fetch(VPN_BASE + path, { credentials: 'same-origin', cache: 'no-store' });
    if (!res.ok) throw new Error('接口请求失败（HTTP ' + res.status + '），请重新登录教务系统');
    return res.text();
  }

  // 学期下拉框（#xnxqdm）在个人课表查询页里
  async function fetchAcademicOptions() {
    const html = await getText('xsgrkbcx!getXsgrbkList.action');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const sel = doc.querySelector('#xnxqdm') || doc.querySelector('select[name="xnxqdm"]');
    if (!sel) return null;
    const opts = Array.prototype.slice.call(sel.querySelectorAll('option'));
    const values = [];
    const texts = [];
    let selectedIndex = 0;
    opts.forEach(function (o) {
      values.push(String(o.getAttribute('value') || o.value || ''));
      texts.push((o.textContent || '').trim());
    });
    for (let i = 0; i < opts.length; i++) {
      if (opts[i].hasAttribute('selected')) { selectedIndex = i; break; }
    }
    return values.length ? { values: values, texts: texts, selectedIndex: selectedIndex } : null;
  }

  // 整学期课表：页面里以 `var kbxx = [...]` 形式返回
  async function fetchCourses(xnxqdm) {
    const html = await getText('xsgrkbcx!xsAllKbList.action?xnxqdm=' + encodeURIComponent(xnxqdm));
    const m = html.match(/var\s+kbxx\s*=\s*(\[[\s\S]*?\])\s*;/);
    if (!m) throw new Error('课表数据解析失败，可能登录已失效');
    const arr = JSON.parse(m[1]);
    if (!Array.isArray(arr)) throw new Error('课表数据格式异常');
    return arr;
  }

  // 校历：第 1 周「一」列即开学第一天，行内最大周次为总周数
  async function fetchCalendar(xnxqdm) {
    const html = await getText('xlxx!getXlxx.action?xnxqdm=' + encodeURIComponent(xnxqdm));
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const rows = Array.prototype.slice.call(doc.querySelectorAll('#xlxx tr'));
    let startDate = '';
    let maxWeek = 0;
    let month = '';
    rows.forEach(function (tr) {
      const tds = Array.prototype.slice.call(tr.querySelectorAll('td'));
      if (tds.length < 4) return;
      const week = parseInt((tds[0].textContent || '').trim(), 10);
      if (!isNaN(week) && week > maxWeek) maxWeek = week;
      let monTd = null;
      for (let i = 0; i < tds.length; i++) {
        if ((tds[i].className || '').indexOf('month') >= 0) { monTd = tds[i]; break; }
      }
      const mt = monTd ? (monTd.textContent || '').trim() : '';
      if (/^\d{4}-\d{2}$/.test(mt)) month = mt;
      if (week === 1 && !startDate) {
        const d = parseInt((tds[3].textContent || '').trim(), 10);
        if (month && !isNaN(d) && d >= 1 && d <= 31) startDate = month + '-' + String(d).padStart(2, '0');
      }
    });
    return { semesterStartDate: startDate, semesterTotalWeeks: maxWeek };
  }

  function normalizeCourses(raw) {
    let bad = 0;
    const units = [];
    (Array.isArray(raw) ? raw : []).forEach(function (it) {
      if (!it || typeof it !== 'object') { bad++; return; }
      const name = String(it.kcmc || '').trim();
      const teacher = String(it.teaxms != null ? it.teaxms : '').trim();
      const position = String(it.jxcdmcs != null ? it.jxcdmcs : '').trim();
      const day = parseInt(it.xq, 10);
      const weeks = Array.from(new Set(String(it.zcs || '').split(/[,，\s]+/).map(function (x) {
        return parseInt(x, 10);
      }).filter(function (x) { return x >= 1 && x <= 30; }))).sort(function (a, b) { return a - b; });
      const secs = Array.from(new Set(String(it.jcdm2 || it.jcdm || '').split(/[,，\s]+/).map(function (x) {
        return parseInt(x, 10);
      }).filter(function (x) { return x >= 1 && x <= 20; }))).sort(function (a, b) { return a - b; });
      if (!name || !(day >= 1 && day <= 7) || !weeks.length || !secs.length) { bad++; return; }
      // 原始节次是逗号分隔的单个小节，连续段各自成块
      let s = secs[0];
      let e = secs[0];
      for (let i = 1; i < secs.length; i++) {
        if (secs[i] === e + 1) { e = secs[i]; }
        else {
          units.push({ name: name, teacher: teacher, position: position, day: day, startSection: s, endSection: e, weeks: weeks.slice() });
          s = e = secs[i];
        }
      }
      units.push({ name: name, teacher: teacher, position: position, day: day, startSection: s, endSection: e, weeks: weeks.slice() });
    });

    // 阶段一：同课同周次且节次相邻，合并成一整段
    const stage1 = [];
    const g1 = new Map();
    units.forEach(function (u) {
      const k = [u.name, u.teacher, u.position, u.day, u.weeks.join(',')].join('||');
      if (!g1.has(k)) g1.set(k, []);
      g1.get(k).push(u);
    });
    g1.forEach(function (group) {
      group.sort(function (a, b) { return a.startSection - b.startSection; });
      let cur = null;
      group.forEach(function (u) {
        if (cur && u.startSection <= cur.endSection + 1) {
          cur.endSection = Math.max(cur.endSection, u.endSection);
        } else {
          if (cur) stage1.push(cur);
          cur = { name: u.name, teacher: u.teacher, position: u.position, day: u.day, startSection: u.startSection, endSection: u.endSection, weeks: u.weeks.slice() };
        }
      });
      if (cur) stage1.push(cur);
    });

    // 阶段二：同课同节次，周次取并集
    const g2 = new Map();
    stage1.forEach(function (u) {
      const k = [u.name, u.teacher, u.position, u.day, u.startSection, u.endSection].join('||');
      if (!g2.has(k)) {
        g2.set(k, { name: u.name, teacher: u.teacher, position: u.position, day: u.day, startSection: u.startSection, endSection: u.endSection, weeks: [] });
      }
      const t = g2.get(k);
      u.weeks.forEach(function (w) { if (t.weeks.indexOf(w) < 0) t.weeks.push(w); });
    });
    const courses = Array.from(g2.values());
    courses.forEach(function (c) { c.weeks.sort(function (a, b) { return a - b; }); });
    return { courses: courses, bad: bad };
  }

  // 学校节次作息由用户在导入时提供（第 9 节原文 199:40 为笔误，已按 19:40 修正）
  const PRESET_SLOTS = [
    { number: 1, startTime: '08:00', endTime: '08:55' },
    { number: 2, startTime: '08:55', endTime: '09:40' },
    { number: 3, startTime: '10:00', endTime: '10:45' },
    { number: 4, startTime: '10:55', endTime: '11:40' },
    { number: 5, startTime: '14:30', endTime: '15:15' },
    { number: 6, startTime: '15:25', endTime: '16:10' },
    { number: 7, startTime: '16:20', endTime: '17:05' },
    { number: 8, startTime: '17:05', endTime: '17:50' },
    { number: 9, startTime: '19:40', endTime: '20:25' },
    { number: 10, startTime: '20:35', endTime: '21:20' }
  ];

  async function runImportFlow() {
    const ac = await fetchAcademicOptions();
    if (!ac) throw new Error('未找到学期下拉框，请重新登录教务系统');
    const idx = await select('选择学期', ac.texts, ac.selectedIndex);
    if (idx === null) { toast('已取消，未导入'); return; }
    const xnxqdm = ac.values[idx];
    if (!xnxqdm) throw new Error('学期选择无效');
    const semesterLabel = ac.texts[idx] || String(xnxqdm);

    toast('正在读取课表…');
    const results = await Promise.all([
      fetchCourses(xnxqdm).then(function (d) { return { ok: true, data: d }; }, function (e) { return { ok: false, err: e }; }),
      fetchCalendar(xnxqdm).then(function (d) { return { ok: true, data: d }; }, function (e) { return { ok: false, err: e }; })
    ]);
    if (!results[0].ok) {
      throw new Error('课表接口读取失败：' + (results[0].err && results[0].err.message ? results[0].err.message : '未知错误'));
    }
    const calendar = results[1].ok ? results[1].data : null;

    const normalized = normalizeCourses(results[0].data);
    const courses = normalized.courses;
    if (!courses.length) throw new Error('该学期未解析到课程（' + semesterLabel + '）');

    let tip = '学期：' + semesterLabel + '\n课程：' + courses.length + ' 条';
    if (normalized.bad) tip += '\n跳过：' + normalized.bad + ' 条信息不全';
    tip += '\n作息：' + PRESET_SLOTS.length + ' 节';
    const ok = await alert('确认导入', tip + '\n\n导入会覆盖当前课表。', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await saveCourses(courses);

    if (calendar) {
      const cfg = {};
      if (calendar.semesterStartDate) cfg.semesterStartDate = calendar.semesterStartDate;
      if (calendar.semesterTotalWeeks) cfg.semesterTotalWeeks = calendar.semesterTotalWeeks;
      if (Object.keys(cfg).length) await saveConfig(cfg);
    }

    await saveSlots(PRESET_SLOTS);

    toast('已导入 ' + courses.length + ' 条课程' +
      (normalized.bad ? '，跳过 ' + normalized.bad + ' 条异常' : '') +
      '，作息 ' + PRESET_SLOTS.length + ' 节');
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
