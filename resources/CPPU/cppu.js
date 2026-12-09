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

  const ORIGIN = location.origin;
  const FUNC_CODE = 'V_JWBZK_PK_XSKBZHCX';
  const FUNC_ID = 'n3VPye8LJPUucKtVB1H';
  const XNXQ_TABLE = 'JYJX.T_JYJX_JXHDJC_XNXQ';

  function postForm(path, params) {
    const body = Object.keys(params).map(function (k) {
      return encodeURIComponent(k) + '=' + encodeURIComponent(params[k] == null ? '' : String(params[k]));
    }).join('&');
    return fetch(ORIGIN + path, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: body
    }).then(function (r) {
      if (!r.ok) throw new Error('接口请求失败（HTTP ' + r.status + '）');
      return r.text();
    });
  }

  function jsonOf(text) {
    try { return JSON.parse(text); } catch (e) { return null; }
  }

  function dayNum(s) {
    const p = String(s).split('-').map(Number);
    return Date.UTC(p[0], p[1] - 1, p[2]);
  }

  function weekDay(s) {
    const d = new Date(dayNum(s)).getUTCDay();
    return d === 0 ? 7 : d;
  }

  async function fetchNowXnxq() {
    const j = jsonOf(await postForm('/je/system/getNowXnxq', { paramType: 'nowXnxq' }));
    return j && j.data && j.data.values ? j.data.values : null;
  }

  async function fetchAcademicOptions() {
    let current = null;
    try { current = await fetchNowXnxq(); } catch (e) {}
    let rows = [];
    try {
      const j = jsonOf(await postForm('/je/load', {
        tableCode: XNXQ_TABLE, limit: '-1', start: '0', page: '1', j_order: '[]'
      }));
      if (j && Array.isArray(j.rows)) rows = j.rows;
    } catch (e) {}
    const map = new Map();
    rows.forEach(function (x) { if (x && x.DM) map.set(x.DM, x); });
    if (current && current.DM) map.set(current.DM, current);
    const arr = Array.from(map.values());
    const options = arr.map(function (x) {
      return { label: x.MC || x.JC || x.DM, value: x.DM, raw: x };
    });
    let defIdx = 0;
    if (current && current.DM) {
      const i = arr.findIndex(function (x) { return x.DM === current.DM; });
      if (i >= 0) defIdx = i;
    }
    return { options: options, defIdx: defIdx };
  }

  async function chooseSemester(info) {
    if (!info.options.length) throw new Error('未找到学年学期选项，请重新登录教务系统');
    const idx = await select('选择学年学期', info.options.map(function (o) { return o.label; }), info.defIdx);
    if (idx === null) return null;
    return info.options[idx] || info.options[info.defIdx] || null;
  }

  async function fetchCourses(xnxq) {
    const q = {
      custom: [{ type: 'and', value: [{ type: '=', code: 'XNXQ_CODE', value: xnxq, cn: 'and' }] }],
      _custom_types: ['strategy']
    };
    const base = {
      funcCode: FUNC_CODE, funcId: FUNC_ID,
      columnLazy: 'true', mark: 'false', postil: '', funcEdit: 'false', coverJquery: '0',
      tableCode: FUNC_CODE, _isFunc_: 'true',
      j_query: JSON.stringify(q), j_order: '[]',
      page: '1', start: '0', limit: '1000'
    };
    let j = jsonOf(await postForm('/je/load', base));
    if (!j || !Array.isArray(j.rows) || !j.rows.length) {
      const alt = Object.assign({}, base);
      delete alt.funcId;
      j = jsonOf(await postForm('/je/load', alt));
    }
    return j && Array.isArray(j.rows) ? j.rows : [];
  }

  function normalizeCourses(list, ctx) {
    let bad = 0;
    const baseT = ctx.startDate ? dayNum(ctx.startDate) : null;
    const items = [];
    (Array.isArray(list) ? list : []).forEach(function (row) {
      if (!row) { bad++; return; }
      const name = String(row.KCMC || '').trim();
      const teacher = String(row.JS || '').trim();
      const position = String(row.DDMC || '').trim();
      const skrq = String(row.SKRQ || '');
      const jc = parseInt(row.JC, 10);
      if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(skrq) || !(jc >= 1 && jc <= 10)) { bad++; return; }
      const day = weekDay(skrq);
      const startSection = (jc - 1) * 2 + 1;
      const endSection = jc * 2;
      let week = 0;
      if (baseT !== null) week = Math.floor((dayNum(skrq) - baseT) / 604800000) + 1;
      else week = parseInt(row.KX, 10) || 0;
      if (!(day >= 1 && day <= 7) || !(week >= 1 && week <= 30) ||
          (ctx.totalWeeks && week > ctx.totalWeeks + 1)) { bad++; return; }
      items.push({
        name: name, teacher: teacher, position: position, day: day,
        startSection: startSection, endSection: endSection, weeks: [week]
      });
    });

    // 同课同周次且节次连续 -> 合并节次
    const stage1 = [];
    const g1 = new Map();
    items.forEach(function (it) {
      const k = [it.name, it.teacher, it.position, it.day].join('|');
      if (!g1.has(k)) g1.set(k, []);
      g1.get(k).push(it);
    });
    g1.forEach(function (group) {
      const byWeek = new Map();
      group.forEach(function (it) {
        it.weeks.forEach(function (w) {
          if (!byWeek.has(w)) byWeek.set(w, []);
          byWeek.get(w).push([it.startSection, it.endSection]);
        });
      });
      byWeek.forEach(function (secs, w) {
        secs.sort(function (a, b) { return a[0] - b[0]; });
        const merged = [];
        secs.forEach(function (s) {
          const last = merged[merged.length - 1];
          if (last && s[0] <= last[1] + 1) last[1] = Math.max(last[1], s[1]);
          else merged.push([s[0], s[1]]);
        });
        merged.forEach(function (m) {
          stage1.push({
            name: group[0].name, teacher: group[0].teacher,
            position: group[0].position, day: group[0].day,
            startSection: m[0], endSection: m[1], weeks: [w]
          });
        });
      });
    });

    // 同课同节次 -> 周次取并集
    const finalMap = new Map();
    stage1.forEach(function (it) {
      const k = [it.name, it.teacher, it.position, it.day, it.startSection, it.endSection].join('|');
      if (!finalMap.has(k)) finalMap.set(k, {
        name: it.name, teacher: it.teacher, position: it.position, day: it.day,
        startSection: it.startSection, endSection: it.endSection, weeks: []
      });
      const f = finalMap.get(k);
      it.weeks.forEach(function (w) { if (f.weeks.indexOf(w) < 0) f.weeks.push(w); });
    });
    const courses = Array.from(finalMap.values()).map(function (c) {
      c.weeks.sort(function (a, b) { return a - b; });
      return c;
    });
    return { courses: courses, bad: bad };
  }

  const SLOTS = [
    { number: 1, startTime: '08:10', endTime: '09:00' },
    { number: 2, startTime: '09:00', endTime: '09:50' },
    { number: 3, startTime: '10:10', endTime: '11:00' },
    { number: 4, startTime: '11:00', endTime: '11:50' },
    { number: 5, startTime: '14:00', endTime: '14:50' },
    { number: 6, startTime: '14:50', endTime: '15:40' },
    { number: 7, startTime: '16:00', endTime: '16:50' },
    { number: 8, startTime: '16:50', endTime: '17:40' },
    { number: 9, startTime: '18:30', endTime: '19:20' },
    { number: 10, startTime: '19:20', endTime: '20:10' }
  ];

  async function runImportFlow() {
    const info = await fetchAcademicOptions();
    const sem = await chooseSemester(info);
    if (!sem) { toast('已取消，未导入'); return; }

    toast('正在读取课表…');
    const kbPromise = fetchCourses(sem.value).catch(function () { return []; });
    const nowPromise = fetchNowXnxq().catch(function () { return null; });
    const pair = await Promise.all([kbPromise, nowPromise]);
    const rows = pair[0];
    const now = pair[1];
    if (!rows.length) throw new Error('未取到课表明细（' + sem.label + '）');

    const raw = sem.raw || {};
    const startDate = raw.JXZQSRQ || (now && now.JXZQSRQ) || '';
    const totalWeeks = parseInt(raw.JXZS || (now && now.JXZS), 10) || 0;
    const result = normalizeCourses(rows, { startDate: startDate, totalWeeks: totalWeeks });
    if (!result.courses.length) {
      throw new Error('课程解析结果为空（原始 ' + rows.length + ' 条，异常 ' + result.bad + ' 条）');
    }

    let tip = '学期：' + sem.label + '，课程 ' + result.courses.length + ' 条';
    if (result.bad) tip += '，跳过 ' + result.bad + ' 条';
    if (SLOTS.length) tip += '，作息 ' + SLOTS.length + ' 节';
    const ok = await alert('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await save('saveImportedCourses', result.courses, '课程保存失败');

    const cfg = {};
    if (startDate) cfg.semesterStartDate = startDate;
    if (totalWeeks) cfg.semesterTotalWeeks = totalWeeks;
    cfg.defaultClassDuration = 50;
    await save('saveCourseConfig', cfg, '课程配置保存失败');
    await save('savePresetTimeSlots', SLOTS, '作息保存失败');

    toast('已导入 ' + result.courses.length + ' 门课程' + (result.bad ? '，跳过 ' + result.bad + ' 条异常' : ''));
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
