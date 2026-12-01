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

  const BASE = location.origin + '/jsxsd';

  // 学校提供的作息
  const TIME_SLOTS = [
    { number: 1, startTime: '08:15', endTime: '09:00' },
    { number: 2, startTime: '09:10', endTime: '09:55' },
    { number: 3, startTime: '10:20', endTime: '11:05' },
    { number: 4, startTime: '11:15', endTime: '12:00' },
    { number: 5, startTime: '14:30', endTime: '15:15' },
    { number: 6, startTime: '15:25', endTime: '16:10' },
    { number: 7, startTime: '16:20', endTime: '17:05' },
    { number: 8, startTime: '17:15', endTime: '18:00' }
  ];

  function parseWeeks(raw) {
    let s = String(raw || '');
    const onlyOdd = s.indexOf('单') >= 0;
    const onlyEven = s.indexOf('双') >= 0;
    // 去掉节次方括号、周次字样与括号，只留周次数字
    s = s.replace(/\[[^\]]*\]/g, '').replace(/[周单双]/g, '').replace(/[()（）]/g, '').replace(/\s/g, '');
    const weeks = {};
    s.split(/[,，、;；]/).forEach(function (part) {
      if (!part) return;
      const range = part.match(/^(\d+)\s*[-—~至]\s*(\d+)$/);
      if (range) {
        let a = parseInt(range[1], 10);
        let b = parseInt(range[2], 10);
        if (a > b) { const t = a; a = b; b = t; }
        for (let w = Math.max(1, a); w <= b && w <= 30; w++) {
          if (onlyOdd && w % 2 === 0) continue;
          if (onlyEven && w % 2 === 1) continue;
          weeks[w] = true;
        }
        return;
      }
      const one = part.match(/^(\d+)$/);
      if (!one) return;
      const w = parseInt(one[1], 10);
      if (w < 1 || w > 30) return;
      if (onlyOdd && w % 2 === 0) return;
      if (onlyEven && w % 2 === 1) return;
      weeks[w] = true;
    });
    return Object.keys(weeks).map(Number).sort(function (x, y) { return x - y; });
  }

  function parseSections(raw, fallback) {
    const m = String(raw || '').match(/\[([^\]]*)\]/);
    if (!m) return fallback;
    const nums = (m[1].match(/\d+/g) || []).map(Number);
    if (nums.length >= 2) return [nums[0], nums[nums.length - 1]];
    if (nums.length === 1) return [nums[0], nums[0]];
    return fallback;
  }

  function parseTimetable(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const table = doc.querySelector('#timetable');
    if (!table) throw new Error('返回页面里没有课表表格，登录可能已失效');
    const list = [];
    let bad = 0;
    Array.from(table.querySelectorAll('tr')).forEach(function (tr, ri) {
      const th = tr.querySelector('th');
      if (!th) return;
      const label = (th.textContent || '').replace(/\s+/g, ' ');
      if (label.indexOf('备注') >= 0) return;
      const fbNums = (label.match(/\((\d+)\s*,\s*(\d+)\)/) || []).slice(1).map(Number);
      const fallback = fbNums.length === 2 ? [fbNums[0], fbNums[1]] : [ri * 2 + 1, ri * 2 + 2];
      Array.from(tr.querySelectorAll('td')).forEach(function (td, di) {
        const day = di + 1;
        if (day > 7) return;
        Array.from(td.querySelectorAll('div.kbcontent')).forEach(function (div) {
          // 同一格子里的多门课用分隔线拆开
          const segs = [];
          let cur = [];
          Array.from(div.childNodes).forEach(function (n) {
            if (n.nodeType === 3 && /-{5,}/.test(n.nodeValue || '')) {
              if (cur.length) segs.push(cur);
              cur = [];
            } else cur.push(n);
          });
          if (cur.length) segs.push(cur);
          segs.forEach(function (nodes) {
            const box = doc.createElement('div');
            nodes.forEach(function (n) { box.appendChild(n.cloneNode(true)); });
            const fonts = Array.from(box.querySelectorAll('font'));
            const nameEl = fonts.find(function (f) { return !f.hasAttribute('title') && !f.hasAttribute('name'); });
            const teacherEl = box.querySelector('font[title="教师"]');
            const wkEl = box.querySelector('font[title="周次(节次)"]');
            const posEl = box.querySelector('font[title="教室"]');
            const name = nameEl ? nameEl.textContent.replace(/\s+/g, ' ').trim() : '';
            if (!name) return;
            const wtext = wkEl ? wkEl.textContent : '';
            const weeks = parseWeeks(wtext);
            const secs = parseSections(wtext, fallback);
            if (!weeks.length || !secs || secs[0] < 1 || secs[1] < secs[0] || secs[1] > 20) { bad++; return; }
            const teacher = teacherEl
              ? teacherEl.textContent.replace(/(助教|讲师|副教授|教授)?（高校）/g, '').replace(/\s+/g, ' ').trim()
              : '';
            let pos = posEl ? posEl.textContent.replace(/\s+/g, ' ').trim() : '';
            if (pos === '-') pos = '';
            list.push({
              name: name, position: pos, teacher: teacher, day: day,
              startSection: secs[0], endSection: secs[1], weeks: weeks
            });
          });
        });
      });
    });
    return { list: list, bad: bad };
  }

  function mergeCourses(src) {
    const arr = src.map(function (c) { return Object.assign({}, c, { weeks: c.weeks.slice() }); });
    let changed = true;
    while (changed) {
      changed = false;
      outer: for (let i = 0; i < arr.length; i++) {
        for (let j = i + 1; j < arr.length; j++) {
          const a = arr[i], b = arr[j];
          if (a.name !== b.name || a.teacher !== b.teacher || a.position !== b.position || a.day !== b.day) continue;
          if (JSON.stringify(a.weeks) !== JSON.stringify(b.weeks)) continue;
          if (a.endSection + 1 === b.startSection || b.endSection + 1 === a.startSection) {
            a.startSection = Math.min(a.startSection, b.startSection);
            a.endSection = Math.max(a.endSection, b.endSection);
            arr.splice(j, 1); changed = true; break outer;
          }
        }
      }
    }
    const map = new Map();
    arr.forEach(function (c) {
      const k = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection].join('\u0001');
      if (map.has(k)) {
        const e = map.get(k);
        e.weeks = Array.from(new Set(e.weeks.concat(c.weeks))).sort(function (x, y) { return x - y; });
      } else map.set(k, Object.assign({}, c, { weeks: c.weeks.slice() }));
    });
    return Array.from(map.values());
  }

  function pickSelect(doc, id) {
    const sel = doc.querySelector('#' + id) || doc.querySelector('select[name="' + id + '"]');
    if (!sel) return { opts: [], idx: 0 };
    const all = Array.prototype.slice.call(sel.querySelectorAll('option'));
    const opts = [];
    all.forEach(function (o) {
      const value = (o.value || '').trim();
      const text = (o.textContent || '').replace(/\s+/g, ' ').trim();
      if (!value || !text) return;
      opts.push({ value: value, text: text });
    });
    let idx = 0;
    for (let i = 0; i < all.length; i++) {
      if (!all[i].selected) continue;
      const v = (all[i].value || '').trim();
      for (let j = 0; j < opts.length; j++) {
        if (opts[j].value === v) { idx = j; break; }
      }
      break;
    }
    return { opts: opts, idx: idx };
  }

  async function fetchAcademicOptions() {
    const res = await fetch(BASE + '/xskb/xskb_list.do', { credentials: 'include' });
    if (!res.ok) throw new Error('课表查询页请求失败（HTTP ' + res.status + '）');
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const sem = pickSelect(doc, 'xnxq01id');
    if (!sem.opts.length) throw new Error('找不到学年学期下拉框');
    const msel = doc.querySelector('#kbjcmsid');
    let mode = '';
    if (msel && msel.options.length) {
      const chosen = Array.from(msel.options).find(function (o) { return o.selected; }) || msel.options[0];
      mode = chosen.value;
    }
    return { sem: sem, mode: mode };
  }

  async function chooseSemester() {
    const ac = await fetchAcademicOptions();
    const i = await select('选择学年学期', ac.sem.opts.map(function (o) { return o.text; }), ac.sem.idx);
    if (i === null) return null;
    const s = ac.sem.opts[i];
    if (!s) throw new Error('学年学期选择无效');
    return { value: s.value, text: s.text, mode: ac.mode };
  }

  async function fetchTimetable(sem) {
    const url = BASE + '/xskb/xskb_list.do?zc=&xnxq01id=' + encodeURIComponent(sem.value) +
      '&kbjcmsid=' + encodeURIComponent(sem.mode) + '&sfFD=1&wkbkc=1';
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) throw new Error('整学期课表请求失败（HTTP ' + res.status + '）');
    return res.text();
  }

  async function fetchCalendar() {
    const res = await fetch(BASE + '/framework/xsMainV_new.htmlx?t1=1', { credentials: 'include' });
    if (!res.ok) return null;
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const weekSel = doc.querySelector('#week');
    if (!weekSel) return null;
    const count = Array.from(weekSel.options).filter(function (o) {
      return /^\d{4}-\d{2}-\d{2}$/.test(o.value);
    }).length;
    const m = html.match(/<option\s+value=""\s*>\s*(\d{4}-\d{4}-\d{1,2})\s*<\/option>/);
    return { semester: m ? m[1] : '', totalWeeks: count };
  }

  async function runImportFlow() {
    const sem = await chooseSemester();
    if (!sem) { toast('已取消，未导入'); return; }

    toast('正在读取课表…');
    const html = await fetchTimetable(sem);
    const parsed = parseTimetable(html);
    if (!parsed.list.length) throw new Error('没有解析到任何课程（' + sem.text + '）');
    const courses = mergeCourses(parsed.list);
    if (!courses.length) throw new Error('合并后课程为空（' + sem.text + '）');

    let tip = '学期：' + sem.text + '，课程 ' + courses.length + ' 条';
    if (parsed.bad) tip += '，跳过 ' + parsed.bad + ' 条信息不全';
    tip += '，作息 ' + TIME_SLOTS.length + ' 节';
    const ok = await alert('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await save('saveImportedCourses', courses, '课程保存失败');

    const cal = await fetchCalendar().catch(function () { return null; });
    if (cal && cal.totalWeeks > 0 && cal.semester === sem.text) {
      await save('saveCourseConfig', { semesterTotalWeeks: cal.totalWeeks }, '学期配置保存失败');
    }

    await save('savePresetTimeSlots', TIME_SLOTS, '作息保存失败');

    toast('已导入 ' + courses.length + ' 条课程' +
      (parsed.bad ? '，跳过 ' + parsed.bad + ' 条异常' : '') +
      '，作息 ' + TIME_SLOTS.length + ' 节');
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
