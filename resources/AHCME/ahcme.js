// 安徽应用技术职业大学（xbjw.ahcme.edu.cn 综合教务）课表适配脚本
(async () => {
  const BD = typeof window.shiguangBridge !== 'undefined' ? window.shiguangBridge : null;
  const BP = typeof window.shiguangBridgePromise !== 'undefined' ? window.shiguangBridgePromise : null;
  if (!BP || typeof BP.saveImportedCourses !== 'function') {
    throw new Error('拾光桥未就绪，请重试');
  }

  function toast(msg) {
    if (BD && typeof BD.showToast === 'function') {
      try { BD.showToast(msg); } catch (_) {}
    }
  }

  async function alertBox(title, msg, btn) {
    if (BP && typeof BP.showAlert === 'function') {
      try { return await BP.showAlert(title, msg, btn || '确定'); } catch (_) {}
    }
    return true;
  }

  function padTime(t) {
    const m = String(t || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    return m ? m[1].padStart(2, '0') + ':' + m[2] : '';
  }

  function form(body) {
    return Object.keys(body).map((k) =>
      encodeURIComponent(k) + '=' + encodeURIComponent(body[k] == null ? '' : body[k])
    ).join('&');
  }

  async function postJson(path, body) {
    const res = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: form(body || {})
    });
    if (!res.ok) throw new Error('请求失败 ' + res.status + ' ' + path);
    const t = await res.text();
    try {
      return JSON.parse(t);
    } catch (_) {
      throw new Error('接口返回非 JSON：' + t.slice(0, 120));
    }
  }

  // 学号在课表页脚本里，动态读取，不写死
  async function readStudentNo() {
    const urls = [];
    const frames = Array.from(document.querySelectorAll('iframe'));
    frames.forEach((f) => { if (f.src) urls.push(f.src); });
    Array.from(document.querySelectorAll('a[href]')).forEach((a) => {
      const h = a.getAttribute('href') || '';
      const m = h.match(/techplan\/xsschedule\.jsp[^'")]*/);
      if (m) urls.push(new URL(m[0], location.origin).href);
    });
    for (let i = 0; i < frames.length; i++) {
      try {
        const d = frames[i].contentDocument;
        if (!d) continue;
        const html = d.documentElement ? d.documentElement.outerHTML : '';
        let m = html.match(/var\s+xh\s*=\s*["'](\d{6,})["']/);
        if (m) return m[1];
        m = (d.body ? d.body.innerText : '').match(/[（(](\d{8,14})[)）]/);
        if (m) return m[1];
      } catch (_) {}
    }
    for (let i = 0; i < urls.length; i++) {
      try {
        const r = await fetch(urls[i], { credentials: 'same-origin' });
        if (!r.ok) continue;
        const t = await r.text();
        let m = t.match(/var\s+xh\s*=\s*["'](\d{6,})["']/);
        if (m) return m[1];
        m = t.match(/[（(](\d{8,14})[)）]/);
        if (m) return m[1];
      } catch (_) {}
    }
    return '';
  }

  function expandWeeks(item) {
    const set = new Set();
    const push = (w, type) => {
      if (!(w >= 1 && w <= 60)) return;
      if (Number(type) === 0 && w % 2 !== 0) return;
      if (Number(type) === 1 && w % 2 === 0) return;
      set.add(w);
    };
    const ranges = Array.isArray(item.beWeekList) ? item.beWeekList : [];
    if (ranges.length) {
      ranges.forEach((b) => {
        const a = parseInt(b.begin, 10);
        const z = parseInt(b.end, 10);
        if (!(a >= 1) || !(z >= a)) return;
        for (let w = a; w <= z; w++) push(w, b.type);
      });
    } else if (item.bw && item.ew) {
      const a = parseInt(item.bw, 10);
      const z = parseInt(item.ew, 10);
      for (let w = a; w <= z; w++) push(w, item.wt);
    }
    return Array.from(set).sort((a, b) => a - b);
  }

  function normalize(raw) {
    const valid = [];
    raw.forEach((i) => {
      const name = String(i.lessonName || '').trim();
      const day = parseInt(i.week, 10);
      const sec = parseInt(i.section, 10);
      const weeks = expandWeeks(i);
      if (!name || !(day >= 1 && day <= 7) || !(sec >= 1) || !weeks.length) return;
      valid.push({
        name,
        teacher: String(i.tchName || '').trim(),
        position: String(i.crName || '').trim(),
        day,
        startSection: sec,
        endSection: sec,
        weeks
      });
    });
    const base = (c) => [c.name, c.teacher, c.position, c.day].join('\u0001');
    const stage1 = [];
    valid.forEach((c) => {
      const k = base(c);
      const wk = c.weeks.join(',');
      for (let i = 0; i < stage1.length; i++) {
        const m = stage1[i];
        if (base(m) !== k || m.weeks.join(',') !== wk) continue;
        if (m.endSection + 1 === c.startSection) { m.endSection = c.endSection; return; }
        if (c.endSection + 1 === m.startSection) { m.startSection = c.startSection; return; }
      }
      stage1.push(c);
    });
    const map = new Map();
    stage1.forEach((c) => {
      const k = base(c) + '\u0001' + c.startSection + '-' + c.endSection;
      if (map.has(k)) {
        const prev = map.get(k);
        prev.weeks = Array.from(new Set(prev.weeks.concat(c.weeks))).sort((a, b) => a - b);
      } else {
        map.set(k, c);
      }
    });
    return Array.from(map.values());
  }

  try {
    const xh = await readStudentNo();
    if (!xh) throw new Error('未能在课表页面读取到学号，请先打开「课表查询」页面后再试');

    const cur = await postJson('/jwgl/droplist/DropDqxnxq', {});
    const curTerm = cur && cur.kkxq ? String(cur.kkxq) : '';
    const terms = await postJson('/jwgl/sys_zdyxqgzbController/getKkxq', {});
    const opts = (Array.isArray(terms) ? terms : []).map((t) => String(t.kkxq)).filter(Boolean);
    if (!opts.length) throw new Error('未获取到学期列表');

    let def = opts.indexOf(curTerm);
    if (def < 0) def = 0;
    let idx = def;
    if (typeof BP.showSingleSelection === 'function') {
      const picked = await BP.showSingleSelection('选择开课学期', JSON.stringify(opts), def);
      if (picked === null || picked === undefined || Number(picked) === -1 || isNaN(Number(picked))) {
        toast('用户取消了导入');
        return;
      }
      idx = Number(picked);
    }
    const kkxq = opts[idx] || opts[def];

    const tt = await postJson('/jwgl/timetableController/timetable', {
      kkxq, qz: '', mz: '', xh, type: 'student'
    });
    const list = tt && Array.isArray(tt.list) ? tt.list : [];
    if (!list.length) throw new Error('学期 ' + kkxq + ' 的课表为空，未导入');

    const courses = normalize(list);
    if (!courses.length) throw new Error('未解析到有效课程（原始记录 ' + list.length + ' 条）');

    const slotsRaw = await postJson('/jwgl/baseInfoController/getScheduleTime', { kkxq });
    const slots = [];
    (Array.isArray(slotsRaw) ? slotsRaw : []).forEach((s) => {
      const n = parseInt(s.xh, 10);
      const st = padTime(s.dlkssj || s.xlkssj || '');
      const et = padTime(s.dljssj || s.xljssj || '');
      if (!(n >= 1) || !st || !et) return;
      slots.push({ number: n, startTime: st, endTime: et });
    });
    slots.sort((a, b) => a.number - b.number);

    const saved = await BP.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');

    if (slots.length && typeof BP.savePresetTimeSlots === 'function') {
      try { await BP.savePresetTimeSlots(JSON.stringify(slots)); } catch (_) {}
    }

    toast('已导入 ' + courses.length + ' 条课程（' + kkxq + '）');
    if (BD && typeof BD.notifyTaskCompletion === 'function') BD.notifyTaskCompletion();
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    await alertBox('导入失败', msg, '知道了');
    toast('导入失败：' + msg);
  }
})();
