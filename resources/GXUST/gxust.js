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
  const INDEX = '/kbcx/xskbcx_cxXskbcxIndex.html?gnmkdm=N253508&layout=default';
  const API_KB = '/kbcx/xskbcx_cxXsgrkb.html?gnmkdm=N253508';
  const API_JC = '/kbcx/xskbcx_cxRjc.html?gnmkdm=N253508';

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
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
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

  async function fetchAcademicOptions() {
    const res = await fetch(BASE + INDEX, { credentials: 'include', cache: 'no-store' });
    if (!res.ok) throw new Error('课表查询页读取失败（HTTP ' + res.status + '），请重新登录教务系统');
    const html = await res.text();
    if (!html || /login_getPublicKey|用户名[\s\S]{0,40}密码/.test(html)) {
      throw new Error('登录已失效，请重新登录教务系统');
    }
    const doc = new DOMParser().parseFromString(html, 'text/html');
    function pack(sel) {
      const el = doc.querySelector(sel);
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
    const years = pack('#xnm');
    const terms = pack('#xqm');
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
    return { xnm: y.value, xqm: t.value, label: y.text + ' ' + t.text };
  }

  async function fetchCourses(sem) {
    const kb = await postForm(API_KB, {
      xnm: sem.xnm, xqm: sem.xqm, kzlx: 'ck', xsdm: '', kclbdm: '', kclxdm: ''
    });
    if (!kb || !Array.isArray(kb.kbList)) throw new Error('课表接口未返回课程列表（可能登录已失效）');
    const xs = kb.xsxx || {};
    if (xs.XNM && String(xs.XNM) !== String(sem.xnm)) throw new Error('学年切换未生效：' + xs.XNM);
    if (xs.XQM && String(xs.XQM) !== String(sem.xqm)) throw new Error('学期切换未生效：' + xs.XQM);
    if (!kb.kbList.length) throw new Error('该学期没有课程数据（' + sem.label + '）');
    return kb;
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

  async function fetchTimeSlots(sem, xqhId) {
    if (!xqhId) return [];
    const data = await postForm(API_JC, { xnm: sem.xnm, xqm: sem.xqm, xqh_id: xqhId });
    if (!Array.isArray(data)) return [];
    const seen = {};
    const slots = [];
    data.forEach(function (it) {
      const n = parseInt(it.jcmc, 10);
      const s = String(it.qssj || '').trim();
      const e = String(it.jssj || '').trim();
      if (!(n >= 1 && n <= 20) || seen[n]) return;
      if (!/^\d{1,2}:\d{2}$/.test(s) || !/^\d{1,2}:\d{2}$/.test(e)) return;
      seen[n] = 1;
      slots.push({ number: n, startTime: s, endTime: e });
    });
    slots.sort(function (a, b) { return a.number - b.number; });
    return slots;
  }

  function parseWeeks(raw) {
    const set = new Set();
    String(raw == null ? '' : raw).split(/[,，;；、\s]+/).forEach(function (seg) {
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
      return [a, b];
    }
    const one = s.match(/(\d+)/);
    if (!one) return null;
    const a = parseInt(one[1], 10);
    if (a < 1 || a > 20) return null;
    return [a, a];
  }

  function normalizeCourses(list) {
    let bad = 0;
    const valid = [];
    list.forEach(function (it) {
      const name = String(it.kcmc || '').trim();
      const day = parseInt(it.xqj, 10);
      const sec = parseSections(it.jcs || it.jcor || it.jc);
      const weeks = parseWeeks(it.zcd);
      if (!name || !(day >= 1 && day <= 7) || !sec || !weeks.length) { bad++; return; }
      valid.push({
        name: name,
        position: String(it.cdmc || it.cdbh || '').trim(),
        teacher: String(it.xm || '').trim(),
        day: day,
        startSection: sec[0],
        endSection: sec[1],
        weeks: weeks
      });
    });

    // 同课同周次且节次连续 -> 合并节次
    let changed = true;
    while (changed) {
      changed = false;
      outer:
      for (let i = 0; i < valid.length; i++) {
        for (let j = i + 1; j < valid.length; j++) {
          const a = valid[i];
          const b = valid[j];
          if (a.name !== b.name || a.teacher !== b.teacher || a.position !== b.position ||
              a.day !== b.day || a.weeks.join(',') !== b.weeks.join(',')) continue;
          if (a.endSection + 1 === b.startSection) {
            a.endSection = b.endSection; valid.splice(j, 1); changed = true; break outer;
          }
          if (b.endSection + 1 === a.startSection) {
            b.endSection = a.endSection; valid.splice(i, 1); changed = true; break outer;
          }
        }
      }
    }

    // 同课同节次 -> 周次并集
    const map = {};
    const out = [];
    valid.forEach(function (c) {
      const k = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection].join('|');
      if (map[k]) {
        map[k].weeks = Array.from(new Set(map[k].weeks.concat(c.weeks))).sort(function (a, b) { return a - b; });
      } else {
        const item = Object.assign({}, c, { weeks: c.weeks.slice() });
        map[k] = item;
        out.push(item);
      }
    });
    return { courses: out, bad: bad };
  }

  async function runImportFlow() {
    const sem = await chooseSemester();
    if (!sem) { toast('已取消，未导入'); return; }

    toast('正在读取课表…');
    const kb = await fetchCourses(sem);
    const campus = pickCampus(kb.kbList);
    const slots = await fetchTimeSlots(sem, campus).catch(function () { return []; });

    const norm = normalizeCourses(kb.kbList);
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
