// 上海海事大学教务系统（EAMS）整学期课表适配器
(async function main() {
  const BASE = location.origin + '/shmtu';
  const BP = typeof shiguangBridgePromise !== 'undefined' ? shiguangBridgePromise : null;

  function toast(msg) {
    const b = typeof shiguangBridge !== 'undefined' ? shiguangBridge : null;
    if (b && typeof b.showToast === 'function') {
      try { b.showToast(msg); } catch (e) {}
      return;
    }
    if (BP && typeof BP.showToast === 'function') {
      try { BP.showToast(msg); } catch (e) {}
    }
  }

  async function alert(title, content, confirmText) {
    if (!BP || typeof BP.showAlert !== 'function') return true;
    return (await BP.showAlert(title, content, confirmText || '确定')) !== false;
  }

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

  async function saveOk(name, payload) {
    if (!BP || typeof BP[name] !== 'function') throw new Error('桥未就绪，请重试');
    const r = await BP[name](payload);
    return !(r === false || r === 'false' || r === null);
  }

  async function notifyTaskCompletion() {
    const b = typeof shiguangBridge !== 'undefined' ? shiguangBridge : null;
    if (b && typeof b.notifyTaskCompletion === 'function') {
      try { b.notifyTaskCompletion(); } catch (e) {}
      return;
    }
    if (BP && typeof BP.notifyTaskCompletion === 'function') {
      try { await BP.notifyTaskCompletion(); } catch (e) {}
    }
  }

  // 找一个能带上教务会话的 fetch 上下文
  async function resolveFetcher() {
    const cands = [];
    try { if (window.top && window.top.fetch) cands.push(window.top.fetch.bind(window.top)); } catch (e) {}
    try { if (window.parent && window.parent !== window && window.parent.fetch) cands.push(window.parent.fetch.bind(window.parent)); } catch (e) {}
    cands.push(function (u, o) { return fetch(u, o); });
    for (let i = 0; i < cands.length; i++) {
      try {
        const res = await cands[i](BASE + '/courseTableForStd.action', { credentials: 'include', cache: 'no-store' });
        const t = await res.text();
        if (/courseTableForm|addInput\(form\s*,\s*["']ids["']/.test(t)) return { fn: cands[i], pageHtml: t };
      } catch (e) {}
    }
    return null;
  }

  function makeNet(fn) {
    function postForm(url, params) {
      const body = Object.keys(params).map(function (k) {
        return encodeURIComponent(k) + '=' + encodeURIComponent(params[k] == null ? '' : params[k]);
      }).join('&');
      return fn(url, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: body
      }).then(function (res) {
        if (!res.ok) throw new Error('请求失败 HTTP ' + res.status + ' ' + url);
        return res.text();
      });
    }
    return { postForm: postForm };
  }

  function cleanName(n) {
    if (!n) return '';
    return String(n).replace(/[\(（][A-Za-z0-9]+\.[A-Za-z0-9]+[\)）]\s*$/, '').trim();
  }

  function parseSlots(html) {
    const slots = [];
    const re = /第[一二三四五六七八九十]+节[\s\S]{0,40}?(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/g;
    let m;
    while ((m = re.exec(html))) {
      const n = slots.length + 1;
      if (n > 20) break;
      const pad = function (t) { const p = t.split(':'); return ('0' + p[0]).slice(-2) + ':' + p[1]; };
      slots.push({ number: n, startTime: pad(m[1]), endTime: pad(m[2]) });
    }
    return slots;
  }

  // 解析整学期课表：marshalTable 给出周次偏移，TaskActivity 给出课程与周次位图
  function parseTable(html) {
    const mm = html.match(/marshalTable\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)\)/);
    const from = mm ? parseInt(mm[1], 10) : 2;
    const startWeek = mm ? parseInt(mm[2], 10) : 1;
    const totalWeeks = mm ? parseInt(mm[3], 10) : 0;

    const raw = [];
    const re = /new TaskActivity\("([^"]*)","([^"]*)","([^"]*)","([^"]*)","([^"]*)","([^"]*)","([01]+)"|index\s*=\s*(\d+)\*unitCount\+(\d+)/g;
    let m, cur = null;
    while ((m = re.exec(html))) {
      if (m[7] !== undefined) {
        const name = cleanName(m[4]);
        const teacher = (m[2] || '').trim();
        const position = (m[6] || '').trim();
        const bitmap = m[7];
        const weeks = [];
        for (let i = 0; i < bitmap.length && i < 60; i++) {
          if (bitmap[i] !== '1') continue;
          const w = i - from + 2;
          if (w >= 1 && w <= 30 && w >= startWeek && (!totalWeeks || w <= totalWeeks)) weeks.push(w);
        }
        cur = { name: name, teacher: teacher, position: position, weeks: weeks, idx: [] };
        raw.push(cur);
      } else if (m[8] !== undefined && cur) {
        cur.idx.push({ d: parseInt(m[8], 10), s: parseInt(m[9], 10) });
      }
    }
    return { list: raw, slots: parseSlots(html), totalWeeks: totalWeeks, rawCount: raw.length };
  }

  function normalizeCourses(list) {
    const slots = [];
    let bad = 0;
    list.forEach(function (a) {
      if (!a.name || !a.weeks.length) { bad++; return; }
      const byDay = {};
      a.idx.forEach(function (o) { (byDay[o.d] = byDay[o.d] || []).push(o.s); });
      Object.keys(byDay).forEach(function (dk) {
        const day = parseInt(dk, 10) + 1;
        const nums = Array.from(new Set(byDay[dk])).sort(function (x, y) { return x - y; });
        let start = nums[0], prev = nums[0];
        for (let k = 0; k <= nums.length; k++) {
          if (k < nums.length && nums[k] === prev + 1) { prev = nums[k]; continue; }
          const startSection = start + 1;
          const endSection = prev + 1;
          if (day >= 1 && day <= 7 && startSection >= 1 && endSection <= 20 && endSection >= startSection) {
            slots.push({
              name: a.name, position: a.position, teacher: a.teacher, day: day,
              startSection: startSection, endSection: endSection, weeks: a.weeks.slice()
            });
          } else {
            bad++;
          }
          if (k < nums.length) { start = nums[k]; prev = nums[k]; }
        }
      });
    });

    // 相同课程、星期、节次合并周次
    const map = new Map();
    slots.forEach(function (c) {
      const key = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection].join('|');
      if (!map.has(key)) map.set(key, { c: c, weeks: new Set(c.weeks) });
      else c.weeks.forEach(function (w) { map.get(key).weeks.add(w); });
    });
    const courses = [];
    map.forEach(function (v) {
      courses.push({
        name: v.c.name, position: v.c.position, teacher: v.c.teacher, day: v.c.day,
        startSection: v.c.startSection, endSection: v.c.endSection,
        weeks: Array.from(v.weeks).sort(function (a, b) { return a - b; })
      });
    });
    courses.sort(function (a, b) {
      return a.day - b.day || a.startSection - b.startSection || a.name.localeCompare(b.name);
    });
    return { courses: courses, bad: bad };
  }

  async function fetchAcademicOptions(net, pageHtml) {
    const idM = pageHtml.match(/addInput\(form\s*,\s*["']ids["']\s*,\s*["'](\d+)["']\s*\)/);
    if (!idM) throw new Error('未能从课表页解析出学生 ids 参数，请确认已登录教务系统');
    const semIdM = pageHtml.match(/semesterCalendar\(\{[^}]*?value\s*:\s*"(\d+)"/);
    const currentSemesterId = semIdM ? semIdM[1] : '';

    const semTxt = await net.postForm(BASE + '/dataQuery.action', { dataType: 'semesterCalendar', empty: 'false' });
    const semesters = [];
    const re = /\{id:(\d+),schoolYear:"([^"]*)",name:"([^"]*)"\}/g;
    let m;
    while ((m = re.exec(semTxt))) {
      semesters.push({ id: m[1], label: m[2] + ' 学年 第' + m[3] + '学期' });
    }
    if (!semesters.length) throw new Error('未取到学年学期列表，请重新登录教务系统');
    let def = 0;
    for (let i = 0; i < semesters.length; i++) {
      if (semesters[i].id === currentSemesterId) { def = i; break; }
    }
    return { ids: idM[1], sems: semesters, def: def };
  }

  async function onlineCourses(net, pageHtml) {
    const meta = await fetchAcademicOptions(net, pageHtml);
    const idx = await select('选择学年学期', meta.sems.map(function (s) { return s.label; }), meta.def);
    if (idx === null) return null;
    const sem = meta.sems[idx];

    const html = await net.postForm(BASE + '/courseTableForStd!courseTable.action', {
      ignoreHead: '1', 'setting.kind': 'std', startWeek: '1', 'semester.id': sem.id, ids: meta.ids
    });
    if (!/new TaskActivity/.test(html)) throw new Error('该学期未返回排课数据（可能未选课或未开放）');
    const parsed = parseTable(html);
    const normalized = normalizeCourses(parsed.list);
    let totalWeeks = parsed.totalWeeks;
    normalized.courses.forEach(function (c) {
      c.weeks.forEach(function (w) { if (w > totalWeeks) totalWeeks = w; });
    });
    if (totalWeeks > 30) totalWeeks = 30;
    return {
      courses: normalized.courses, bad: normalized.bad, slots: parsed.slots,
      totalWeeks: totalWeeks, label: sem.label
    };
  }

  async function runImportFlow() {
    const fetcher = await resolveFetcher();
    if (!fetcher) throw new Error('脚本沙箱无法携带教务会话访问课表接口，请确认已登录教务系统后重试');

    toast('正在读取课表…');
    const net = makeNet(fetcher.fn);
    const result = await onlineCourses(net, fetcher.pageHtml);
    if (!result) { toast('已取消，未导入'); return; }
    if (!result.courses.length) throw new Error('未解析到有效课程，请确认该学期已排课');

    let tip = '学期：' + result.label + '\n课程：' + result.courses.length + ' 条';
    if (result.bad) tip += '\n跳过：' + result.bad + ' 条信息不全的记录';
    if (result.totalWeeks > 0) tip += '\n教学周：' + result.totalWeeks + ' 周';
    const ok = await alert('确认导入', tip + '\n是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    const saved = await saveOk('saveImportedCourses', JSON.stringify(result.courses));
    if (!saved) throw new Error('课程保存失败');

    let configFailed = false;
    if (result.totalWeeks > 0) {
      try {
        configFailed = !(await saveOk('saveCourseConfig', JSON.stringify({ semesterTotalWeeks: result.totalWeeks })));
      } catch (e) { configFailed = true; }
    }

    let slotsFailed = false;
    if (result.slots.length) {
      try {
        slotsFailed = !(await saveOk('savePresetTimeSlots', JSON.stringify(result.slots)));
      } catch (e) { slotsFailed = true; }
    }

    await notifyTaskCompletion();
    toast('已导入 ' + result.courses.length + ' 条课程' +
      (result.bad ? '，跳过 ' + result.bad + ' 条异常' : '') +
      (configFailed ? '（教学周未保存）' : '') +
      (slotsFailed ? '（作息未保存）' : ''));
  }

  try {
    await runImportFlow();
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    await alert('导入失败', msg, '知道了');
    toast('导入失败：' + msg);
  }
})();
