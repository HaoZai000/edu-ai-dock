// 上海电子信息职业技术学院（统一身份认证 + 金智 jwapp）整学期课表适配器
(async function main() {
  const BP = typeof shiguangBridgePromise !== 'undefined' ? await shiguangBridgePromise : null;
  const BD = typeof shiguangBridge !== 'undefined' ? shiguangBridge : null;

  function toast(msg) {
    if (BD && typeof BD.showToast === 'function') {
      try { BD.showToast(msg); } catch (e) {}
    }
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
    return n < labels.length ? n : null;
  }

  async function saveJson(name, data, label, optional) {
    if (!BP || typeof BP[name] !== 'function') {
      if (optional) return;
      throw new Error('桥未就绪，请重试');
    }
    const ok = await BP[name](JSON.stringify(data));
    if (ok === false || ok === 'false' || ok === null) throw new Error(label + '保存失败');
  }

  function finish() {
    if (BD && typeof BD.notifyTaskCompletion === 'function') {
      try { BD.notifyTaskCompletion(); } catch (e) {}
    }
  }

  const BASE = location.origin;
  const P = {
    terms: '/jwapp/sys/jwpubapp/modules/zdgl/xnxqcx.do',
    current: '/jwapp/sys/jwpubapp/modules/gg/cxmrxnxq.do',
    schedule: '/jwapp/sys/kbapp/api/wdkbcx/getMyScheduleDetail.do',
    slots: '/jwapp/sys/kbapp/api/wdkbcx/getMySectionList.do',
    calendar: '/jwapp/sys/kbbpapp/api/schoolCalendar/getTermWeeks.do'
  };

  async function post(path, body) {
    const r = await fetch(BASE + path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: body || ''
    });
    if (!r.ok) throw new Error('接口请求失败（HTTP ' + r.status + '）');
    const text = await r.text();
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new Error('接口返回非 JSON，可能登录已失效');
    }
  }

  async function fetchAcademicOptions() {
    const j = await post(P.terms, '*order=%2BDM');
    const rows = (j && j.datas && j.datas.xnxqcx && j.datas.xnxqcx.rows) || [];
    const list = [];
    rows.forEach(function (r) {
      const value = String(r.DM || r.WID || '').trim();
      const label = String(r.MC || r.DM || '').trim();
      if (value && label) list.push({ value: value, label: label });
    });
    if (!list.length) throw new Error('未读取到学年学期选项');

    let current = '';
    try {
      const j2 = await post(P.current, 'CSDM=SYS&ZCSDM=DQXNXQDM&SFSY=1');
      const rr = j2 && j2.datas && j2.datas.cxmrxnxq && j2.datas.cxmrxnxq.rows;
      if (rr && rr[0]) current = String(rr[0].XNXQDM || '').trim();
    } catch (e) {}
    let def = 0;
    for (let i = 0; i < list.length; i++) {
      if (list[i].value === current) { def = i; break; }
    }
    return { list: list, def: def };
  }

  async function chooseSemester() {
    const ac = await fetchAcademicOptions();
    const idx = await select('选择学年学期', ac.list.map(function (x) { return x.label; }), ac.def);
    if (idx === null) return null;
    const chosen = ac.list[idx];
    if (!chosen) throw new Error('学年学期选择无效');
    return chosen;
  }

  function fetchSchedule(code) {
    return post(P.schedule, 'XNXQDM=' + encodeURIComponent(code) + '&XQDM=');
  }

  // 作息与校历为可选数据，失败时跳过
  function fetchTimeSlots(code) {
    return post(P.slots, 'XNXQDM=' + encodeURIComponent(code) + '&XQDM=').catch(function () { return null; });
  }

  function fetchCalendar(code) {
    return post(P.calendar, 'XNXQDM=' + encodeURIComponent(code)).catch(function () { return null; });
  }

  // 周次展开，支持 3周 / 6-9周 / 11-19周(单)，限制在 1-30
  function parseWeeks(str) {
    const set = new Set();
    const head = String(str || '').split('[')[0];
    head.split(/[,，、;；]/).forEach(function (part) {
      let p = part.trim().replace(/第|周|\s/g, '');
      if (!p) return;
      const onlyOdd = p.indexOf('单') >= 0;
      const onlyEven = p.indexOf('双') >= 0;
      p = p.replace(/[（(][单双][）)]/g, '').replace(/[单双]/g, '');
      const range = p.match(/^(\d+)\s*[-—~至]\s*(\d+)$/);
      if (range) {
        let a = parseInt(range[1], 10);
        let b = parseInt(range[2], 10);
        if (b < a) { const t = a; a = b; b = t; }
        for (let w = a; w <= b; w++) add(w);
      } else if (/^\d+$/.test(p)) {
        add(parseInt(p, 10));
      }
      function add(w) {
        if (w < 1 || w > 30) return;
        if (onlyOdd && w % 2 === 0) return;
        if (onlyEven && w % 2 === 1) return;
        set.add(w);
      }
    });
    return Array.from(set).sort(function (a, b) { return a - b; });
  }

  function teacherFallback(it) {
    const m = String(it.weeksAndTeachers || '').match(/\/([^/\[]+)\[/);
    return m ? m[1].trim() : '';
  }

  // 单元格文本：周次 教师 地点 第N节-第M节
  function parseCell(cell, it) {
    const parts = String(cell.text || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return null;
    const weeks = parseWeeks(parts[0]);
    if (!weeks.length) return null;
    const tokens = parts.slice(1).filter(function (t) { return !/节/.test(t); });
    let teacher = '';
    for (const t of tokens) {
      if (/^[\u4e00-\u9fa5]{2,5}$/.test(t)) { teacher = t; break; }
    }
    if (!teacher) teacher = teacherFallback(it);
    let position = '';
    for (const t of tokens) {
      if (t !== teacher) { position = t; break; }
    }
    if (!position) position = String(it.placeName || '').trim();
    return { weeks: weeks, teacher: teacher, position: position };
  }

  function normalizeCourses(arranged) {
    let skipped = 0;
    const list = [];
    for (const it of arranged) {
      const name = String(it.courseName || '').trim();
      const day = parseInt(it.dayOfWeek, 10);
      const s = parseInt(it.beginSection, 10);
      const e = parseInt(it.endSection, 10);
      if (!name || !(day >= 1 && day <= 7) || !(s >= 1) || !(e >= s) || e > 20) {
        skipped++;
        continue;
      }
      const cells = (it.cellWeekTeacherClassroomDetail && it.cellWeekTeacherClassroomDetail.length)
        ? it.cellWeekTeacherClassroomDetail
        : [{ text: String(it.weeksAndTeachers || '') + ' ' + String(it.placeName || '') }];
      let got = 0;
      for (const cell of cells) {
        const p = parseCell(cell, it);
        if (!p) continue;
        list.push({
          name: name,
          position: p.position,
          teacher: p.teacher,
          day: day,
          startSection: s,
          endSection: e,
          weeks: p.weeks
        });
        got++;
      }
      if (!got) skipped++;
    }

    // 阶段一：同课同周次且节次连续，合并连堂
    const key = function (c) { return [c.name, c.teacher, c.position, c.day].join('\u0001'); };
    const arrEq = function (a, b) {
      return a.length === b.length && a.every(function (v, i) { return v === b[i]; });
    };
    const stage1 = [];
    for (const c of list) {
      let done = false;
      for (const m of stage1) {
        if (key(m) === key(c) && arrEq(m.weeks, c.weeks)) {
          if (c.startSection === m.endSection + 1) { m.endSection = c.endSection; done = true; break; }
          if (m.startSection === c.endSection + 1) { m.startSection = c.startSection; done = true; break; }
        }
      }
      if (!done) {
        stage1.push({
          name: c.name, teacher: c.teacher, position: c.position, day: c.day,
          startSection: c.startSection, endSection: c.endSection, weeks: c.weeks.slice()
        });
      }
    }

    // 阶段二：同课同节次，周次取并集
    const out = [];
    for (const c of stage1) {
      let done = false;
      for (const m of out) {
        if (key(m) === key(c) && m.startSection === c.startSection && m.endSection === c.endSection) {
          m.weeks = Array.from(new Set(m.weeks.concat(c.weeks))).sort(function (a, b) { return a - b; });
          done = true;
          break;
        }
      }
      if (!done) out.push(c);
    }
    return { courses: out, skipped: skipped };
  }

  function parseSlots(sec) {
    const rows = (sec && sec.datas && sec.datas.getMySectionList) || [];
    const slots = [];
    rows.forEach(function (x) {
      const number = parseInt(x.code || x.id || x.sort, 10);
      const startTime = String(x.startTime || '').trim();
      const endTime = String(x.endTime || '').trim();
      if (number >= 1 && number <= 20 &&
          /^\d{1,2}:\d{2}$/.test(startTime) && /^\d{1,2}:\d{2}$/.test(endTime)) {
        slots.push({ number: number, startTime: startTime, endTime: endTime });
      }
    });
    return slots.sort(function (a, b) { return a.number - b.number; });
  }

  // 校历只写接口真实给出的开学日期与总周数
  async function saveConfig(cal) {
    const wk = cal && cal.datas && cal.datas.getTermWeeks;
    if (!wk || !wk.length) return;
    const startDate = String(wk[0].startDate || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return;
    await saveJson('saveCourseConfig', {
      semesterStartDate: startDate,
      semesterTotalWeeks: wk.length
    }, '校历', true);
  }

  async function runImportFlow() {
    const sem = await chooseSemester();
    if (!sem) { toast('已取消，未导入'); return; }

    toast('正在读取课表…');
    const res = await Promise.all([
      fetchSchedule(sem.value),
      fetchTimeSlots(sem.value),
      fetchCalendar(sem.value)
    ]);
    const sch = res[0], sec = res[1], cal = res[2];

    const arranged = sch && sch.datas && sch.datas.getMyScheduleDetail && sch.datas.getMyScheduleDetail.arrangedList;
    if (!arranged || !arranged.length) throw new Error('该学期未查到课程（' + sem.label + '）');

    const result = normalizeCourses(arranged);
    if (!result.courses.length) {
      throw new Error('课程解析结果为空（原始 ' + arranged.length + ' 条，跳过 ' + result.skipped + ' 条）');
    }
    const slots = parseSlots(sec);

    let tip = '学期：' + sem.label + '，课程 ' + result.courses.length + ' 条';
    if (result.skipped) tip += '，跳过 ' + result.skipped + ' 条信息不全';
    if (slots.length) tip += '，作息 ' + slots.length + ' 节';
    const ok = await alert('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await saveJson('saveImportedCourses', result.courses, '课程');
    await saveConfig(cal);
    if (slots.length) await saveJson('savePresetTimeSlots', slots, '作息');

    toast('已导入 ' + result.courses.length + ' 门课程' +
      (result.skipped ? '，跳过 ' + result.skipped + ' 条' : ''));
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
