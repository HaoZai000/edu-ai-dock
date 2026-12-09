// 湖南高速铁路职业技术学院（强智 jsxsd）课表适配脚本
(async function main() {
  // 先等待拾光桥就绪，再调用异步方法
  const BP = await (typeof shiguangBridgePromise !== 'undefined' ? shiguangBridgePromise : null);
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

  // 只有一个选项时直接采用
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

  async function saveCourses(courses) {
    if (!BP || typeof BP.saveImportedCourses !== 'function') throw new Error('桥未就绪，请重试');
    const ok = await BP.saveImportedCourses(JSON.stringify(courses));
    if (ok === false || ok === 'false' || ok === null) throw new Error('课程保存失败');
  }

  async function saveConfig(cfg) {
    if (!BP || typeof BP.saveCourseConfig !== 'function') throw new Error('桥未就绪，请重试');
    const ok = await BP.saveCourseConfig(JSON.stringify(cfg));
    if (ok === false || ok === 'false' || ok === null) throw new Error('课表配置保存失败');
  }

  async function saveSlots(slots) {
    if (!BP || typeof BP.savePresetTimeSlots !== 'function') throw new Error('桥未就绪，请重试');
    const ok = await BP.savePresetTimeSlots(JSON.stringify(slots));
    if (ok === false || ok === 'false' || ok === null) throw new Error('作息保存失败');
  }

  function finish() {
    if (BD && typeof BD.notifyTaskCompletion === 'function') {
      try { BD.notifyTaskCompletion(); } catch (e) {}
    }
  }

  const ORIGIN = location.origin;
  const KB_URL = ORIGIN + '/jsxsd/xskb/xskb_list.do';
  const MAIN_URL = ORIGIN + '/jsxsd/framework/xsMain_new.htmlx?t1=1&jumpUrl=/jskb/jskb_list.do';

  // 草稿内置作息
  const TIME_SLOTS = [
    { number: 1, startTime: '08:20', endTime: '09:05' },
    { number: 2, startTime: '09:15', endTime: '10:00' },
    { number: 3, startTime: '10:20', endTime: '11:05' },
    { number: 4, startTime: '11:05', endTime: '11:50' },
    { number: 5, startTime: '14:20', endTime: '15:05' },
    { number: 6, startTime: '15:15', endTime: '16:00' },
    { number: 7, startTime: '16:10', endTime: '16:45' },
    { number: 8, startTime: '16:45', endTime: '17:30' }
  ];

  function toDoc(html) {
    return new DOMParser().parseFromString(html, 'text/html');
  }

  async function fetchText(url, opts) {
    const res = await fetch(url, Object.assign({ credentials: 'same-origin' }, opts || {}));
    if (!res.ok) throw new Error('页面读取失败（HTTP ' + res.status + '）');
    return await res.text();
  }

  function parseWeeks(raw) {
    if (!raw) return [];
    let s = String(raw).replace(/\s/g, '').replace(/（/g, '(').replace(/）/g, ')');
    let only = 0;
    if (/单/.test(s)) only = 1;
    else if (/双/.test(s)) only = 2;
    s = s.replace(/\[.*$/, '');
    s = s.replace(/\([^)]*\)/g, '').replace(/[周第]/g, '');
    const set = new Set();
    s.split(/[,，]/).forEach(function (part) {
      if (!part) return;
      const r = part.match(/^(\d{1,2})-(\d{1,2})$/);
      if (r) {
        for (let i = +r[1]; i <= +r[2]; i++) set.add(i);
      } else {
        const o = part.match(/^(\d{1,2})$/);
        if (o) set.add(+o[1]);
      }
    });
    let arr = Array.from(set).filter(function (w) { return w >= 1 && w <= 30; })
      .sort(function (a, b) { return a - b; });
    if (only === 1) arr = arr.filter(function (w) { return w % 2 === 1; });
    if (only === 2) arr = arr.filter(function (w) { return w % 2 === 0; });
    return arr;
  }

  function parseSectionRange(raw, rs, re) {
    if (raw) {
      const m = String(raw).match(/\[(\d{1,2})-(\d{1,2})节\]/);
      if (m) {
        const a = +m[1];
        const b = +m[2];
        if (a >= 1 && b >= a && b <= 20) return { startSection: a, endSection: b };
      }
    }
    if (rs >= 1 && re >= rs && re <= 20) return { startSection: rs, endSection: re };
    return null;
  }

  function parseCourses(doc) {
    const table = doc.querySelector('#timetable');
    const list = [];
    let skipped = 0;
    if (!table) return { list: list, skipped: skipped };

    Array.from(table.querySelectorAll('tr')).forEach(function (row) {
      const th = row.querySelector('th');
      if (!th) return;
      const m = (th.textContent || '').replace(/\s+/g, ' ').match(/(\d{1,2})\s*,\s*(\d{1,2})\s*小节/);
      if (!m) return;
      const rowStart = +m[1];
      const rowEnd = +m[2];

      Array.from(row.querySelectorAll('td')).forEach(function (td, i) {
        const day = i + 1;
        if (day > 7) return;
        let segments = [];
        Array.from(td.querySelectorAll('div')).forEach(function (d) {
          if (String(d.className || '').split(/\s+/).indexOf('kbcontent') > -1) {
            d.innerHTML.split(/-{8,}/).forEach(function (s) { segments.push(s); });
          }
        });
        if (!segments.length) {
          const s = td.querySelector('div.kbcontent1');
          if (s) segments = s.innerHTML.split(/-{8,}/);
        }

        segments.forEach(function (segHtml) {
          const el = doc.createElement('div');
          el.innerHTML = segHtml;
          let name = '';
          Array.from(el.childNodes).forEach(function (node) {
            if (name) return;
            if (node.nodeType === 3 && node.textContent.trim()) {
              name = node.textContent.trim();
            } else if (node.nodeType === 1 && node.tagName !== 'FONT' && node.textContent.trim()) {
              name = node.textContent.trim();
            }
          });
          if (!name) return;

          let teacher = '';
          let position = '';
          let weeksRaw = '';
          Array.from(el.querySelectorAll('font')).forEach(function (f) {
            const title = f.getAttribute('title') || '';
            const txt = (f.textContent || '').trim();
            if (title === '教师') teacher = txt;
            else if (title.indexOf('周次') > -1) weeksRaw = txt;
            else if (title === '教室') position = txt;
          });

          const weeks = parseWeeks(weeksRaw);
          const sec = parseSectionRange(weeksRaw, rowStart, rowEnd);
          if (!weeks.length || !sec) { skipped++; return; }
          list.push({
            name: name, teacher: teacher, position: position,
            day: day, startSection: sec.startSection, endSection: sec.endSection, weeks: weeks
          });
        });
      });
    });
    return { list: list, skipped: skipped };
  }

  function normalizeCourses(rawList) {
    const map = new Map();
    let skipped = 0;
    rawList.forEach(function (c) {
      if (!c.name || !(c.day >= 1 && c.day <= 7) ||
          !(c.startSection >= 1 && c.endSection >= c.startSection && c.endSection <= 20) ||
          !c.weeks.length) {
        skipped++;
        return;
      }
      const k = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection].join('|');
      if (!map.has(k)) {
        map.set(k, {
          name: c.name, teacher: c.teacher, position: c.position,
          day: c.day, startSection: c.startSection, endSection: c.endSection, weeks: new Set(c.weeks)
        });
      } else {
        const e = map.get(k);
        c.weeks.forEach(function (w) { e.weeks.add(w); });
      }
    });

    const flat = Array.from(map.values()).map(function (c) {
      return {
        name: c.name, teacher: c.teacher, position: c.position,
        day: c.day, startSection: c.startSection, endSection: c.endSection,
        weeks: Array.from(c.weeks).sort(function (a, b) { return a - b; })
      };
    });

    // 同一课程相邻节次合并
    const groups = new Map();
    flat.forEach(function (c) {
      const gk = [c.name, c.teacher, c.position, c.day, c.weeks.join(',')].join('|');
      if (!groups.has(gk)) groups.set(gk, []);
      groups.get(gk).push(c);
    });
    const merged = [];
    groups.forEach(function (g) {
      g.sort(function (a, b) { return a.startSection - b.startSection; });
      let cur = null;
      g.forEach(function (c) {
        if (cur && c.startSection === cur.endSection + 1) {
          cur.endSection = c.endSection;
        } else {
          if (cur) merged.push(cur);
          cur = {
            name: c.name, teacher: c.teacher, position: c.position,
            day: c.day, startSection: c.startSection, endSection: c.endSection, weeks: c.weeks.slice()
          };
        }
      });
      if (cur) merged.push(cur);
    });
    merged.sort(function (a, b) { return a.day - b.day || a.startSection - b.startSection; });
    return { list: merged, skipped: skipped };
  }

  async function fetchCalendar() {
    try {
      const doc = toDoc(await fetchText(MAIN_URL));
      const sel = doc.querySelector('select[name="week"]');
      if (!sel) return null;
      const dates = Array.from(sel.options)
        .map(function (o) { return (o.value || '').trim(); })
        .filter(function (v) { return /^\d{4}-\d{2}-\d{2}$/.test(v); });
      if (!dates.length) return null;
      const d = new Date(dates[0] + 'T00:00:00');
      if (isNaN(d.getTime())) return null;
      d.setDate(d.getDate() + 1);
      const pad = function (n) { return String(n).padStart(2, '0'); };
      return {
        semesterStartDate: d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()),
        semesterTotalWeeks: dates.length
      };
    } catch (e) {
      return null;
    }
  }

  async function runImportFlow() {
    const firstDoc = toDoc(await fetchText(KB_URL));
    const sel = firstDoc.querySelector('#xnxq01id');
    if (!sel) throw new Error('未找到学期下拉框，请确认已登录教务系统');

    const selectedValue = sel.options[sel.selectedIndex]
      ? (sel.options[sel.selectedIndex].value || '').trim() : '';
    const terms = [];
    let def = 0;
    Array.from(sel.querySelectorAll('option')).forEach(function (o) {
      const v = (o.value || '').trim();
      if (!v) return;
      terms.push({ value: v, label: (o.textContent || '').trim() || v });
      if (v === selectedValue) def = terms.length - 1;
    });
    if (!terms.length) throw new Error('学期选项为空');

    const ti = await select('选择学期', terms.map(function (t) { return t.label; }), def);
    if (ti === null) { toast('已取消，未导入'); return; }
    const term = terms[ti];
    if (!term) throw new Error('学期选择无效');

    const msSel = firstDoc.querySelector('#kbjcmsid');
    const kbjcmsid = msSel && msSel.options.length
      ? (msSel.options[Math.max(0, msSel.selectedIndex)].value || '') : '';

    toast('正在读取课表…');
    const body = new URLSearchParams({
      xnxq01id: term.value,
      zc: '',
      demo: '',
      kbjcmsid: kbjcmsid,
      sfFD: '1',
      wkbkc: '1'
    });
    let html = await fetchText(KB_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: body.toString()
    });
    let doc = toDoc(html);

    const sel2 = doc.querySelector('#xnxq01id');
    const gotSem = sel2 && sel2.options[sel2.selectedIndex]
      ? (sel2.options[sel2.selectedIndex].value || '').trim() : '';
    if (gotSem !== term.value) {
      html = await fetchText(KB_URL + '?xnxq01id=' + encodeURIComponent(term.value) +
        '&zc=&kbjcmsid=' + encodeURIComponent(kbjcmsid));
      doc = toDoc(html);
    }

    const calendar = await fetchCalendar();
    const parsed = parseCourses(doc);
    const normalized = normalizeCourses(parsed.list);
    const courses = normalized.list;
    if (!courses.length) throw new Error('未解析到课程（' + term.label + '）');

    const skipped = parsed.skipped + normalized.skipped;
    const tip = '学期：' + term.label + '，课程 ' + courses.length + ' 门，跳过 ' +
      skipped + ' 条信息不全，作息 ' + TIME_SLOTS.length + ' 节';
    const ok = await alert('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await saveCourses(courses);

    const cfg = { defaultClassDuration: 45, defaultBreakDuration: 10 };
    if (calendar && calendar.semesterStartDate) cfg.semesterStartDate = calendar.semesterStartDate;
    if (calendar && calendar.semesterTotalWeeks) cfg.semesterTotalWeeks = calendar.semesterTotalWeeks;
    await saveConfig(cfg);
    await saveSlots(TIME_SLOTS);

    toast('已导入 ' + courses.length + ' 门课程' + (skipped ? '，跳过 ' + skipped + ' 条异常' : ''));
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
