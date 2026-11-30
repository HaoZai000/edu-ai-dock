(async function main() {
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

  const ORIGIN = location.origin;

  // 学校提供的作息
  const TIME_SLOTS = [
    { number: 1, startTime: '08:30', endTime: '09:10' },
    { number: 2, startTime: '09:20', endTime: '10:00' },
    { number: 3, startTime: '10:20', endTime: '11:00' },
    { number: 4, startTime: '11:10', endTime: '11:50' },
    { number: 5, startTime: '14:30', endTime: '15:10' },
    { number: 6, startTime: '15:20', endTime: '16:00' },
    { number: 7, startTime: '16:20', endTime: '17:00' },
    { number: 8, startTime: '17:10', endTime: '17:50' },
    { number: 9, startTime: '18:40', endTime: '19:20' },
    { number: 10, startTime: '19:20', endTime: '20:00' },
    { number: 11, startTime: '20:10', endTime: '20:50' },
    { number: 12, startTime: '20:50', endTime: '21:30' }
  ];

  function stripTags(html) {
    const d = document.createElement('div');
    d.innerHTML = html;
    return (d.textContent || '').replace(/\s+/g, ' ').trim();
  }

  async function fetchGBK(path) {
    const res = await fetch(ORIGIN + path, { credentials: 'include' });
    if (!res.ok) throw new Error('请求失败 ' + res.status + ' ' + path);
    const buf = await res.arrayBuffer();
    return new TextDecoder('gbk').decode(buf);
  }

  async function fetchAcademicOptions() {
    const kbP = fetchGBK('/student/xkjg.wdkb.jsp').catch(function () { return ''; });
    const ytP = fetch(ORIGIN + '/jw/common/showYearTerm.action', { method: 'POST', credentials: 'include' })
      .then(function (r) { return r.json(); }).catch(function () { return null; });
    const dlP = fetch(ORIGIN + '/frame/droplist/getDropLists.action', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'comboBoxName=StMsXnxqDxDesc&paramValue=&isYXB=0&isCDDW=0&isXQ=0&isDJKSLB=0&isZY=0'
    }).then(function (r) { return r.json(); }).catch(function () { return null; });

    const res = await Promise.all([kbP, ytP, dlP]);
    const kbHtml = res[0];
    const yt = res[1];
    const dl = res[2];

    let xh = '';
    if (kbHtml) {
      const doc = new DOMParser().parseFromString(kbHtml, 'text/html');
      const el = doc.querySelector('#xh');
      if (el) xh = (el.value || '').trim();
    }

    const options = Array.isArray(dl) ? dl.map(function (o) {
      return { code: o.code, name: o.name };
    }) : [];

    const current = yt && yt.xn ? yt.xn + '-' + yt.xqM : '';
    let def = 0;
    const found = options.findIndex(function (o) { return o.code === current; });
    if (found >= 0) def = found;
    return { options: options, def: def, xh: xh };
  }

  async function chooseSemester(ctx) {
    if (!ctx.options.length) throw new Error('没有拿到学年学期选项');
    const names = ctx.options.map(function (o) { return o.name; });
    const idx = await select('选择学年学期', names, ctx.def);
    if (idx === null) return null;
    const picked = ctx.options[idx];
    if (!picked) throw new Error('学年学期选择无效');
    const seg = String(picked.code).split('-');
    if (seg.length < 2 || !seg[0] || seg[1] === undefined) throw new Error('学年学期代码无效：' + picked.code);
    return { xn: seg[0], xq: seg[1], xh: ctx.xh, label: picked.name };
  }

  function expandWeeks(text) {
    const set = {};
    String(text || '').replace(/周/g, '').split(/[,，、;；]/).forEach(function (part) {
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
    return Object.keys(set).map(Number).sort(function (a, b) { return a - b; });
  }

  function parseCourseDiv(div, day, out) {
    const parts = String(div.innerHTML || '').split(/<br\s*\/?>/i).map(stripTags)
      .filter(function (x) { return x; });
    if (parts.length < 3) return;

    let secIdx = -1;
    for (let i = 0; i < parts.length; i++) {
      if (/\[\s*\d+\s*-\s*\d+\s*\]/.test(parts[i])) { secIdx = i; break; }
    }
    if (secIdx < 0) return;

    const name = parts[0];
    if (!name) return;
    const teacher = secIdx >= 2 ? parts[secIdx - 1] : '';
    const position = secIdx + 1 < parts.length ? parts[secIdx + 1] : '';
    const m = parts[secIdx].match(/\[\s*(\d+)\s*-\s*(\d+)\s*\]/);
    if (!m) return;

    const startSection = parseInt(m[1], 10);
    const endSection = parseInt(m[2], 10);
    if (startSection < 1 || endSection < startSection || endSection > 20) return;

    const weeks = expandWeeks(parts[secIdx].replace(/\[[^\]]*\]/g, ''));
    if (!weeks.length) return;
    out.push({ name: name, position: position, teacher: teacher, day: day,
      startSection: startSection, endSection: endSection, weeks: weeks });
  }

  function parseTimetable(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const table = doc.querySelector('#mytable') || doc.querySelector('table[name="mytable"]');
    if (!table) throw new Error('课表响应里没有找到二维表格');
    const out = [];
    Array.prototype.forEach.call(table.querySelectorAll('tr'), function (row) {
      const tds = Array.prototype.filter.call(row.querySelectorAll('td'), function (td) {
        const cls = ' ' + (td.getAttribute('class') || '') + ' ';
        return cls.indexOf(' td ') >= 0;
      });
      if (tds.length < 7) return;
      tds.slice(0, 7).forEach(function (td, i) {
        let divs = Array.prototype.slice.call(td.querySelectorAll('div.kbcontent'));
        if (!divs.length) {
          divs = Array.prototype.slice.call(td.querySelectorAll('div')).filter(function (dv) {
            return (dv.getAttribute('class') || '').indexOf('div_nokb') < 0 && stripTags(dv.innerHTML);
          });
        }
        divs.forEach(function (dv) { parseCourseDiv(dv, i + 1, out); });
      });
    });
    return out;
  }

  async function fetchCourses(sem) {
    if (!sem.xh) throw new Error('没有拿到学号，无法查询个人课表');
    const params = 'xn=' + sem.xn + '&xq=' + sem.xq + '&xh=' + sem.xh;
    const url = ORIGIN + '/student/wsxk.xskcb10319.jsp?params=' + encodeURIComponent(btoa(params));
    return parseTimetable(await fetchGBK(url));
  }

  function normalizeCourses(list) {
    const map = new Map();
    let bad = 0;
    (Array.isArray(list) ? list : []).forEach(function (c) {
      if (!c.name || !(c.day >= 1 && c.day <= 7) || !c.weeks.length ||
          !(c.startSection >= 1) || !(c.endSection >= c.startSection) || c.endSection > 20) {
        bad++;
        return;
      }
      const key = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection].join('|');
      if (!map.has(key)) {
        map.set(key, {
          name: c.name, position: c.position, teacher: c.teacher,
          day: c.day, startSection: c.startSection, endSection: c.endSection,
          weeks: c.weeks.slice()
        });
        return;
      }
      const keep = map.get(key);
      keep.weeks = Array.from(new Set(keep.weeks.concat(c.weeks))).sort(function (a, b) { return a - b; });
    });

    const flat = Array.from(map.values()).sort(function (a, b) {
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
    return { courses: out, bad: bad };
  }

  async function runImportFlow() {
    toast('正在读取学期信息…');
    const ctx = await fetchAcademicOptions();
    const sem = await chooseSemester(ctx);
    if (!sem) { toast('已取消，未导入'); return; }

    toast('正在读取课表…');
    const raw = await fetchCourses(sem);
    if (!raw.length) throw new Error('未解析到课程，请确认该学期有课表');
    const result = normalizeCourses(raw);
    if (!result.courses.length) throw new Error('课程解析结果为空（原始 ' + raw.length + ' 条）');

    let tip = '学期：' + sem.label + '\n课程：' + result.courses.length + ' 条';
    tip += '\n跳过：' + result.bad + ' 条信息不全';
    tip += '\n作息：' + TIME_SLOTS.length + ' 节';
    tip += '\n\n导入会覆盖当前课表。';
    const ok = await alert('确认导入', tip, '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await saveCourses(result.courses);

    let slotsFailed = false;
    try {
      if (BP && typeof BP.savePresetTimeSlots === 'function') {
        const r = await BP.savePresetTimeSlots(JSON.stringify(TIME_SLOTS));
        if (r === false || r === 'false' || r === null) slotsFailed = true;
      }
    } catch (e) {
      slotsFailed = true;
    }

    toast('已导入 ' + result.courses.length + ' 条课程' +
      (result.bad ? '，跳过 ' + result.bad + ' 条异常' : '') +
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
