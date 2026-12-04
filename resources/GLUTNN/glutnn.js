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

  // 只有一个选项时直接采用，不弹选择框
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

  const BASE = location.origin;
  const QUERY = BASE + '/academic/accessModule.do?moduleId=2000';

  function clean(s) {
    return String(s == null ? '' : s).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  }

  // 青果教务返回 GBK 页面
  async function fetchGbk(url) {
    const res = await fetch(url, { credentials: 'include', cache: 'no-store' });
    if (!res.ok) throw new Error('页面请求失败（HTTP ' + res.status + '），请重新登录教务系统');
    const buf = await res.arrayBuffer();
    let text;
    try { text = new TextDecoder('gbk').decode(buf); }
    catch (e) { text = new TextDecoder('utf-8').decode(buf); }
    if (text.indexOf('\uFFFD') >= 0) {
      const alt = new TextDecoder('utf-8').decode(buf);
      if (alt.indexOf('\uFFFD') < 0) text = alt;
    }
    return text;
  }

  function readSelect(doc, name) {
    const el = doc.querySelector('select[name="' + name + '"]') || doc.querySelector('#' + name);
    if (!el || !el.options) return null;
    const opts = [];
    let def = 0;
    for (let i = 0; i < el.options.length; i++) {
      const o = el.options[i];
      const v = (o.value || '').trim();
      const t = (o.textContent || '').trim();
      if (!v || !t) continue;
      if (o.selected) def = opts.length;
      opts.push({ value: v, text: t });
    }
    return opts.length ? { opts: opts, def: def } : null;
  }

  async function fetchAcademicOptions() {
    const html = await fetchGbk(QUERY);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const years = readSelect(doc, 'year');
    const terms = readSelect(doc, 'term');
    if (!years || !terms) throw new Error('未找到学年/学期下拉框，请重新登录教务系统');
    return { years: years, terms: terms };
  }

  async function chooseSemester() {
    const ac = await fetchAcademicOptions();
    const yi = await select('选择学年', ac.years.opts.map(function (o) { return o.text; }), ac.years.def);
    if (yi === null) return null;
    const ti = await select('选择学期', ac.terms.opts.map(function (o) { return o.text; }), ac.terms.def);
    if (ti === null) return null;
    const y = ac.years.opts[yi];
    const t = ac.terms.opts[ti];
    return { year: y.value, term: t.value, label: y.text + ' ' + t.text };
  }

  function parseWeeks(raw) {
    const set = new Set();
    String(raw == null ? '' : raw).replace(/\u00a0/g, ' ').split(/[,，、;；\s]+/).forEach(function (seg) {
      if (!seg) return;
      const odd = seg.indexOf('单') >= 0;
      const even = seg.indexOf('双') >= 0;
      const s = seg.replace(/[周()（）]/g, '');
      const m = s.match(/(\d+)\s*[-~—－至]\s*(\d+)/);
      if (m) {
        let a = parseInt(m[1], 10);
        let b = parseInt(m[2], 10);
        if (a > b) { const t = a; a = b; b = t; }
        for (let w = Math.max(1, a); w <= b && w <= 30; w++) {
          if (odd && w % 2 === 0) continue;
          if (even && w % 2 === 1) continue;
          set.add(w);
        }
      } else {
        const n = s.match(/(\d+)/);
        if (!n) return;
        const w = parseInt(n[1], 10);
        if (w < 1 || w > 30) return;
        if (odd && w % 2 === 0) return;
        if (even && w % 2 === 1) return;
        set.add(w);
      }
    });
    return Array.from(set).sort(function (a, b) { return a - b; });
  }

  function parseDay(raw) {
    const s = String(raw == null ? '' : raw).replace(/\u00a0/g, ' ');
    const map = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7 };
    const m = s.match(/星期([一二三四五六日天])/) || s.match(/周([一二三四五六日天1-7])/) || s.match(/([一二三四五六日天])/);
    if (!m) return 0;
    return map[m[1]] || parseInt(m[1], 10) || 0;
  }

  function parseSections(raw) {
    const nums = (String(raw == null ? '' : raw).match(/\d+/g) || []).map(Number);
    if (!nums.length) return null;
    const a = nums[0];
    const b = nums[nums.length - 1];
    if (a < 1 || b < a || b > 20) return null;
    return { start: a, end: b };
  }

  // 解析整学期课程表与内置上课时刻表
  function parseDetail(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const tables = doc.querySelectorAll('table.infolist_tab');
    if (!tables.length) throw new Error('未找到课表数据，页面结构可能已变化');

    const courses = [];
    let skipped = 0;
    const rows = tables[0].querySelectorAll('tr');
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row.cells || row.cells.length < 10) continue;
      const name = clean(row.cells[2].textContent);
      const teacher = clean(row.cells[3].textContent);
      const inner = row.cells[9].querySelectorAll('table tr');
      if (!inner.length || !name) continue;
      for (let j = 0; j < inner.length; j++) {
        const cs = inner[j].cells;
        if (!cs || cs.length < 4) continue;
        const weeks = parseWeeks(cs[0].textContent);
        if (!weeks.length) continue;
        const day = parseDay(cs[1].textContent);
        const sec = parseSections(cs[2].textContent);
        if (!day || !sec) { skipped++; continue; }
        courses.push({
          name: name,
          teacher: teacher,
          position: clean(cs[3].textContent),
          day: day,
          startSection: sec.start,
          endSection: sec.end,
          weeks: weeks
        });
      }
    }

    const slots = [];
    if (tables.length > 1) {
      const seen = {};
      const srows = tables[tables.length - 1].querySelectorAll('tr');
      for (let i = 0; i < srows.length; i++) {
        const cs = srows[i].cells;
        if (!cs || cs.length < 4) continue;
        const m = clean(cs[1].textContent).match(/^第(\d+)节$/);
        if (!m) continue;
        const n = parseInt(m[1], 10);
        if (n < 1 || n > 20 || seen[n]) continue;
        const times = clean(cs[3].textContent).match(/\d{1,2}:\d{2}/g);
        if (!times || times.length < 2) continue;
        seen[n] = 1;
        slots.push({ number: n, startTime: times[0], endTime: times[1] });
      }
    }
    slots.sort(function (a, b) { return a.number - b.number; });
    return { courses: courses, skipped: skipped, slots: slots };
  }

  function normalizeCourses(list) {
    let bad = 0;
    const valid = [];
    list.forEach(function (c) {
      if (!c.name || !(c.day >= 1 && c.day <= 7) ||
          !(c.startSection >= 1 && c.endSection >= c.startSection && c.endSection <= 20) ||
          !c.weeks || !c.weeks.length) { bad++; return; }
      valid.push({
        name: c.name,
        teacher: c.teacher,
        position: c.position,
        day: c.day,
        startSection: c.startSection,
        endSection: c.endSection,
        weeks: Array.from(new Set(c.weeks)).sort(function (a, b) { return a - b; })
      });
    });

    // 同课同周次且节次连续 -> 合并节次
    function baseKey(c) { return [c.name, c.teacher, c.position, c.day].join('|'); }
    const groups = {};
    valid.forEach(function (c) { const k = baseKey(c); (groups[k] = groups[k] || []).push(c); });
    const phase1 = [];
    Object.keys(groups).forEach(function (k) {
      const g = groups[k];
      const used = g.map(function () { return false; });
      for (let i = 0; i < g.length; i++) {
        if (used[i]) continue;
        const cur = Object.assign({}, g[i], { weeks: g[i].weeks.slice() });
        used[i] = true;
        let changed = true;
        while (changed) {
          changed = false;
          for (let j = 0; j < g.length; j++) {
            if (used[j]) continue;
            const o = g[j];
            if (o.weeks.join(',') !== cur.weeks.join(',')) continue;
            if (o.startSection === cur.endSection + 1) {
              cur.endSection = o.endSection; used[j] = true; changed = true;
            } else if (cur.startSection === o.endSection + 1) {
              cur.startSection = o.startSection; used[j] = true; changed = true;
            }
          }
        }
        phase1.push(cur);
      }
    });

    // 同课同节次 -> 周次并集
    const bySched = {};
    const order = [];
    phase1.forEach(function (c) {
      const k = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection].join('|');
      if (!bySched[k]) { bySched[k] = Object.assign({}, c, { weeks: [] }); order.push(k); }
      bySched[k].weeks = bySched[k].weeks.concat(c.weeks);
    });
    const courses = order.map(function (k) {
      const c = bySched[k];
      c.weeks = Array.from(new Set(c.weeks)).sort(function (a, b) { return a - b; });
      return c;
    });
    return { courses: courses, bad: bad };
  }

  async function runImportFlow() {
    const sem = await chooseSemester();
    if (!sem) { toast('已取消，未导入'); return; }

    toast('正在读取课表…');
    const html = await fetchGbk(QUERY + '&year=' + encodeURIComponent(sem.year) + '&term=' + encodeURIComponent(sem.term));
    const parsed = parseDetail(html);
    const norm = normalizeCourses(parsed.courses);
    if (!norm.courses.length) throw new Error('未解析到课程（' + sem.label + '），请确认该学期是否有课表');

    const skipped = parsed.skipped + norm.bad;
    let tip = '学期：' + sem.label + '，课程 ' + norm.courses.length + ' 条，跳过 ' + skipped + ' 条';
    if (parsed.slots.length) tip += '，作息 ' + parsed.slots.length + ' 节';
    const ok = await alert('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await save('saveImportedCourses', norm.courses, '课程保存失败');
    if (parsed.slots.length) await save('savePresetTimeSlots', parsed.slots, '作息保存失败');

    toast('已导入 ' + norm.courses.length + ' 门课程' + (skipped ? '，跳过 ' + skipped + ' 条' : ''));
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
