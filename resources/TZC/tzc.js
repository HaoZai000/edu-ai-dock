// 台州学院（正方教务，N253508 学生课表）课表适配脚本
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

  const GNMKDM = 'N253508';
  const KB_URL = location.origin + '/jwglxt/kbcx/xskbcx_cxXsgrkb.html?gnmkdm=' + GNMKDM;
  const JC_URL = location.origin + '/jwglxt/kbcx/xskbcx_cxRjc.html?gnmkdm=' + GNMKDM;
  const IDX_URL = location.origin + '/jwglxt/kbcx/xskbcx_cxXskbcxIndex.html?gnmkdm=' + GNMKDM + '&layout=default';

  async function post(url, params) {
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: new URLSearchParams(params).toString()
    });
    if (!res.ok) throw new Error('接口请求失败（HTTP ' + res.status + '）');
    const text = await res.text();
    if (!text) throw new Error('接口无响应，可能登录已失效');
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new Error('接口返回非 JSON，可能登录已失效');
    }
  }

  // 课表查询页的学号下拉框
  async function fetchAcademicOptions() {
    const res = await fetch(IDX_URL, { credentials: 'include' });
    if (!res.ok) throw new Error('课表查询页请求失败（HTTP ' + res.status + '），请重新登录教务系统');
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const xn = doc.querySelector('#xnm');
    const xq = doc.querySelector('#xqm');
    if (!xn || !xq) throw new Error('页面未找到学年/学期下拉框，可能登录已失效');

    const opts = function (sel) {
      const out = [];
      sel.querySelectorAll('option').forEach(function (o) {
        const value = (o.value || '').trim();
        const text = (o.textContent || '').trim();
        if (!value || !text) return;
        out.push({ value: value, text: text, selected: o.hasAttribute('selected') });
      });
      return out;
    };
    const years = opts(xn);
    const terms = opts(xq);
    if (!years.length || !terms.length) throw new Error('未解析到学年或学期选项');

    let yi = 0;
    let ti = 0;
    years.forEach(function (o, i) { if (o.selected) yi = i; });
    terms.forEach(function (o, i) { if (o.selected) ti = i; });
    return { years: years, terms: terms, yi: yi, ti: ti };
  }

  async function fetchCourses(xnm, xqm) {
    const j = await post(KB_URL, { xnm: xnm, xqm: xqm, kzlx: 'ck', xsdm: '', kclbdm: '', kclxdm: '' });
    const list = j && Array.isArray(j.kbList) ? j.kbList : [];
    const found = (j && j.xsxx && j.xsxx.xqh_id) || (list.filter(function (x) { return x && x.xqh_id; })[0] || {}).xqh_id || '';
    return { list: list, xqhId: found };
  }

  // 作息：节次接口实时读取，不写死
  async function fetchTimeSlots(xnm, xqm, xqhId) {
    if (!xqhId) return [];
    const rows = await post(JC_URL, { xnm: xnm, xqm: xqm, xqh_id: xqhId });
    if (!Array.isArray(rows)) return [];
    const slots = [];
    rows.forEach(function (r) {
      const n = parseInt(r && r.jcmc, 10);
      const s = String((r && r.qssj) || '').slice(0, 5);
      const e = String((r && r.jssj) || '').slice(0, 5);
      if (n >= 1 && n <= 20 && /^\d{2}:\d{2}$/.test(s) && /^\d{2}:\d{2}$/.test(e)) {
        slots.push({ number: n, startTime: s, endTime: e });
      }
    });
    slots.sort(function (a, b) { return a.number - b.number; });
    return slots;
  }

  function parseSections(v) {
    const s = String(v || '');
    let m = s.match(/(\d+)\s*[-~至到]\s*(\d+)/);
    if (m) return [parseInt(m[1], 10), parseInt(m[2], 10)];
    m = s.match(/\d+/);
    if (m) return [parseInt(m[0], 10), parseInt(m[0], 10)];
    return null;
  }

  // 正方周次位掩码：第 n 周占第 (n-1) 位
  function weeksFromMask(v) {
    const n = Number(v);
    if (!isFinite(n) || n <= 0) return [];
    const out = [];
    for (let w = 1; w <= 30; w++) if ((n & (1 << (w - 1))) !== 0) out.push(w);
    return out;
  }

  function mapRaw(raw) {
    const out = [];
    raw.forEach(function (it) {
      const sec = parseSections(it.jcs || it.jc);
      // 周次只认位掩码，掩码缺失的记录在校验阶段跳过，避免猜周次
      const weeks = Array.from(new Set(weeksFromMask(it.oldzc).filter(function (w) { return w >= 1 && w <= 30; })))
        .sort(function (a, b) { return a - b; });
      out.push({
        name: String(it.kcmc || '').trim(),
        teacher: String(it.xm || '').trim(),
        position: String(it.cdmc || '').trim(),
        day: Number(it.xqj),
        startSection: sec ? sec[0] : NaN,
        endSection: sec ? sec[1] : NaN,
        weeks: weeks
      });
    });
    return out;
  }

  function normalizeCourses(list) {
    const valid = [];
    let bad = 0;
    list.forEach(function (it) {
      const day = Number(it.day);
      const s = Number(it.startSection);
      const e = Number(it.endSection);
      if (!it.name || !Number.isInteger(day) || day < 1 || day > 7 ||
          !Number.isInteger(s) || !Number.isInteger(e) ||
          s < 1 || e < s || e > 20 || !it.weeks.length) { bad++; return; }
      valid.push({
        name: it.name, teacher: it.teacher, position: it.position,
        day: day, startSection: s, endSection: e, weeks: it.weeks
      });
    });

    const baseKey = function (c) { return [c.name, c.teacher, c.position, c.day].join('\u0001'); };

    // 同一门课同周次且节次连续 → 合并节次
    let arr = valid.slice();
    let changed = true;
    while (changed) {
      changed = false;
      outer:
      for (let i = 0; i < arr.length; i++) {
        for (let j = i + 1; j < arr.length; j++) {
          const a = arr[i];
          const b = arr[j];
          if (baseKey(a) !== baseKey(b)) continue;
          if (a.weeks.join(',') !== b.weeks.join(',')) continue;
          if (a.endSection + 1 === b.startSection || b.endSection + 1 === a.startSection) {
            arr[i] = Object.assign({}, a, {
              startSection: Math.min(a.startSection, b.startSection),
              endSection: Math.max(a.endSection, b.endSection)
            });
            arr.splice(j, 1);
            changed = true;
            break outer;
          }
        }
      }
    }

    // 同一门课同节次 → 周次取并集
    const map = new Map();
    arr.forEach(function (c) {
      const k = baseKey(c) + '\u0001' + c.startSection + '-' + c.endSection;
      if (map.has(k)) {
        const m = map.get(k);
        m.weeks = Array.from(new Set(m.weeks.concat(c.weeks))).sort(function (a, b) { return a - b; });
      } else {
        map.set(k, Object.assign({}, c, { weeks: c.weeks.slice() }));
      }
    });

    const out = Array.from(map.values());
    out.sort(function (a, b) {
      return a.day - b.day || a.startSection - b.startSection || a.name.localeCompare(b.name);
    });
    return { courses: out, bad: bad };
  }

  async function runImportFlow() {
    const a = await fetchAcademicOptions();
    const yi = await select('选择学年', a.years.map(function (o) { return o.text; }), a.yi);
    if (yi === null) { toast('已取消，未导入'); return; }
    const ti = await select('选择学期', a.terms.map(function (o) { return o.text; }), a.ti);
    if (ti === null) { toast('已取消，未导入'); return; }
    const year = a.years[yi];
    const term = a.terms[ti];
    if (!year || !term) throw new Error('学年/学期选择无效');
    const label = year.text + ' 学年 ' + term.text + ' 学期';

    toast('正在读取课表…');
    const courseData = await fetchCourses(year.value, term.value);
    if (!courseData.list.length) throw new Error('该学期未查到课程（' + label + '）');

    const slots = await fetchTimeSlots(year.value, term.value, courseData.xqhId).catch(function () { return []; });
    const mapped = mapRaw(courseData.list);
    const result = normalizeCourses(mapped);
    const courses = result.courses;
    if (!courses.length) {
      throw new Error('课程解析结果为空（原始 ' + courseData.list.length + ' 条，异常 ' + result.bad + ' 条）');
    }

    let tip = '学期：' + label + '，课程 ' + courses.length + ' 门';
    if (result.bad) tip += '，跳过 ' + result.bad + ' 条信息不全';
    if (slots.length) tip += '，作息 ' + slots.length + ' 节';
    const ok = await alert('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await save('saveImportedCourses', courses, '课程');
    if (slots.length) await save('savePresetTimeSlots', slots, '作息');

    toast('已导入 ' + courses.length + ' 门课程（' + label + '）' +
      (result.bad ? '，跳过 ' + result.bad + ' 条异常' : ''));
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
