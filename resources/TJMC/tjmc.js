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
  const INDEX = '/jwglxt/kbcx/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151&layout=default';
  const API_KB = '/jwglxt/kbcx/xskbcx_cxXsgrkb.html?gnmkdm=N2151';
  const API_JC = '/jwglxt/kbcx/xskbcx_cxRjc.html?gnmkdm=N2151';

  function form(params) {
    return Object.keys(params).map(function (k) {
      return encodeURIComponent(k) + '=' + encodeURIComponent(params[k] == null ? '' : params[k]);
    }).join('&');
  }

  async function postForm(path, params) {
    const res = await fetch(BASE + path, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: form(params)
    });
    if (!res.ok) throw new Error('接口请求失败（HTTP ' + res.status + '）');
    const text = await res.text();
    if (!text) throw new Error('接口无响应');
    try { return JSON.parse(text); }
    catch (e) { throw new Error('接口返回非 JSON（可能登录已失效）'); }
  }

  function packSelect(el) {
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

  function readDocSelects(doc) {
    const yn = doc.querySelector('#xnm') || doc.querySelector('select[name="xnm"]');
    const xn = doc.querySelector('#xqm') || doc.querySelector('select[name="xqm"]');
    const years = packSelect(yn);
    const terms = packSelect(xn);
    if (!years || !terms) return null;
    return { years: years, terms: terms };
  }

  async function fetchAcademicOptions() {
    const local = readDocSelects(document);
    if (local) return local;
    const res = await fetch(BASE + INDEX, { credentials: 'include', cache: 'no-store' });
    if (!res.ok) throw new Error('课表查询页读取失败（HTTP ' + res.status + '），请重新登录教务系统');
    const html = await res.text();
    if (!html || /login_getPublicKey|用户名[\s\S]{0,40}密码/.test(html)) {
      throw new Error('登录已失效，请重新登录教务系统');
    }
    const remote = readDocSelects(new DOMParser().parseFromString(html, 'text/html'));
    if (!remote) throw new Error('未找到学年/学期下拉框，请重新登录教务系统');
    return remote;
  }

  async function chooseSemester() {
    const ac = await fetchAcademicOptions();
    const yi = await select('选择学年', ac.years.opts.map(function (o) { return o.text; }), ac.years.def);
    if (yi === null) return null;
    const ti = await select('选择学期', ac.terms.opts.map(function (o) { return o.text; }), ac.terms.def);
    if (ti === null) return null;
    const y = ac.years.opts[yi];
    const t = ac.terms.opts[ti];
    return { xnm: y.value, xqm: t.value, label: y.text + ' ' + t.text };
  }

  async function fetchCourses(sem) {
    const kb = await postForm(API_KB, {
      xnm: sem.xnm, xqm: sem.xqm, kzlx: 'ck', xsdm: '', kclbdm: '', kclxdm: ''
    });
    if (!kb || !Array.isArray(kb.kbList)) throw new Error('课表接口未返回课程列表（可能登录已失效）');
    if (!kb.kbList.length) throw new Error('该学期没有课程数据（' + sem.label + '）');
    return kb.kbList;
  }

  // 取课表中出现最多的校区，用于拉取作息
  function pickCampus(list) {
    const cnt = {};
    let best = '';
    let n = 0;
    list.forEach(function (c) {
      const v = c && c.xqh_id ? String(c.xqh_id) : '';
      if (!v) return;
      cnt[v] = (cnt[v] || 0) + 1;
      if (cnt[v] > n) { n = cnt[v]; best = v; }
    });
    return best;
  }

  function parseTimeSlots(data) {
    const arr = Array.isArray(data) ? data : (data && Array.isArray(data.rows) ? data.rows : []);
    const seen = {};
    const slots = [];
    arr.forEach(function (it) {
      const m = String(it.jcmc == null ? '' : it.jcmc).match(/\d+/);
      const n = m ? parseInt(m[0], 10) : NaN;
      const s = String(it.qssj == null ? '' : it.qssj).trim();
      const e = String(it.jssj == null ? '' : it.jssj).trim();
      if (!(n >= 1 && n <= 20) || seen[n]) return;
      if (!/^\d{1,2}:\d{2}$/.test(s) || !/^\d{1,2}:\d{2}$/.test(e)) return;
      seen[n] = 1;
      slots.push({ number: n, startTime: s, endTime: e });
    });
    return slots.sort(function (a, b) { return a.number - b.number; });
  }

  function parseWeeks(raw) {
    const set = new Set();
    String(raw == null ? '' : raw).replace(/\u00a0/g, ' ').split(/[,，、;；\s]+/).forEach(function (seg) {
      if (!seg) return;
      const odd = seg.indexOf('单') >= 0;
      const even = seg.indexOf('双') >= 0;
      const m = seg.match(/(\d+)\s*[-~—－至]\s*(\d+)/);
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
        const n = seg.match(/(\d+)/);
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

  function parseSections(raw) {
    const s = String(raw == null ? '' : raw);
    const m = s.match(/(\d+)\s*[-~—－至]\s*(\d+)/);
    if (m) {
      const a = parseInt(m[1], 10);
      const b = parseInt(m[2], 10);
      if (a < 1 || b < a || b > 20) return null;
      return { start: a, end: b };
    }
    const one = s.match(/(\d+)/);
    if (!one) return null;
    const a = parseInt(one[1], 10);
    if (a < 1 || a > 20) return null;
    return { start: a, end: a };
  }

  function cleanName(raw) {
    let n = String(raw == null ? '' : raw).trim();
    if (n.charAt(0) === '【') {
      const i = n.indexOf('】');
      if (i > 0) n = n.slice(i + 1).trim();
    }
    return n;
  }

  function parseDay(v) {
    const m = String(v == null ? '' : v).match(/\d+/);
    const n = m ? parseInt(m[0], 10) : 0;
    return n >= 1 && n <= 7 ? n : 0;
  }

  function mergeCourses(list) {
    // 同课同周次，节次相接或重叠 -> 合并
    const groups = {};
    list.forEach(function (c) {
      const key = [c.name, c.teacher, c.position, c.day, c.weeks.join(',')].join('|');
      (groups[key] = groups[key] || []).push(c);
    });
    const stage1 = [];
    Object.keys(groups).forEach(function (k) {
      const arr = groups[k].slice().sort(function (a, b) { return a.startSection - b.startSection; });
      let cur = null;
      arr.forEach(function (c) {
        if (cur && c.startSection <= cur.endSection + 1) {
          cur.endSection = Math.max(cur.endSection, c.endSection);
        } else {
          cur = Object.assign({}, c, { weeks: c.weeks.slice() });
          stage1.push(cur);
        }
      });
    });

    // 同课同节次 -> 周次并集
    const map = {};
    const out = [];
    stage1.forEach(function (c) {
      const key = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection].join('|');
      if (!map[key]) {
        const item = Object.assign({}, c, { weeks: c.weeks.slice() });
        map[key] = item;
        out.push(item);
      } else {
        c.weeks.forEach(function (w) {
          if (map[key].weeks.indexOf(w) < 0) map[key].weeks.push(w);
        });
      }
    });
    out.forEach(function (c) { c.weeks.sort(function (a, b) { return a - b; }); });
    return out;
  }

  function normalizeCourses(list) {
    let bad = 0;
    const valid = [];
    list.forEach(function (it) {
      const name = cleanName(it.kcmc);
      const day = parseDay(it.xqj) || parseDay(it.day);
      const sec = parseSections(it.jcs || it.jc || it.jcor || it.oldjc);
      const weeks = parseWeeks(it.zcd);
      if (!name || !day || !sec || !weeks.length) { bad++; return; }
      valid.push({
        name: name,
        position: String(it.cdmc == null ? '' : it.cdmc).trim(),
        teacher: String(it.xm == null ? '' : it.xm).trim(),
        day: day,
        startSection: sec.start,
        endSection: sec.end,
        weeks: weeks
      });
    });
    return { courses: mergeCourses(valid), bad: bad };
  }

  async function runImportFlow() {
    const sem = await chooseSemester();
    if (!sem) { toast('已取消，未导入'); return; }

    toast('正在读取课表…');
    const list = await fetchCourses(sem);
    const campus = pickCampus(list);
    let slots = [];
    if (campus) {
      slots = await postForm(API_JC, { xnm: sem.xnm, xqm: sem.xqm, xqh_id: campus })
        .then(parseTimeSlots)
        .catch(function () { return []; });
    }

    const norm = normalizeCourses(list);
    if (!norm.courses.length) throw new Error('课程解析结果为空（' + sem.label + '）');

    let tip = '学期：' + sem.label + '，课程 ' + norm.courses.length + ' 条，跳过 ' + norm.bad + ' 条';
    if (slots.length) tip += '，作息 ' + slots.length + ' 节';
    const ok = await alert('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await save('saveImportedCourses', norm.courses, '课程保存失败');
    if (slots.length) await save('savePresetTimeSlots', slots, '作息保存失败');

    toast('已导入 ' + norm.courses.length + ' 门课程' + (norm.bad ? '，跳过 ' + norm.bad + ' 条' : ''));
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
