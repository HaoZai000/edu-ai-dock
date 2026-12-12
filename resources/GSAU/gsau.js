// 甘肃农业大学（强智 jsxsd 教务）课表适配脚本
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

  const KB = location.origin + '/jsxsd/xskb/xskb_list.do';
  const HOME = location.origin + '/jsxsd/framework/xsMain_new.jsp';

  // 课表页的「学年学期」下拉框即学期列表
  async function fetchAcademicOptions() {
    const res = await fetch(KB, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('课表查询页请求失败（HTTP ' + res.status + '），请重新登录教务系统');
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const sel = doc.querySelector('#xnxq01id');
    if (!sel) throw new Error('未找到学年学期下拉框，可能登录已失效');
    const opts = Array.from(sel.options).filter(function (o) {
      return (o.value || '').trim() !== '' && (o.textContent || '').trim() !== '';
    });
    let def = 0;
    opts.forEach(function (o, i) { if (o.selected) def = i; });
    return {
      labels: opts.map(function (o) { return o.textContent.trim(); }),
      values: opts.map(function (o) { return o.value.trim(); }),
      def: def
    };
  }

  function expandWeeks(raw) {
    const s = (raw || '').trim();
    const m = s.match(/^(.*?)\((周|单周|双周)\)$/);
    let body = s;
    let mode = 'all';
    if (m) {
      body = m[1];
      mode = m[2] === '单周' ? 'odd' : (m[2] === '双周' ? 'even' : 'all');
    }
    const set = new Set();
    body.split(',').forEach(function (part) {
      part = part.trim();
      if (!part) return;
      const r = part.match(/^(\d+)\s*-\s*(\d+)$/);
      if (r) {
        let a = parseInt(r[1], 10);
        let b = parseInt(r[2], 10);
        if (a > b) { const t = a; a = b; b = t; }
        for (let w = a; w <= b; w++) set.add(w);
      } else if (/^\d+$/.test(part)) {
        set.add(parseInt(part, 10));
      }
    });
    let arr = Array.from(set).filter(function (w) { return w >= 1 && w <= 30; });
    if (mode === 'odd') arr = arr.filter(function (w) { return w % 2 === 1; });
    if (mode === 'even') arr = arr.filter(function (w) { return w % 2 === 0; });
    return arr.sort(function (a, b) { return a - b; });
  }

  // 课表按「第 N 大节」分行，一个大节作为一个节次
  function parseKb(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const table = doc.querySelector('#kbtable');
    if (!table) throw new Error('课表表格不存在，可能登录已失效');
    const CN = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6 };
    const out = [];
    let bad = 0;

    Array.from(table.rows).forEach(function (row) {
      const th = row.querySelector('th');
      if (!th) return;
      const jm = (th.textContent || '').match(/第([一二三四五六])大节/);
      if (!jm) return;
      const sec = CN[jm[1]];
      if (!sec) return;

      const tds = Array.from(row.querySelectorAll('td'));
      for (let di = 0; di < Math.min(tds.length, 7); di++) {
        const detail = tds[di].querySelector('div.kbcontent');
        if (!detail) continue;
        // 一个单元格里可能有多门课，用分隔线切开
        const blocks = detail.innerHTML.split(/<br\s*\/?>\s*-{8,}\s*(?:<br\s*\/?>)?/i);
        blocks.forEach(function (b0) {
          const b = b0.replace(/^\s*(?:<br\s*\/?>|\s)+/i, '').replace(/(?:<br\s*\/?>|\s)+$/i, '');
          if (!b || b === '&nbsp;') return;
          const tmp = document.createElement('div');
          tmp.innerHTML = b;
          const fT = tmp.querySelector("font[title='老师']");
          const fW = tmp.querySelector("font[title='周次(节次)']");
          const fR = tmp.querySelector("font[title='教室']");
          const weeks = expandWeeks(fW ? fW.textContent : '');
          const nc = tmp.cloneNode(true);
          Array.from(nc.querySelectorAll('font')).forEach(function (f) { f.remove(); });
          const name = nc.innerHTML.split(/<br\s*\/?>/i)[0].replace(/&nbsp;/g, ' ').trim();
          if (!name || weeks.length === 0) { bad++; return; }
          out.push({
            name: name,
            position: fR ? fR.textContent.trim() : '',
            teacher: fT ? fT.textContent.trim() : '',
            day: di + 1,
            startSection: sec,
            endSection: sec,
            weeks: weeks
          });
        });
      }
    });
    return { list: out, bad: bad };
  }

  function normalizeCourses(list) {
    const valid = [];
    let bad = 0;
    list.forEach(function (c) {
      const ok = c && typeof c.name === 'string' && c.name &&
        Number.isInteger(c.day) && c.day >= 1 && c.day <= 7 &&
        Number.isInteger(c.startSection) && c.startSection >= 1 &&
        Number.isInteger(c.endSection) && c.endSection >= c.startSection && c.endSection <= 20 &&
        Array.isArray(c.weeks) && c.weeks.length > 0;
      if (!ok) { bad++; return; }
      valid.push({
        name: c.name,
        position: c.position || '',
        teacher: c.teacher || '',
        day: c.day,
        startSection: c.startSection,
        endSection: c.endSection,
        weeks: Array.from(new Set(c.weeks.filter(function (w) {
          return Number.isInteger(w) && w >= 1 && w <= 30;
        }))).sort(function (a, b) { return a - b; })
      });
    });

    const same = function (a, b) {
      return a.name === b.name && a.teacher === b.teacher && a.position === b.position && a.day === b.day;
    };

    // 同一门课同周次且节次连续 → 合并节次
    const merged = [];
    valid.forEach(function (c) {
      let done = false;
      for (let i = 0; i < merged.length; i++) {
        const e = merged[i];
        if (!same(e, c) || e.weeks.join() !== c.weeks.join()) continue;
        if (c.startSection === e.endSection + 1) { e.endSection = c.endSection; done = true; break; }
        if (e.startSection === c.endSection + 1) { e.startSection = c.startSection; done = true; break; }
      }
      if (!done) {
        merged.push({
          name: c.name, position: c.position, teacher: c.teacher,
          day: c.day, startSection: c.startSection, endSection: c.endSection, weeks: c.weeks.slice()
        });
      }
    });

    // 同一门课同节次 → 周次取并集
    const out = [];
    merged.forEach(function (c) {
      const e = out.filter(function (x) {
        return same(x, c) && x.startSection === c.startSection && x.endSection === c.endSection;
      })[0];
      if (e) {
        e.weeks = Array.from(new Set(e.weeks.concat(c.weeks))).sort(function (x, y) { return x - y; });
      } else {
        out.push({
          name: c.name, position: c.position, teacher: c.teacher,
          day: c.day, startSection: c.startSection, endSection: c.endSection, weeks: c.weeks.slice()
        });
      }
    });
    return { courses: out, bad: bad };
  }

  // 首页显示「第 N 周 / 共 M 周」，取总周数
  async function fetchConfig() {
    try {
      const res = await fetch(HOME, { credentials: 'same-origin' });
      if (!res.ok) return null;
      const m = (await res.text()).match(/\/(\d+)\s*周/);
      if (!m) return null;
      const total = parseInt(m[1], 10);
      if (!(total >= 1 && total <= 30)) return null;
      return { semesterTotalWeeks: total };
    } catch (e) {
      return null;
    }
  }

  // 学校作息由用户提供：五个大节，第四大节按 16:20-18:10
  const SLOTS = [
    { number: 1, startTime: '08:00', endTime: '09:50' },
    { number: 2, startTime: '10:20', endTime: '12:10' },
    { number: 3, startTime: '14:00', endTime: '15:50' },
    { number: 4, startTime: '16:20', endTime: '18:10' },
    { number: 5, startTime: '19:30', endTime: '21:20' }
  ];

  async function runImportFlow() {
    const opt = await fetchAcademicOptions();
    const picked = await select('选择学年学期', opt.labels, opt.def);
    if (picked === null) { toast('已取消，未导入'); return; }
    const sem = { value: opt.values[picked], label: opt.labels[picked] };
    if (!sem.value) throw new Error('无效的学期选择');

    toast('正在读取课表…');
    const body = 'xnxq01id=' + encodeURIComponent(sem.value) + '&zc=';
    const results = await Promise.all([
      fetch(KB, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body
      }).catch(function () { return null; }),
      fetchConfig()
    ]);

    const kbRes = results[0];
    if (!kbRes || !kbRes.ok) throw new Error('课表数据请求失败');
    const kbHtml = await kbRes.text();
    if (!/id="kbtable"/.test(kbHtml)) throw new Error('未获取到课表内容，可能登录已失效');

    const parsed = parseKb(kbHtml);
    const result = normalizeCourses(parsed.list);
    const courses = result.courses;
    const skipped = parsed.bad + result.bad;
    if (!courses.length) throw new Error('未解析到有效课程（原始 ' + parsed.list.length + ' 条）');

    let tip = '学期：' + sem.label + '，课程 ' + courses.length + ' 门';
    if (skipped) tip += '，跳过 ' + skipped + ' 条信息不全';
    tip += '，作息 ' + SLOTS.length + ' 节';
    const ok = await alert('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await save('saveImportedCourses', courses, '课程');
    // 总周数拿不到就不写配置
    const config = results[1];
    if (config) await save('saveCourseConfig', config, '课程配置');
    await save('savePresetTimeSlots', SLOTS, '作息');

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
