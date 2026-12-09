(async function main() {
  const BP = typeof shiguangBridgePromise !== 'undefined' ? await shiguangBridgePromise : null;
  const BD = typeof shiguangBridge !== 'undefined' ? shiguangBridge : null;

  const BASE = location.origin + '/eams/';
  const HEADERS = { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' };

  function toast(msg) {
    if (BD && typeof BD.showToast === 'function') {
      try { BD.showToast(msg); } catch (e) {}
    }
  }

  async function alertBox(title, content, confirmText) {
    if (!BP || typeof BP.showAlert !== 'function') return true;
    return (await BP.showAlert(title, content, confirmText || '确定')) !== false;
  }

  // 只有一个选项时直接采用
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

  async function saveJson(method, data, label) {
    if (!BP || typeof BP[method] !== 'function') throw new Error('桥未就绪，请重试');
    const ok = await BP[method](JSON.stringify(data));
    if (ok === false || ok === 'false' || ok === null) throw new Error(label + '保存失败');
  }

  function finish() {
    if (BD && typeof BD.notifyTaskCompletion === 'function') {
      try { BD.notifyTaskCompletion(); } catch (e) {}
    }
  }

  function splitArgs(s) {
    const out = [];
    let cur = '';
    let quote = '';
    let depth = 0;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (quote) {
        cur += ch;
        if (ch === '\\') { cur += s[++i] || ''; }
        else if (ch === quote) { quote = ''; }
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
      if (ch === '(' || ch === '[' || ch === '{') { depth++; cur += ch; continue; }
      if (ch === ')' || ch === ']' || ch === '}') { depth--; cur += ch; continue; }
      if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  function unquote(s) {
    s = (s || '').trim();
    if (s.length >= 2 && ((s[0] === '"' && s[s.length - 1] === '"') || (s[0] === "'" && s[s.length - 1] === "'"))) {
      s = s.slice(1, -1);
    }
    return s.replace(/\\"/g, '"').replace(/\\'/g, "'").replace(/\\\\/g, '\\');
  }

  function cnNum(s) {
    const map = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
    if (s === '十') return 10;
    if (s.indexOf('十') >= 0) {
      const p = s.split('十');
      return (p[0] ? map[p[0]] : 1) * 10 + (p[1] ? map[p[1]] : 0);
    }
    return map[s] || 0;
  }

  async function postForm(path, params) {
    const body = new URLSearchParams(params).toString();
    const r = await fetch(BASE + path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: HEADERS,
      body: body
    });
    if (!r.ok) throw new Error('接口请求失败（HTTP ' + r.status + '）');
    return await r.text();
  }

  async function fetchAcademicOptions() {
    const r = await fetch(BASE + 'courseTableForStd.action', { credentials: 'same-origin' });
    if (!r.ok) throw new Error('课表查询页请求失败（HTTP ' + r.status + '）');
    const html = await r.text();
    const cur = (html.match(/semesterCalendar\(\{[\s\S]{0,300}?value:\s*"(\d+)"/) || [])[1] || '';
    const ids = (html.match(/addInput\(form,\s*"ids",\s*"(\d+)"/) || [])[1] || '';
    const tag = (html.match(/id="(semesterBar\d+Semester)"/) || [])[1] || '';
    if (!cur) throw new Error('未能从课表查询页读出当前学期');

    const txt = await postForm('dataQuery.action', {
      tagId: tag,
      dataType: 'semesterCalendar',
      value: cur,
      empty: 'false'
    });

    const opts = [];
    const reYear = /y\d+\s*:\s*\[([^\]]*)\]/g;
    let ym;
    while ((ym = reYear.exec(txt))) {
      const reItem = /\{id\s*:\s*(\d+)\s*,\s*schoolYear\s*:\s*"([^"]*)"\s*,\s*name\s*:\s*"([^"]*)"\s*\}/g;
      let im;
      while ((im = reItem.exec(ym[1]))) {
        opts.push({ id: im[1], label: im[2] + ' 学期' + im[3] });
      }
    }
    if (!opts.length) throw new Error('未解析到学年学期选项');

    let def = opts.findIndex(function (o) { return o.id === cur; });
    if (def < 0) def = 0;
    return { opts: opts, def: def, ids: ids };
  }

  function fetchTimeSlots(html) {
    const slots = [];
    const seen = {};
    const re = /<font[^>]*>\s*第\s*([一二三四五六七八九十]+)\s*节\s*<\/font>\s*<div[^>]*>\s*(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\s*<\/div>/g;
    let m;
    while ((m = re.exec(html))) {
      const n = cnNum(m[1]);
      if (n < 1 || n > 20 || seen[n]) continue;
      seen[n] = true;
      slots.push({ number: n, startTime: m[2], endTime: m[3] });
    }
    slots.sort(function (a, b) { return a.number - b.number; });
    return slots;
  }

  function parseTable(html) {
    const raw = [];
    const blockRe = /var\s+actTeachers\s*=\s*\[([^\]]*)\][\s\S]*?activity\s*=\s*new\s+TaskActivity\(([\s\S]*?)\);([\s\S]*?)(?=var\s+(?:act)?teachers\s*=|table0\.marshalTable)/g;
    let bm;
    while ((bm = blockRe.exec(html))) {
      const teachers = [];
      const reName = /name\s*:\s*"([^"]*)"/g;
      let nm;
      while ((nm = reName.exec(bm[1]))) teachers.push(nm[1]);

      const args = splitArgs(bm[2]);
      if (args.length < 7) continue;
      const roomId = unquote(args[4]);
      const roomName = unquote(args[5]);
      const vw = unquote(args[6]);
      const name = unquote(args[3])
        .split(/<br\s*\/?>/i)[0]
        .replace(/[(（]班级[:：][\s\S]*$/, '')
        .trim();
      if (!name || !vw || vw.indexOf('1') < 0) continue;

      const poses = [];
      const reIdx = /index\s*=\s*(\d+)\s*\*\s*unitCount\s*\+\s*(\d+)\s*;/g;
      let im;
      while ((im = reIdx.exec(bm[3]))) {
        poses.push({ day: parseInt(im[1], 10) + 1, section: parseInt(im[2], 10) + 1 });
      }
      if (!poses.length) continue;

      const weeks = [];
      for (let i = 1; i < vw.length && i <= 30; i++) {
        if (vw.charAt(i) === '1') weeks.push(i);
      }
      if (!weeks.length) continue;

      const secs = poses.map(function (p) { return p.section; });
      raw.push({
        name: name,
        teacher: teachers.join(','),
        position: roomName,
        day: poses[0].day,
        startSection: Math.min.apply(null, secs),
        endSection: Math.max.apply(null, secs),
        weeks: weeks,
        cancel: roomId === '-1' || roomName.indexOf('停课') >= 0
      });
    }

    // 停课记录的周次从正课中扣除
    const cancels = raw.filter(function (c) { return c.cancel; });
    const real = raw.filter(function (c) { return !c.cancel; });
    cancels.forEach(function (cc) {
      real.forEach(function (rc) {
        if (rc.name === cc.name && rc.day === cc.day &&
            rc.startSection === cc.startSection && rc.endSection === cc.endSection) {
          rc.weeks = rc.weeks.filter(function (w) { return cc.weeks.indexOf(w) < 0; });
        }
      });
    });

    return { courses: real.filter(function (c) { return c.weeks.length > 0; }), timeSlots: fetchTimeSlots(html) };
  }

  function normalizeCourses(list) {
    const valid = [];
    let bad = 0;
    list.forEach(function (c) {
      const weeks = (c.weeks || []).filter(function (w) { return w >= 1 && w <= 30; });
      if (!c.name || !(c.day >= 1 && c.day <= 7) ||
          !(c.startSection >= 1 && c.startSection <= 20) ||
          !(c.endSection >= c.startSection && c.endSection <= 20) ||
          !weeks.length) { bad++; return; }
      valid.push({
        name: c.name,
        position: c.position || '',
        teacher: c.teacher || '',
        day: c.day,
        startSection: c.startSection,
        endSection: c.endSection,
        weeks: Array.from(new Set(weeks)).sort(function (a, b) { return a - b; })
      });
    });

    // 同课同周次且节次连续合并
    const group1 = {};
    valid.forEach(function (c) {
      const k = [c.name, c.teacher, c.position, c.day, c.weeks.join(',')].join('|');
      (group1[k] = group1[k] || []).push(c);
    });
    const after1 = [];
    Object.keys(group1).forEach(function (k) {
      const arr = group1[k].sort(function (a, b) { return a.startSection - b.startSection; });
      let cur = arr[0];
      for (let i = 1; i < arr.length; i++) {
        const nx = arr[i];
        if (nx.startSection <= cur.endSection + 1) cur.endSection = Math.max(cur.endSection, nx.endSection);
        else { after1.push(cur); cur = nx; }
      }
      after1.push(cur);
    });

    // 同课同节次合并周次
    const group2 = {};
    after1.forEach(function (c) {
      const k = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection].join('|');
      if (!group2[k]) group2[k] = Object.assign({}, c, { weeks: [] });
      group2[k].weeks = group2[k].weeks.concat(c.weeks);
    });

    const courses = Object.keys(group2).map(function (k) {
      const c = group2[k];
      c.weeks = Array.from(new Set(c.weeks)).sort(function (a, b) { return a - b; });
      return c;
    });
    return { courses: courses, bad: bad };
  }

  async function runImportFlow() {
    const ac = await fetchAcademicOptions();
    const idx = await select('选择学年学期', ac.opts.map(function (o) { return o.label; }), ac.def);
    if (idx === null) { toast('已取消，未导入'); return; }
    const sem = ac.opts[idx];

    const html = await postForm('courseTableForStd!courseTable.action', {
      ignoreHead: '1',
      'setting.kind': 'std',
      startWeek: '',
      'semester.id': sem.id,
      ids: ac.ids
    });
    if (html.indexOf('TaskActivity') < 0) throw new Error('课表返回内容中没有课程活动');

    const parsed = parseTable(html);
    const norm = normalizeCourses(parsed.courses);
    if (!norm.courses.length) throw new Error('未解析到有效课程');

    let tip = '学期：' + sem.label + '，课程 ' + norm.courses.length + ' 条';
    if (norm.bad) tip += '，跳过 ' + norm.bad + ' 条';
    if (parsed.timeSlots.length) tip += '，作息 ' + parsed.timeSlots.length + ' 节';
    const ok = await alertBox('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await saveJson('saveImportedCourses', norm.courses, '课程');
    if (parsed.timeSlots.length) await saveJson('savePresetTimeSlots', parsed.timeSlots, '作息');

    toast('已导入 ' + norm.courses.length + ' 条课程' + (norm.bad ? '，跳过 ' + norm.bad + ' 条' : ''));
    finish();
  }

  try {
    await runImportFlow();
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    await alertBox('导入失败', msg, '知道了');
    toast('导入失败：' + msg);
  }
})();
