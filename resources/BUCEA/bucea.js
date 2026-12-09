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
    let quote = null;
    let esc = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (esc) { cur += ch; esc = false; continue; }
      if (ch === '\\') { cur += ch; esc = true; continue; }
      if (quote) { cur += ch; if (ch === quote) quote = null; continue; }
      if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
      if (ch === ',') { out.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  function unquote(s) {
    s = (s || '').trim();
    if (s.length >= 2 && ((s[0] === '"' && s[s.length - 1] === '"') || (s[0] === "'" && s[s.length - 1] === "'"))) {
      return s.slice(1, -1);
    }
    return s;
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

  async function fetchAcademicOptions() {
    const r = await fetch(BASE + 'courseTableForStd.action', { credentials: 'same-origin' });
    if (!r.ok) throw new Error('课表查询页请求失败（HTTP ' + r.status + '）');
    const html = await r.text();
    const cur = (html.match(/semesterCalendar\(\{[\s\S]{0,300}?value:\s*"(\d+)"/) || [])[1] || '';
    const ids = (html.match(/addInput\(form,\s*"ids",\s*"(\d+)"/) || [])[1] || '';
    const tag = (html.match(/id="(semesterBar\d+Semester)"/) || [])[1] || '';
    if (!cur || !ids) throw new Error('未能从课表查询页读出当前学期或学号');

    const body = 'tagId=' + encodeURIComponent(tag) +
      '&dataType=semesterCalendar&value=' + encodeURIComponent(cur) + '&empty=false';
    const r2 = await fetch(BASE + 'dataQuery.action', { method: 'POST', headers: HEADERS, body: body, credentials: 'same-origin' });
    if (!r2.ok) throw new Error('学期列表请求失败（HTTP ' + r2.status + '）');
    const txt = await r2.text();

    const opts = [];
    const reYear = /y\d+\s*:\s*\[([^\]]*)\]/g;
    let ym;
    while ((ym = reYear.exec(txt))) {
      const reItem = /\{id:\s*(\d+)\s*,\s*schoolYear:\s*"([^"]*)"\s*,\s*name:\s*"([^"]*)"\s*\}/g;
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
    const re = /<font[^>]*>\s*第([一二三四五六七八九十]+)节\s*<\/font>\s*<br>\s*(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/g;
    let m;
    while ((m = re.exec(html))) {
      const n = cnNum(m[1]);
      if (n < 1 || n > 20 || seen[n] || !m[2] || !m[3]) continue;
      seen[n] = true;
      slots.push({ number: n, startTime: m[2], endTime: m[3] });
    }
    slots.sort(function (a, b) { return a.number - b.number; });
    return slots;
  }

  function parseCourses(html) {
    const raw = [];
    let bad = 0;
    const re = /var\s+teachers\s*=\s*\[([\s\S]*?)\];[\s\S]*?activity\s*=\s*new\s+TaskActivity\(([\s\S]*?)\);([\s\S]*?)(?=var\s+teachers\s*=|table0\.marshalTable|$)/g;
    let m;
    while ((m = re.exec(html))) {
      const names = [];
      const reName = /name:\s*"([^"]*)"/g;
      let nm;
      while ((nm = reName.exec(m[1]))) names.push(nm[1]);
      const teacher = names.join(',');

      const args = splitArgs(m[2]);
      if (args.length < 7) { bad++; continue; }
      const name = unquote(args[3]).split(';')[0].trim();
      const position = unquote(args[5]);
      const wk = unquote(args[6]);

      const weeks = [];
      for (let i = 1; i < wk.length && i <= 30; i++) {
        if (wk.charAt(i) === '1') weeks.push(i);
      }

      const byDay = {};
      const reIdx = /index\s*=\s*(\d+)\s*\*\s*unitCount\s*\+\s*(\d+)/g;
      let im;
      while ((im = reIdx.exec(m[3]))) {
        const d = parseInt(im[1], 10);
        const sec = parseInt(im[2], 10);
        if (!(d in byDay)) byDay[d] = [];
        byDay[d].push(sec);
      }
      if (!name || !weeks.length || !Object.keys(byDay).length) { bad++; continue; }

      Object.keys(byDay).forEach(function (k) {
        const d = parseInt(k, 10);
        const secs = byDay[k];
        raw.push({
          name: name,
          teacher: teacher,
          position: position,
          day: d + 1,
          startSection: Math.min.apply(null, secs) + 1,
          endSection: Math.max.apply(null, secs) + 1,
          weeks: weeks.slice()
        });
      });
    }
    return { raw: raw, bad: bad };
  }

  function normalizeCourses(list) {
    const out = [];
    let bad = 0;
    list.forEach(function (c) {
      const weeks = (c.weeks || []).filter(function (w) { return w >= 1 && w <= 30; });
      if (!c.name || !(c.day >= 1 && c.day <= 7) ||
          !(c.startSection >= 1 && c.startSection <= 20) ||
          !(c.endSection >= c.startSection && c.endSection <= 20) ||
          !weeks.length) { bad++; return; }
      out.push({
        name: c.name,
        teacher: c.teacher || '',
        position: c.position || '',
        day: c.day,
        startSection: c.startSection,
        endSection: c.endSection,
        weeks: Array.from(new Set(weeks)).sort(function (a, b) { return a - b; })
      });
    });

    let changed = true;
    while (changed) {
      changed = false;
      outer:
      for (let i = 0; i < out.length; i++) {
        for (let j = i + 1; j < out.length; j++) {
          const a = out[i];
          const b = out[j];
          if (a.name !== b.name || a.teacher !== b.teacher || a.position !== b.position || a.day !== b.day) continue;
          const sameWeeks = a.weeks.length === b.weeks.length &&
            a.weeks.every(function (w, k) { return w === b.weeks[k]; });
          if (sameWeeks && b.startSection === a.endSection + 1) {
            a.endSection = b.endSection;
            out.splice(j, 1);
            changed = true;
            break outer;
          }
          if (a.startSection === b.startSection && a.endSection === b.endSection) {
            a.weeks = Array.from(new Set(a.weeks.concat(b.weeks))).sort(function (x, y) { return x - y; });
            out.splice(j, 1);
            changed = true;
            break outer;
          }
        }
      }
    }
    return { courses: out, bad: bad };
  }

  async function chooseSemester(ac) {
    const idx = await select('选择学年学期', ac.opts.map(function (o) { return o.label; }), ac.def);
    if (idx === null) return null;
    const o = ac.opts[idx];
    return { id: o.id, label: o.label, ids: ac.ids };
  }

  async function runImportFlow() {
    const ac = await fetchAcademicOptions();
    const sem = await chooseSemester(ac);
    if (!sem) { toast('已取消，未导入'); return; }

    const body = 'ignoreHead=1&setting.kind=std&startWeek=&semester.id=' +
      encodeURIComponent(sem.id) + '&ids=' + encodeURIComponent(sem.ids);
    const r = await fetch(BASE + 'courseTableForStd!courseTable.action', {
      method: 'POST',
      headers: HEADERS,
      body: body,
      credentials: 'same-origin'
    });
    if (!r.ok) throw new Error('课表接口请求失败（HTTP ' + r.status + '）');
    const html = await r.text();
    if (html.indexOf('new TaskActivity') < 0) throw new Error('课表返回内容中没有课程活动');

    const parsed = parseCourses(html);
    const norm = normalizeCourses(parsed.raw);
    if (!norm.courses.length) {
      throw new Error('未解析到有效课程（原始 ' + parsed.raw.length + ' 条，异常 ' + parsed.bad + ' 条）');
    }
    const slots = fetchTimeSlots(html);

    let tip = '学期：' + sem.label + '，课程 ' + norm.courses.length + ' 条';
    if (norm.bad) tip += '，跳过 ' + norm.bad + ' 条';
    if (slots.length) tip += '，作息 ' + slots.length + ' 节';
    const ok = await alertBox('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await saveJson('saveImportedCourses', norm.courses, '课程');
    if (slots.length) await saveJson('savePresetTimeSlots', slots, '作息');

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
