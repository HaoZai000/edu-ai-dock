// 福建船政交通职业学院（Vue SPA，按周抓取）整学期课表适配器
(async function main() {
  const bridge = typeof shiguangBridgePromise !== 'undefined' ? await shiguangBridgePromise : null;
  const syncBridge = typeof shiguangBridge !== 'undefined' ? shiguangBridge : null;

  function toast(msg) {
    if (syncBridge && typeof syncBridge.showToast === 'function') {
      try { syncBridge.showToast(msg); return; } catch (e) { return; }
    }
    if (bridge && typeof bridge.showToast === 'function') {
      try {
        const r = bridge.showToast(msg);
        if (r && typeof r.catch === 'function') r.catch(function () {});
      } catch (e) {}
    }
  }

  async function alert(title, content, confirmText) {
    if (!bridge || typeof bridge.showAlert !== 'function') return true;
    return (await bridge.showAlert(title, content, confirmText || '确定')) !== false;
  }

  function finish() {
    if (syncBridge && typeof syncBridge.notifyTaskCompletion === 'function') {
      try { syncBridge.notifyTaskCompletion(); } catch (e) {}
    }
  }

  // 单选：只有一个选项时直接用，取消返回 null
  async function select(title, labels, def) {
    if (!labels.length) throw new Error('未找到可选项：' + title);
    if (labels.length === 1) return 0;
    if (!bridge || typeof bridge.showSingleSelection !== 'function') throw new Error('桥未就绪，请重试');
    const picked = await bridge.showSingleSelection(title, JSON.stringify(labels), def);
    if (picked === null || picked === undefined) return null;
    const n = Number(picked);
    if (!isFinite(n) || n < 0) return null;
    return n < labels.length ? n : null;
  }

  async function saveCourses(courses) {
    if (!bridge || typeof bridge.saveImportedCourses !== 'function') throw new Error('桥未就绪，请重试');
    const ok = await bridge.saveImportedCourses(JSON.stringify(courses));
    if (ok === false || ok === 'false' || ok === null) throw new Error('课程保存失败');
  }

  async function saveConfig(cfg) {
    if (!bridge || typeof bridge.saveCourseConfig !== 'function') throw new Error('桥未就绪，请重试');
    const ok = await bridge.saveCourseConfig(JSON.stringify(cfg));
    if (ok === false || ok === 'false' || ok === null) throw new Error('配置保存失败');
  }

  const ORIGIN = location.origin;
  const TOKEN = sessionStorage.getItem('access_token') || '';
  let USER = '';
  try { USER = JSON.parse(sessionStorage.getItem('userInfo') || '{}').username || ''; } catch (e) {}
  if (!USER) USER = sessionStorage.getItem('zgh') || '';
  const HEADERS = { Authorization: 'bearer ' + TOKEN };

  async function api(path) {
    const r = await fetch(ORIGIN + path, { headers: HEADERS });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    if (j.code !== 0) throw new Error((j.msg || 'API error') + ' @ ' + path);
    return j.data;
  }

  // 本站为 Vue SPA，学年学期选项来自 getXn 接口
  async function fetchAcademicOptions() {
    const list = await api('/gateway/xgwork/appCourseTable/getXn');
    return (list || []).map(function (x) {
      return {
        text: x.xn + ' 第' + x.xq + '学期',
        xn: x.xn, xq: x.xq, qsrq: x.qsrq || '',
        current: String(x.dqxqbj) === '1'
      };
    }).filter(function (o) { return o.xn && o.xq; });
  }

  async function chooseSemester(opts) {
    if (!opts.length) throw new Error('没有可用的学年学期');
    let def = 0;
    for (let i = 0; i < opts.length; i++) if (opts[i].current) def = i;
    const idx = await select('选择学年学期', opts.map(function (o) { return o.text; }), def);
    if (idx === null) return null;
    return opts[idx] || null;
  }

  function normalizeCourses(list) {
    const valid = [];
    list.forEach(function (c) {
      if (!c.name || !(c.day >= 1 && c.day <= 7) ||
          !(c.startSection >= 1 && c.endSection >= c.startSection && c.endSection <= 20) ||
          !Array.isArray(c.weeks) || !c.weeks.length) return;
      valid.push(c);
    });

    // 阶段一：同课同周次且节次连续，合并为连堂
    const g1 = new Map();
    valid.forEach(function (c) {
      const k = [c.name, c.teacher, c.position, c.day, c.weeks.join(',')].join('\u0001');
      if (!g1.has(k)) g1.set(k, []);
      g1.get(k).push(c);
    });
    const m1 = [];
    g1.forEach(function (arr) {
      arr.sort(function (a, b) { return a.startSection - b.startSection; });
      let cur = Object.assign({}, arr[0]);
      for (let i = 1; i < arr.length; i++) {
        if (arr[i].startSection === cur.endSection + 1) cur.endSection = arr[i].endSection;
        else { m1.push(cur); cur = Object.assign({}, arr[i]); }
      }
      m1.push(cur);
    });

    // 阶段二：同课同节次，周次取并集
    const g2 = new Map();
    m1.forEach(function (c) {
      const k = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection].join('\u0001');
      if (!g2.has(k)) g2.set(k, Object.assign({}, c, { weeks: [] }));
      g2.get(k).weeks = g2.get(k).weeks.concat(c.weeks);
    });
    const out = Array.from(g2.values());
    out.forEach(function (c) {
      c.weeks = Array.from(new Set(c.weeks)).sort(function (a, b) { return a - b; });
    });
    return out;
  }

  async function runImportFlow() {
    const go = await alert('导入整学期课表', '将逐周抓取本学期全部周次并合并，是否继续？', '开始导入');
    if (!go) { toast('已取消，未导入'); return; }

    const opts = await fetchAcademicOptions();
    const sem = await chooseSemester(opts);
    if (!sem) { toast('已取消，未导入'); return; }

    const weekRows = await api('/gateway/xgwork/appCourseTable/getSemesterbyXn?xn=' +
      encodeURIComponent(sem.xn) + '&xq=' + encodeURIComponent(sem.xq));
    if (!Array.isArray(weekRows) || !weekRows.length) throw new Error('没有周次数据');

    // 只保留 1-30 周
    const weeks = weekRows.map(function (row) {
      return { week: parseInt(row[0], 10), date: row[1] };
    }).filter(function (w) {
      return isFinite(w.week) && w.week >= 1 && w.week <= 30;
    });
    if (!weeks.length) throw new Error('没有有效的周次数据');

    const tasks = weeks.map(function (w) {
      return api('/gateway/xgwork/appCourseTable/getListByNoWeek2?no=' + encodeURIComponent(USER) +
        '&startDate=' + encodeURIComponent(w.date) + '&kcmc=&location=')
        .then(function (d) { return { week: w.week, data: d }; })
        .catch(function () { return null; });
    });
    const results = await Promise.all(tasks);

    // data 为 7 行 x 10 列；单元格式：名称|地点|班级|教师|节次|星期|颜色|奇偶|ID
    const singles = new Map();
    results.forEach(function (r) {
      if (!r || !Array.isArray(r.data)) return;
      r.data.forEach(function (row) {
        if (!Array.isArray(row)) return;
        row.forEach(function (cell) {
          if (typeof cell !== 'string' || !cell) return;
          const f = cell.split('|');
          if (f.length < 6) return;
          const name = (f[0] || '').trim();
          if (!name) return;
          const t = (f[3] || '').trim();
          const teacher = t === '无' ? '' : t;
          let position = (f[1] || '').trim();
          if (position === '无') position = '';
          const section = parseInt(f[4], 10);
          const day = parseInt(f[5], 10);
          if (!(day >= 1 && day <= 7) || !(section >= 1 && section <= 20)) return;
          const k = [name, teacher, position, day, section].join('\u0001');
          if (!singles.has(k)) {
            singles.set(k, {
              name: name, position: position, teacher: teacher,
              day: day, startSection: section, endSection: section, weeks: []
            });
          }
          singles.get(k).weeks.push(r.week);
        });
      });
    });

    const courses = normalizeCourses(Array.from(singles.values()));
    if (!courses.length) throw new Error('整学期没有解析到课程');

    const cfg = {};
    if (sem.qsrq) cfg.semesterStartDate = sem.qsrq;
    if (weeks.length) cfg.semesterTotalWeeks = weeks.length;

    const confirmed = await alert(
      '确认导入',
      '学期：' + sem.text +
        '\n课程：' + courses.length + ' 条' +
        '\n周数：' + weeks.length + ' 周' +
        '\n作息：未包含，使用默认时间' +
        '\n\n导入会覆盖当前课表。',
      '开始导入'
    );
    if (!confirmed) { toast('已取消，未导入'); return; }

    await saveCourses(courses);
    if (Object.keys(cfg).length) await saveConfig(cfg);

    finish();
    toast('已导入 ' + courses.length + ' 门课程，共 ' + weeks.length + ' 周');
  }

  try {
    await runImportFlow();
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    await alert('导入失败', msg, '知道了');
    toast('导入失败：' + msg);
  }
})();
