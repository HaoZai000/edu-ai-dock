// 河南城建学院（金智 admin 接口）课表适配脚本
(async function main() {
  // 先等待拾光桥就绪，再调用异步方法
  const BP = await (typeof shiguangBridgePromise !== 'undefined' ? shiguangBridgePromise : null);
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

  // 只有一个选项时直接采用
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

  async function saveConfig(cfg) {
    if (!BP || typeof BP.saveCourseConfig !== 'function') throw new Error('桥未就绪，请重试');
    const ok = await BP.saveCourseConfig(JSON.stringify(cfg));
    if (ok === false || ok === 'false' || ok === null) throw new Error('课表配置保存失败');
  }

  async function saveSlots(slots) {
    if (!BP || typeof BP.savePresetTimeSlots !== 'function') throw new Error('桥未就绪，请重试');
    const ok = await BP.savePresetTimeSlots(JSON.stringify(slots));
    if (ok === false || ok === 'false' || ok === null) throw new Error('作息保存失败');
  }

  function finish() {
    if (BD && typeof BD.notifyTaskCompletion === 'function') {
      try { BD.notifyTaskCompletion(); } catch (e) {}
    }
  }

  const BASE = location.origin;

  function stripHtml(s) {
    if (s === null || s === undefined) return '';
    const d = new DOMParser().parseFromString(String(s), 'text/html');
    return (d.body.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function parseWeeks(zcstr) {
    const set = new Set();
    String(zcstr || '').split(',').forEach(function (p) {
      const m = String(p).trim().match(/^(\d+)(?:-(\d+))?$/);
      if (!m) return;
      const a = parseInt(m[1], 10);
      const b = m[2] ? parseInt(m[2], 10) : a;
      if (a < 1) return;
      for (let w = a; w <= b && w <= 30; w++) set.add(w);
    });
    return Array.from(set).sort(function (x, y) { return x - y; });
  }

  function wkey(w) {
    return w.join(',');
  }

  async function fetchAcademicOptions() {
    const res = await fetch(BASE + '/admin/xsd/pkgl/xskb/queryKbForXsd', { credentials: 'same-origin' });
    if (!res.ok) throw new Error('课表查询页加载失败（HTTP ' + res.status + '）');
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const sel = doc.querySelector('#xnxq1');
    if (!sel) throw new Error('未找到学年学期下拉框');
    const options = [];
    let def = 0;
    Array.from(sel.querySelectorAll('option')).forEach(function (o) {
      const v = (o.value || '').trim();
      if (!v) return;
      options.push({ value: v, label: (o.textContent || '').trim() || v });
      if (o.hasAttribute('selected')) def = options.length - 1;
    });
    if (!options.length) throw new Error('学年学期选项为空');
    const xh = doc.querySelector('input#xhid');
    const xq = doc.querySelector('input#xqdm');
    return {
      options: options,
      def: def,
      xhid: xh ? (xh.value || '').trim() : '',
      xqdm: xq ? (xq.value || '').trim() : '1'
    };
  }

  async function chooseSemester(ac) {
    const labels = ac.options.map(function (o) { return o.label; });
    const idx = await select('选择学年学期', labels, ac.def);
    if (idx === null) return null;
    return ac.options[idx] || null;
  }

  function fetchCourses(xnxq, xhid, xqdm) {
    const query = new URLSearchParams({
      xnxq: xnxq, xhid: xhid, xqdm: xqdm, zdzc: '', zxzc: '', xskbxslx: '0'
    });
    return fetch(BASE + '/admin/xsd/pkgl/xskb/sdpkkbList?' + query.toString(), { credentials: 'same-origin' })
      .then(function (r) {
        if (!r.ok) throw new Error('课表接口请求失败（HTTP ' + r.status + '）');
        return r.json();
      })
      .then(function (j) {
        if (j.ret !== 0 || !Array.isArray(j.data)) throw new Error('课表数据为空');
        return j.data;
      });
  }

  function fetchSchedule(xnxq, xqid) {
    const query = new URLSearchParams({
      xnxq: xnxq, role: '', userId: '', xqid: xqid || ''
    });
    return fetch(BASE + '/admin/api/getZclistByXnxq?' + query.toString(), { credentials: 'same-origin' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { return j && j.ret === 0 && j.data ? j.data : null; })
      .catch(function () { return null; });
  }

  function normalizeCourses(list) {
    const raw = [];
    let skipped = 0;
    (list || []).forEach(function (o) {
      const name = stripHtml(o.kcmc);
      const teacher = stripHtml(o.tmc);
      const position = stripHtml(o.croommc);
      const day = parseInt(o.xingqi, 10);
      const sec = parseInt(o.djc, 10);
      const weeks = parseWeeks(o.zcstr);
      if (!name || !(day >= 1 && day <= 7) || !(sec >= 1 && sec <= 20) || weeks.length === 0) {
        skipped++;
        return;
      }
      raw.push({ name: name, teacher: teacher, position: position, day: day, s: sec, e: sec, weeks: weeks });
    });

    // 同一课程相邻节次合并
    const g1 = new Map();
    raw.forEach(function (c) {
      const k = [c.name, c.teacher, c.position, c.day, wkey(c.weeks)].join('\u0001');
      if (!g1.has(k)) g1.set(k, []);
      g1.get(k).push(c);
    });
    const mid = [];
    g1.forEach(function (arr) {
      arr.sort(function (a, b) { return a.s - b.s; });
      let cur = null;
      arr.forEach(function (c) {
        if (cur && c.s === cur.e + 1) {
          cur.e = c.e;
        } else {
          cur = {
            name: c.name, teacher: c.teacher, position: c.position,
            day: c.day, s: c.s, e: c.e, weeks: c.weeks.slice()
          };
          mid.push(cur);
        }
      });
    });

    // 同一节次范围合并周次
    const g2 = new Map();
    mid.forEach(function (c) {
      const k = [c.name, c.teacher, c.position, c.day, c.s, c.e].join('\u0001');
      if (!g2.has(k)) {
        g2.set(k, {
          name: c.name, teacher: c.teacher, position: c.position,
          day: c.day, startSection: c.s, endSection: c.e, weeks: []
        });
      }
      g2.get(k).weeks = g2.get(k).weeks.concat(c.weeks);
    });
    const courses = [];
    g2.forEach(function (c) {
      c.weeks = Array.from(new Set(c.weeks)).sort(function (a, b) { return a - b; });
      courses.push(c);
    });
    return { courses: courses, skipped: skipped };
  }

  function buildSlots(schedule) {
    const list = (schedule && schedule.jcsjszList) || [];
    const norm = function (t) {
      const m = String(t).match(/^(\d{1,2}):(\d{2})$/);
      return m ? pad2(m[1]) + ':' + m[2] : String(t);
    };
    const map = new Map();
    list.forEach(function (it) {
      const n = parseInt(it.jc, 10);
      if (!(n >= 1 && n <= 20) || !it.kssj || !it.jssj) return;
      if (!map.has(n)) map.set(n, { number: n, startTime: norm(it.kssj), endTime: norm(it.jssj) });
    });
    return Array.from(map.values()).sort(function (a, b) { return a.number - b.number; });
  }

  function buildConfig(schedule) {
    if (!schedule) return null;
    const cfg = {};
    const zl = schedule.zclist || [];
    const first = zl.find(function (z) { return String(z.zc) === '1'; });
    if (first && first.minrq) cfg.semesterStartDate = String(first.minrq).slice(0, 10);
    const xs = schedule.jsxq || {};
    if (xs.pkzdzc) {
      const n = parseInt(xs.pkzdzc, 10);
      if (n > 0) cfg.semesterTotalWeeks = n;
    }
    if (buildSlots(schedule).length) cfg.defaultClassDuration = 45;
    return cfg;
  }

  async function runImportFlow() {
    const ac = await fetchAcademicOptions();
    const sem = await chooseSemester(ac);
    if (!sem) { toast('已取消，未导入'); return; }

    toast('正在读取课表…');
    const results = await Promise.all([
      fetchCourses(sem.value, ac.xhid, ac.xqdm),
      fetchSchedule(sem.value, ac.xqdm)
    ]);
    const rawCourses = results[0];
    const schedule = results[1];

    const normalized = normalizeCourses(rawCourses);
    const courses = normalized.courses;
    if (!courses.length) throw new Error('未解析到有效课程（' + sem.label + '）');

    const slots = buildSlots(schedule);
    const cfg = buildConfig(schedule);

    const tip = '学期：' + sem.label + '，课程 ' + courses.length + ' 门，跳过 ' +
      normalized.skipped + ' 条信息不全，作息 ' + slots.length + ' 节';
    const ok = await alert('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await saveCourses(courses);
    if (cfg && cfg.semesterStartDate && cfg.semesterTotalWeeks) await saveConfig(cfg);
    if (slots.length) await saveSlots(slots);

    toast('已导入 ' + courses.length + ' 门课程' + (normalized.skipped ? '，跳过 ' + normalized.skipped + ' 条异常' : ''));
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
