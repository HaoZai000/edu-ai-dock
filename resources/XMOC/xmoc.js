(async function main() {
  const BP = typeof shiguangBridgePromise !== 'undefined' ? shiguangBridgePromise : null;
  const BD = typeof shiguangBridge !== 'undefined' ? shiguangBridge : null;

  const BASE = location.origin + '/njwhd/';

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

  function authHeaders() {
    let token = '';
    try { token = sessionStorage.getItem('Token') || ''; } catch (e) {}
    return { token: token };
  }

  async function postApi(path) {
    const res = await fetch(BASE + path, {
      method: 'POST',
      headers: authHeaders(),
      credentials: 'same-origin'
    });
    if (!res.ok) throw new Error('接口请求失败（HTTP ' + res.status + '）');
    const text = await res.text();
    if (!text) throw new Error('接口无响应，请重新登录');
    let json;
    try {
      json = JSON.parse(text);
    } catch (e) {
      throw new Error('接口返回非 JSON，登录可能已失效');
    }
    if (!json || String(json.code) !== '1') {
      throw new Error((json && (json.Msg || json.msg)) || '接口返回失败');
    }
    return json;
  }

  // classTime 形如 10102：首位星期，其后每两位一个节次
  function parseSections(classTime, weekDay) {
    const raw = String(classTime || '').trim();
    if (!/^\d{3,}$/.test(raw) || raw.length % 2 === 0) return null;
    let day = parseInt(weekDay, 10);
    if (!(day >= 1 && day <= 7)) day = parseInt(raw.charAt(0), 10);
    if (!(day >= 1 && day <= 7)) return null;
    const secs = [];
    for (let i = 1; i + 1 < raw.length; i += 2) {
      const n = parseInt(raw.substr(i, 2), 10);
      if (n >= 1 && n <= 20) secs.push(n);
    }
    if (!secs.length) return null;
    return {
      day: day,
      startSection: Math.min.apply(null, secs),
      endSection: Math.max.apply(null, secs)
    };
  }

  function parseWeeks(detail, range) {
    const set = {};
    function push(text) {
      const s = String(text || '').replace(/周/g, '');
      if (!s) return;
      s.split(/[,，、;；]/).forEach(function (part) {
        const onlyOdd = part.indexOf('单') >= 0;
        const onlyEven = part.indexOf('双') >= 0;
        const nums = part.match(/\d+/g);
        if (!nums || !nums.length) return;
        let a = parseInt(nums[0], 10);
        let b = nums.length > 1 ? parseInt(nums[1], 10) : a;
        if (isNaN(a) || isNaN(b)) return;
        if (b < a) { const t = a; a = b; b = t; }
        for (let w = a; w <= b && w <= 30; w++) {
          if (w < 1) continue;
          if (onlyOdd && !onlyEven && w % 2 === 0) continue;
          if (onlyEven && !onlyOdd && w % 2 === 1) continue;
          set[w] = true;
        }
      });
    }
    push(detail);
    if (!Object.keys(set).length) push(range);
    return Object.keys(set).map(Number).sort(function (a, b) { return a - b; });
  }

  function clock(value) {
    const m = String(value || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return '';
    const h = parseInt(m[1], 10);
    const mi = parseInt(m[2], 10);
    if (h > 23 || mi > 59) return '';
    return (h < 10 ? '0' : '') + h + ':' + m[2];
  }

  function normalizeCourses(items) {
    const raw = [];
    let bad = 0;
    (Array.isArray(items) ? items : []).forEach(function (c) {
      const name = String(c.courseName || '').trim();
      const sec = parseSections(c.classTime, c.weekDay);
      const day = sec ? sec.day : 0;
      const weeks = parseWeeks(c.classWeekDetails, c.classWeek);
      const startTime = clock(c.startTime);
      const endTime = clock(c.endTIme || c.endTime);
      if (!name || !sec || !(day >= 1 && day <= 7) || !weeks.length ||
          !startTime || !endTime || startTime >= endTime) {
        bad++;
        return;
      }
      raw.push({
        name: name,
        position: String(c.classroomName || c.location || '').trim(),
        teacher: String(c.teacherName || '').trim(),
        day: day,
        startSection: sec.startSection,
        endSection: sec.endSection,
        weeks: weeks,
        isCustomTime: true,
        customStartTime: startTime,
        customEndTime: endTime,
        _id: [
          c.jx0408id || [name, day, sec.startSection + '-' + sec.endSection].join('|'),
          day,
          sec.startSection + '-' + sec.endSection
        ].join('|')
      });
    });

    // 同一教学安排重复出现时合并周次
    const byId = new Map();
    raw.forEach(function (c) {
      if (!byId.has(c._id)) {
        byId.set(c._id, Object.assign({}, c));
        return;
      }
      const keep = byId.get(c._id);
      keep.weeks = Array.from(new Set(keep.weeks.concat(c.weeks))).sort(function (a, b) { return a - b; });
    });

    // 合并同一天相邻节次
    const baseKey = function (c) {
      return [c.name, c.teacher, c.position, c.day, c.weeks.join(',')].join('|');
    };
    const groups = new Map();
    Array.from(byId.values()).forEach(function (c) {
      const k = baseKey(c);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(c);
    });
    const merged = [];
    groups.forEach(function (list) {
      list.sort(function (a, b) { return a.startSection - b.startSection; });
      let cur = null;
      list.forEach(function (c) {
        if (cur && c.startSection === cur.endSection + 1) {
          cur.endSection = c.endSection;
          cur.customEndTime = c.customEndTime;
        } else {
          if (cur) merged.push(cur);
          cur = Object.assign({}, c);
        }
      });
      if (cur) merged.push(cur);
    });

    // 同一节次段的记录合并周次
    const slotMap = new Map();
    merged.forEach(function (c) {
      const k = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection,
        c.customStartTime, c.customEndTime].join('|');
      if (!slotMap.has(k)) {
        slotMap.set(k, Object.assign({}, c));
        return;
      }
      const keep = slotMap.get(k);
      keep.weeks = Array.from(new Set(keep.weeks.concat(c.weeks))).sort(function (a, b) { return a - b; });
    });

    const courses = Array.from(slotMap.values()).map(function (c) {
      return {
        name: c.name,
        position: c.position,
        teacher: c.teacher,
        day: c.day,
        startSection: c.startSection,
        endSection: c.endSection,
        weeks: c.weeks,
        isCustomTime: true,
        customStartTime: c.customStartTime,
        customEndTime: c.customEndTime
      };
    });
    courses.sort(function (a, b) {
      return a.day - b.day || a.startSection - b.startSection || a.name.localeCompare(b.name);
    });
    return { courses: courses, bad: bad };
  }

  async function fetchAcademicOptions() {
    const json = await postApi('student/curriculum?week=&kbjcmsid=');
    const data = json.data && json.data[0];
    if (!data) throw new Error('未获取到课表数据，请确认已登录');
    const top = (data.topInfo && data.topInfo[0]) || {};
    const totalWeeks = parseInt(top.maxWeek, 10);
    return {
      courses: Array.isArray(data.courses) ? data.courses : [],
      semester: String(top.semesterId || '').trim(),
      totalWeeks: totalWeeks >= 1 && totalWeeks <= 30 ? totalWeeks : 0
    };
  }

  async function runImportFlow() {
    toast('正在读取课表…');
    const opts = await fetchAcademicOptions();
    if (!opts.courses.length) throw new Error('当前学期未查到课程');

    let label = opts.semester || '当前学期';
    if (opts.semester) {
      const idx = await select('选择学期', [label], 0);
      if (idx === null) {
        toast('已取消，未导入');
        return;
      }
    }

    const result = normalizeCourses(opts.courses);
    if (!result.courses.length) {
      throw new Error('课程解析结果为空（原始 ' + opts.courses.length + ' 条，跳过 ' + result.bad + ' 条）');
    }

    let maxWeek = opts.totalWeeks;
    if (!maxWeek) {
      result.courses.forEach(function (c) {
        c.weeks.forEach(function (w) { if (w > maxWeek) maxWeek = w; });
      });
    }

    let tip = '学期：' + label + '\n课程：' + result.courses.length + ' 条';
    tip += '\n跳过：' + result.bad + ' 条信息不全';
    if (maxWeek) tip += '\n教学周：' + maxWeek + ' 周';
    tip += '\n\n导入会覆盖当前课表。';
    const ok = await alert('确认导入', tip, '开始导入');
    if (!ok) {
      toast('已取消，未导入');
      return;
    }

    await saveCourses(result.courses);

    let configFailed = false;
    if (maxWeek) {
      try {
        if (BP && typeof BP.saveCourseConfig === 'function') {
          const r = await BP.saveCourseConfig(JSON.stringify({ semesterTotalWeeks: maxWeek }));
          if (r === false || r === 'false' || r === null) configFailed = true;
        }
      } catch (e) {
        configFailed = true;
      }
    }

    toast('已导入 ' + result.courses.length + ' 条课程' +
      (result.bad ? '，跳过 ' + result.bad + ' 条异常' : '') +
      (configFailed ? '（教学周未保存）' : ''));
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
