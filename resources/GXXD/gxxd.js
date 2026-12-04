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

  // 只有一个选项时直接采用，不再弹出选择框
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
  let AUTH = null;

  // 从 Vuex 持久化数据中取 token 与学号
  function readAuth() {
    let token = '', userCode = '';
    try {
      const v = JSON.parse(sessionStorage.getItem('vuex') || '{}');
      const u = v.user || {};
      const d = (u.userInfo && u.userInfo.data) || {};
      token = d.token || u.access_token || '';
      userCode = d.userCode || '';
    } catch (e) {}
    if (!token || !userCode) throw new Error('登录态已失效，请重新登录教务系统');
    AUTH = { token: token, userCode: userCode };
    return AUTH;
  }

  async function jget(url) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'token': AUTH.token, 'Accept': 'application/json, text/plain, */*' }
    });
    if (!res.ok) throw new Error('接口请求失败（HTTP ' + res.status + '）');
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new Error('接口返回非 JSON（登录可能已失效）');
    }
  }

  async function fetchTerms() {
    const res = await jget(ORIGIN + '/business/api/teacherCourse/queryTermList');
    if (!res || res.code !== 0 || !Array.isArray(res.data) || !res.data.length) {
      throw new Error('未获取到学期列表');
    }
    return res.data;
  }

  async function chooseSemester(terms) {
    const labels = terms.map(function (t) { return String(t.termName || '').trim(); });
    const idx = await select('选择学期', labels, 0);
    if (idx === null) return null;
    const term = terms[idx];
    if (!term || !term.termName) throw new Error('学年学期选择无效');
    return term;
  }

  // 校历周次，限制 1-30
  async function fetchWeekNums(termName) {
    const res = await jget(ORIGIN + '/business/api/xlb/newWeekByTerm?termName=' + encodeURIComponent(termName));
    if (!res || res.code !== 0 || !Array.isArray(res.data) || !res.data.length) {
      throw new Error('未获取到校历周次');
    }
    const weeks = [];
    res.data.forEach(function (it) {
      const n = parseInt(it.masterNum, 10);
      if (!isNaN(n) && n >= 1 && n <= 30 && weeks.indexOf(n) < 0) weeks.push(n);
    });
    weeks.sort(function (a, b) { return a - b; });
    if (!weeks.length) throw new Error('校历周次为空');
    return weeks;
  }

  // 逐周逐天读取课表（weekNum 为星期几），批量并发
  async function fetchCourses(termName, weeks, userCode) {
    const tasks = [];
    weeks.forEach(function (w) {
      for (let d = 1; d <= 7; d++) tasks.push({ week: w, day: d });
    });
    const raw = [];
    for (let i = 0; i < tasks.length; i += 14) {
      const batch = tasks.slice(i, i + 14);
      const results = await Promise.all(batch.map(async function (t) {
        const url = ORIGIN + '/business/app/student/timetable?masterNum=' + t.week +
          '&termName=' + encodeURIComponent(termName) +
          '&weekNum=' + t.day + '&userCode=' + encodeURIComponent(userCode);
        try {
          const j = await jget(url);
          if (!j || j.code !== 0 || !Array.isArray(j.data)) return [];
          return j.data.map(function (k) { return { row: k, week: t.week, day: t.day }; });
        } catch (e) {
          return [];
        }
      }));
      results.forEach(function (list) { raw.push.apply(raw, list); });
    }
    return raw;
  }

  function parseLessonTime(v) {
    const m = String(v || '').match(/^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/);
    return m ? { start: m[1], end: m[2] } : null;
  }

  function normalizeRows(rows) {
    const list = [];
    let bad = 0;
    rows.forEach(function (x) {
      const k = x.row || {};
      const name = String(k.courseName || '').trim();
      const teacher = String(k.teacherName || '').trim();
      const position = String(k.classRoomName || '').trim();
      const day = parseInt(x.day, 10);
      const week = parseInt(x.week, 10);
      const start = parseInt(k.sjd, 10);
      const end = parseInt(k.jsjc, 10);
      if (!name || !(day >= 1 && day <= 7) || !(week >= 1 && week <= 30) ||
          !(start >= 1 && start <= 20) || !(end >= start && end <= 20)) { bad++; return; }
      const lt = parseLessonTime(k.lessonTime);
      list.push({
        name: name, teacher: teacher, position: position, day: day,
        startSection: start, endSection: end, weeks: [week],
        isCustomTime: !!lt, customStartTime: lt ? lt.start : '', customEndTime: lt ? lt.end : ''
      });
    });
    return { list: list, bad: bad };
  }

  function sameWeeks(a, b) {
    return a.length === b.length && a.every(function (v, i) { return v === b[i]; });
  }

  function mergeCourses(list) {
    // 阶段一：同课同周次且节次连续，合并节次（自定义时间需首尾相接）
    const stage1 = [];
    list.forEach(function (c) {
      const hit = stage1.find(function (x) {
        if (x.name !== c.name || x.teacher !== c.teacher || x.position !== c.position || x.day !== c.day) return false;
        if (!sameWeeks(x.weeks, c.weeks)) return false;
        if (x.isCustomTime !== c.isCustomTime) return false;
        const adjacent = x.endSection + 1 === c.startSection || c.endSection + 1 === x.startSection;
        if (!adjacent) return false;
        if (!x.isCustomTime) return true;
        return x.customEndTime === c.customStartTime || c.customEndTime === x.customStartTime;
      });
      if (!hit) {
        stage1.push({
          name: c.name, teacher: c.teacher, position: c.position, day: c.day,
          startSection: c.startSection, endSection: c.endSection, weeks: c.weeks.slice(),
          isCustomTime: c.isCustomTime, customStartTime: c.customStartTime, customEndTime: c.customEndTime
        });
        return;
      }
      hit.startSection = Math.min(hit.startSection, c.startSection);
      hit.endSection = Math.max(hit.endSection, c.endSection);
      if (c.isCustomTime) {
        hit.isCustomTime = true;
        if (!hit.customStartTime || c.customStartTime < hit.customStartTime) hit.customStartTime = c.customStartTime;
        if (!hit.customEndTime || c.customEndTime > hit.customEndTime) hit.customEndTime = c.customEndTime;
      }
    });

    // 阶段二：同课同节次同时间，周次取并集
    const stage2 = [];
    stage1.forEach(function (c) {
      const hit = stage2.find(function (x) {
        return x.name === c.name && x.teacher === c.teacher && x.position === c.position && x.day === c.day &&
          x.startSection === c.startSection && x.endSection === c.endSection &&
          x.customStartTime === c.customStartTime && x.customEndTime === c.customEndTime;
      });
      if (hit) hit.weeks = Array.from(new Set(hit.weeks.concat(c.weeks))).sort(function (a, b) { return a - b; });
      else stage2.push(c);
    });

    return stage2.map(function (c) {
      const out = {
        name: c.name, teacher: c.teacher, position: c.position, day: c.day,
        startSection: c.startSection, endSection: c.endSection, weeks: c.weeks
      };
      if (c.isCustomTime && c.customStartTime && c.customEndTime) {
        out.isCustomTime = true;
        out.customStartTime = c.customStartTime;
        out.customEndTime = c.customEndTime;
      }
      return out;
    }).sort(function (a, b) {
      return a.day - b.day || a.startSection - b.startSection || a.name.localeCompare(b.name);
    });
  }

  async function runImportFlow() {
    const auth = readAuth();
    const terms = await fetchTerms();
    const sem = await chooseSemester(terms);
    if (!sem) { toast('已取消，未导入'); return; }
    const termName = String(sem.termName).trim();

    toast('正在读取课表…');
    const weeks = await fetchWeekNums(termName);
    const raw = await fetchCourses(termName, weeks, auth.userCode);
    const normalized = normalizeRows(raw);
    const courses = mergeCourses(normalized.list);
    if (!courses.length) {
      throw new Error('该学期未查询到有效课程（原始 ' + raw.length + ' 条，异常 ' + normalized.bad + ' 条）');
    }

    let tip = '学期：' + termName + '，课程 ' + courses.length + ' 条';
    if (normalized.bad) tip += '，跳过 ' + normalized.bad + ' 条';
    const withTime = courses.filter(function (c) { return c.isCustomTime; }).length;
    tip += withTime ? '，' + withTime + ' 条课程带实际时间' : '，作息未获取';
    const ok = await alert('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await save('saveImportedCourses', courses, '课程保存失败');

    const config = {};
    if (sem.startDate) config.semesterStartDate = sem.startDate;
    if (weeks.length) config.semesterTotalWeeks = weeks.length;
    if (Object.keys(config).length) await save('saveCourseConfig', config, '课表配置保存失败');

    toast('已导入 ' + courses.length + ' 门课程' +
      (normalized.bad ? '，跳过 ' + normalized.bad + ' 条无效记录' : ''));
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
