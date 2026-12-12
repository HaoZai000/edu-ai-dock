// 河北软件职业技术学院（正方 EAMS 教务）课表适配脚本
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

  // 只有一个选项时直接采用，不再弹选择框
  async function select(title, labels, def) {
    if (!labels.length) throw new Error('未找到可选项：' + title);
    if (labels.length === 1) return 0;
    if (!BP || typeof BP.showSingleSelection !== 'function') throw new Error('桥未就绪，请重试');
    const picked = await BP.showSingleSelection(title, JSON.stringify(labels), def);
    if (picked === null || picked === undefined || picked === -1) return null;
    const n = Number(picked);
    if (!isFinite(n) || n < 0 || n >= labels.length) return null;
    return n;
  }

  async function save(kind, payload, label) {
    if (!BP || typeof BP[kind] !== 'function') throw new Error('桥未就绪，请重试');
    const ok = await BP[kind](JSON.stringify(payload));
    if (ok === false || ok === 'false' || ok === null) throw new Error(label + '保存失败');
  }

  function finish() {
    if (BD && typeof BD.notifyTaskCompletion === 'function') {
      try { BD.notifyTaskCompletion(); } catch (e) {}
    }
  }

  const BASE = location.origin + '/eams/';

  function parseSemData(txt) {
    const sems = [];
    const re = /\{id:\s*(\d+)\s*,\s*schoolYear:\s*"([^"]*)"\s*,\s*name:\s*"([^"]*)"\}/g;
    let m;
    while ((m = re.exec(txt)) !== null) {
      sems.push({ id: m[1], label: m[2] + ' 学年第' + m[3] + '学期' });
    }
    const cm = /semesterId\s*:\s*"(\d+)"/.exec(txt);
    return { sems: sems, cur: cm ? cm[1] : '' };
  }

  // 课表页给出学生 ids 与当前学期，学期列表再去 dataQuery 取
  async function fetchAcademicOptions() {
    const res = await fetch(BASE + 'courseTableForStd.action', { credentials: 'same-origin' });
    if (!res.ok) throw new Error('课表查询页请求失败（HTTP ' + res.status + '），请重新登录教务系统');
    const html = await res.text();

    let ids = '';
    const im = /addInput\(form\s*,\s*"ids"\s*,\s*"(\d+)"/.exec(html) || /name="ids"\s+value="(\d+)"/.exec(html);
    if (im) ids = im[1];

    let cur = '';
    const cm = /semesterCalendar\([^)]*value\s*:\s*"(\d+)"/.exec(html);
    if (cm) cur = cm[1];
    if (!cur) throw new Error('未能从课表页读取当前学期，请重新登录教务系统');

    const res2 = await fetch(BASE + 'dataQuery.action', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: 'tagId=semesterBar&dataType=semesterCalendar&value=' + encodeURIComponent(cur) + '&empty=false'
    });
    if (!res2.ok) throw new Error('学期列表请求失败（HTTP ' + res2.status + '）');
    const sd = parseSemData(await res2.text());
    if (!sd.sems.length) throw new Error('未解析到学期列表');
    return { ids: ids, cur: cur || sd.cur, sems: sd.sems };
  }

  // 正方 EAMS 的 TaskActivity 参数依次为：课程代码、课程名、教室 id、教室名、周次位串
  function parseCourseTable(html) {
    const list = [];
    let bad = 0;
    const chunks = html.split(/var\s+actTeachers\s*=\s*/);
    for (let ci = 1; ci < chunks.length; ci++) {
      const chunk = chunks[ci];

      const arrEnd = chunk.indexOf('];');
      const arrTxt = arrEnd > 0 ? chunk.slice(0, arrEnd) : chunk.slice(0, 500);
      const teachers = [];
      const reT = /name\s*:\s*"([^"]*)"/g;
      let tm;
      while ((tm = reT.exec(arrTxt)) !== null) teachers.push(tm[1]);

      const ta = /new\s+TaskActivity\(([\s\S]*?)\);/.exec(chunk);
      if (!ta) { bad++; continue; }
      const args = [];
      const reQ = /"([^"]*)"/g;
      let qm;
      while ((qm = reQ.exec(ta[1])) !== null) args.push(qm[1]);
      if (args.length < 5) { bad++; continue; }

      const courseRaw = args[1];
      const roomId = args[2];
      const roomName = args[3];
      const weekMask = args[4];
      // 教室 id 为 -1 或名称为「停课」表示该时段停开
      if (roomId === '-1' || roomName === '停课' || !weekMask) { bad++; continue; }

      const tail = chunk.slice(ta.index + ta[0].length);
      const days = [];
      const units = [];
      const reI = /index\s*=\s*(\d+)\s*\*\s*unitCount\s*\+\s*(\d+)/g;
      let im;
      while ((im = reI.exec(tail)) !== null) {
        days.push(parseInt(im[1], 10));
        units.push(parseInt(im[2], 10));
      }
      if (!days.length || !units.length) { bad++; continue; }

      // 位串第 1 位对应第 1 周
      const weeks = [];
      for (let i = 0; i < weekMask.length && i < 30; i++) {
        if (weekMask.charAt(i) === '1') weeks.push(i + 1);
      }
      if (!weeks.length) { bad++; continue; }

      const name = courseRaw.replace(/\([^)]*\)\s*$/, '').trim();
      if (!name || name === 'null' || name === 'undefined') { bad++; continue; }

      list.push({
        name: name,
        position: roomName || '',
        teacher: teachers.join(','),
        day: Math.min.apply(null, days) + 1,
        startSection: Math.min.apply(null, units) + 1,
        endSection: Math.max.apply(null, units) + 1,
        weeks: weeks
      });
    }
    return { list: list, bad: bad };
  }

  function normalizeCourses(list) {
    const valid = [];
    let bad = 0;
    list.forEach(function (c) {
      if (!(c.day >= 1 && c.day <= 7) ||
          !Number.isInteger(c.startSection) || !Number.isInteger(c.endSection) ||
          c.startSection < 1 || c.endSection < c.startSection || c.endSection > 20) { bad++; return; }
      const weeks = [];
      c.weeks.forEach(function (w) {
        if (Number.isInteger(w) && w >= 1 && w <= 30 && weeks.indexOf(w) < 0) weeks.push(w);
      });
      weeks.sort(function (a, b) { return a - b; });
      if (!weeks.length) { bad++; return; }
      valid.push({
        name: c.name, position: c.position, teacher: c.teacher,
        day: c.day, startSection: c.startSection, endSection: c.endSection, weeks: weeks
      });
    });

    const key = function (x) { return [x.name, x.teacher, x.position, x.day].join('\u0001'); };
    const sig = function (x) { return x.weeks.join(','); };

    // 同一门课同周次且节次连续 → 合并节次
    const merged = [];
    valid.forEach(function (c) {
      let done = false;
      for (let j = 0; j < merged.length; j++) {
        const x = merged[j];
        if (key(x) !== key(c) || sig(x) !== sig(c)) continue;
        if (c.startSection === x.endSection + 1) { x.endSection = c.endSection; done = true; break; }
        if (x.startSection === c.endSection + 1) { x.startSection = c.startSection; done = true; break; }
      }
      if (!done) merged.push(Object.assign({}, c, { weeks: c.weeks.slice() }));
    });

    // 同一门课同节次 → 周次取并集
    const out = [];
    merged.forEach(function (c) {
      const y = out.filter(function (x) {
        return key(x) === key(c) && x.startSection === c.startSection && x.endSection === c.endSection;
      })[0];
      if (y) {
        y.weeks = Array.from(new Set(y.weeks.concat(c.weeks))).sort(function (p, q) { return p - q; });
      } else {
        out.push(Object.assign({}, c, { weeks: c.weeks.slice() }));
      }
    });
    return { courses: out, bad: bad };
  }

  async function runImportFlow() {
    const opts = await fetchAcademicOptions();
    const labels = opts.sems.map(function (s) { return s.label; });
    let def = 0;
    for (let i = 0; i < opts.sems.length; i++) {
      if (String(opts.sems[i].id) === String(opts.cur)) { def = i; break; }
    }
    const picked = await select('选择学年学期', labels, def);
    if (picked === null) { toast('已取消，未导入'); return; }
    const sem = opts.sems[picked];
    if (!sem) throw new Error('未选择到有效学期');
    if (!opts.ids) throw new Error('未能从课表查询页读取学生信息，请重新登录教务系统');

    toast('正在读取课表…');
    const res = await fetch(BASE + 'courseTableForStd!courseTable.action', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: 'ignoreHead=1&setting.kind=std&startWeek=&project.id=&semester.id=' +
        encodeURIComponent(sem.id) + '&ids=' + encodeURIComponent(opts.ids)
    });
    if (!res.ok) throw new Error('课表数据请求失败（HTTP ' + res.status + '）');
    const html = await res.text();
    if (html.indexOf('TaskActivity') < 0) throw new Error('课表数据为空，可能登录已失效');

    const parsed = parseCourseTable(html);
    const result = normalizeCourses(parsed.list);
    const courses = result.courses;
    const skipped = parsed.bad + result.bad;
    if (!courses.length) throw new Error('未解析到有效课程（原始 ' + parsed.list.length + ' 条）');

    let tip = '学期：' + sem.label + '，课程 ' + courses.length + ' 门';
    if (skipped) tip += '，跳过 ' + skipped + ' 条信息不全';
    // 教务系统未开放作息接口，不传自定义作息
    tip += '。作息未包含，使用默认时间。';
    const ok = await alert('确认导入', tip + '是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await save('saveImportedCourses', courses, '课程');

    toast('已导入 ' + courses.length + ' 门课程（' + sem.label + '）' +
      (skipped ? '，跳过 ' + skipped + ' 条异常' : ''));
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
