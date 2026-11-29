// 佛山大学（100.fosu.edu.cn 强智教务）课表适配脚本
(async () => {
  const bp = window.shiguangBridgePromise;
  const bd = window.shiguangBridge;
  if (!bp || typeof bp.saveImportedCourses !== 'function') {
    throw new Error('拾光桥未就绪，请重试');
  }

  const toast = (msg) => {
    if (bd && typeof bd.showToast === 'function') {
      try { bd.showToast(msg); } catch (_) {}
    }
  };

  const LIST_URL = '/xskb/xskb_list.do';
  const SECTION_TIMES = [
    [1, '08:00', '08:40'], [2, '08:45', '09:25'], [3, '09:40', '10:20'], [4, '10:25', '11:05'],
    [5, '11:10', '11:50'], [6, '13:30', '14:10'], [7, '14:15', '14:55'], [8, '15:10', '15:50'],
    [9, '15:55', '16:35'], [10, '16:40', '17:20'], [11, '18:30', '19:10'], [12, '19:15', '19:55'],
    [13, '20:05', '20:45'], [14, '20:50', '21:30']
  ];
  const BIG_FALLBACK = { 1: [1, 2], 2: [3, 4], 3: [6, 7], 4: [8, 10], 5: [11, 12], 6: [13, 13] };

  const strip = (html) => String(html)
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();

  function parseWeeks(text) {
    let s = String(text || '').replace(/[（(]周[)）]/g, '').replace(/周/g, '').trim();
    const oddOnly = /单/.test(s);
    const evenOnly = /双/.test(s);
    s = s.replace(/[单双]/g, '');
    const set = new Set();
    s.split(/[,，、;；\s]+/).filter(Boolean).forEach((p) => {
      const m = p.match(/^(\d+)\s*[-~至]\s*(\d+)$/);
      if (m) {
        for (let w = parseInt(m[1], 10); w <= parseInt(m[2], 10); w++) set.add(w);
      } else {
        const n = parseInt(p, 10);
        if (!isNaN(n)) set.add(n);
      }
    });
    let arr = Array.from(set).filter((w) => w > 0 && w <= 60).sort((a, b) => a - b);
    if (oddOnly) arr = arr.filter((w) => w % 2 === 1);
    if (evenOnly) arr = arr.filter((w) => w % 2 === 0);
    return arr;
  }

  function parseSections(text) {
    const m = String(text || '').match(/\[([0-9\s,\-]+)\]节?/);
    if (!m) return null;
    const nums = m[1].split(/[,\-]/).map((x) => parseInt(x.trim(), 10)).filter((n) => !isNaN(n));
    if (!nums.length) return null;
    return [Math.min(...nums), Math.max(...nums)];
  }

  function parseCell(html, day, big) {
    const out = [];
    let name = '';
    let teacher = '';
    let weeks = null;
    String(html).split(/<br\s*\/?>/i).forEach((raw) => {
      const text = strip(raw);
      if (!text || /^[-—－]{3,}$/.test(text) || /^备注/.test(text)) return;
      const tm = raw.match(/title=['"]([^'"]*)['"]/);
      const title = tm ? tm[1] : '';
      if (title === '老师') { teacher = text; return; }
      if (title.indexOf('周次') >= 0) { weeks = parseWeeks(text); return; }
      if (title === '教室') {
        const secs = parseSections(text);
        const position = text.replace(/\[[^\]]*\]节?$/, '').trim();
        if (name && weeks && weeks.length) {
          const fb = BIG_FALLBACK[big] || [1, 2];
          out.push({
            name,
            teacher,
            position,
            day,
            startSection: secs ? secs[0] : fb[0],
            endSection: secs ? secs[1] : fb[1],
            weeks: weeks.slice()
          });
        }
        name = ''; teacher = ''; weeks = null;
        return;
      }
      if (!name) name = text;
    });
    return out;
  }

  function parseTable(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const table = doc.querySelector('#kbtable');
    if (!table) throw new Error('未找到课表表格 #kbtable，请确认已登录教务系统');
    const bigNames = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6 };
    const records = [];
    Array.from(table.querySelectorAll('tr')).forEach((row) => {
      const th = row.querySelector('th');
      if (!th) return;
      const m = strip(th.innerHTML).match(/第([一二三四五六])大节/);
      if (!m) return;
      const big = bigNames[m[1]];
      Array.from(row.querySelectorAll('td')).forEach((cell, i) => {
        const day = i + 1;
        if (day > 7) return;
        Array.from(cell.querySelectorAll('div.kbcontent')).forEach((div) => {
          records.push(...parseCell(div.innerHTML, day, big));
        });
      });
    });
    return records;
  }

  function mergeRecords(list) {
    const map = new Map();
    list.forEach((c) => {
      const key = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection].join('|');
      if (!map.has(key)) {
        map.set(key, {
          name: c.name, teacher: c.teacher, position: c.position,
          day: c.day, startSection: c.startSection, endSection: c.endSection, weeks: []
        });
      }
      const t = map.get(key);
      c.weeks.forEach((w) => { if (t.weeks.indexOf(w) === -1) t.weeks.push(w); });
    });
    return Array.from(map.values())
      .map((c) => ({
        name: c.name, teacher: c.teacher, position: c.position,
        day: c.day, startSection: c.startSection, endSection: c.endSection,
        weeks: c.weeks.sort((a, b) => a - b)
      }))
      .filter((c) => c.weeks.length);
  }

  async function fetchList(value) {
    const body = 'xnxq01id=' + encodeURIComponent(value || '') + '&zc=&demo=&sfFD=1&sfBZ=1';
    const res = await fetch(LIST_URL, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body
    });
    if (!res.ok) throw new Error('课表接口返回 HTTP ' + res.status);
    return await res.text();
  }

  function resolveIndex(pick, opts, defIdx) {
    if (typeof pick === 'number' && pick >= 0 && pick < opts.length) return pick;
    if (typeof pick === 'string') {
      const t = pick.trim();
      const i = opts.findIndex((o) => o.label === t || o.value === t);
      if (i >= 0) return i;
      const n = parseInt(t, 10);
      if (!isNaN(n) && n >= 0 && n < opts.length) return n;
    }
    if (pick && typeof pick === 'object') {
      if (typeof pick.index === 'number' && pick.index >= 0 && pick.index < opts.length) return pick.index;
      if (typeof pick.selectedIndex === 'number' && pick.selectedIndex >= 0 && pick.selectedIndex < opts.length) return pick.selectedIndex;
      if (pick.value !== undefined) return resolveIndex(pick.value, opts, defIdx);
      if (pick.label !== undefined) return resolveIndex(pick.label, opts, defIdx);
    }
    return defIdx;
  }

  try {
    let opts = [];
    let defIdx = 0;
    const liveSel = document.querySelector('#xnxq01id');
    if (liveSel && liveSel.options && liveSel.options.length) {
      opts = Array.from(liveSel.options).map((o) => ({ label: (o.textContent || '').trim(), value: o.value }));
      defIdx = liveSel.selectedIndex >= 0 ? liveSel.selectedIndex : 0;
    } else {
      const html0 = await fetchList('');
      const doc0 = new DOMParser().parseFromString(html0, 'text/html');
      const sel0 = doc0.querySelector('#xnxq01id');
      if (sel0 && sel0.options && sel0.options.length) {
        opts = Array.from(sel0.options).map((o) => ({ label: (o.textContent || '').trim(), value: o.value }));
        for (let i = 0; i < sel0.options.length; i++) if (sel0.options[i].selected) { defIdx = i; break; }
      }
    }
    if (!opts.length) throw new Error('未读取到学年学期选项，请先在浏览器打开“学期理论课表”页面');

    const pick = await bp.showSingleSelection(
      '选择要导入的学年学期',
      JSON.stringify(opts.map((o) => o.label)),
      defIdx
    );
    if (pick === null || pick === undefined || pick === -1) {
      toast('用户取消了导入');
      return;
    }
    const chosen = resolveIndex(pick, opts, defIdx);
    const semester = opts[chosen];

    const html = await fetchList(semester.value);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const selNow = doc.querySelector('#xnxq01id');
    if (selNow && selNow.value && semester.value && selNow.value !== semester.value) {
      throw new Error('学期切换未生效，接口返回的仍是 ' + selNow.value);
    }

    const courses = mergeRecords(parseTable(html)).map((c) => ({
      name: c.name,
      teacher: c.teacher || '',
      position: c.position || '',
      day: c.day,
      startSection: c.startSection,
      endSection: c.endSection,
      weeks: c.weeks
    }));
    if (!courses.length) throw new Error('未解析到课程，可能该学期暂无排课或页面结构变化');

    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('保存课程失败');

    const VERIFIED_START = { '2026-2027-1': '2026-09-07' };
    let maxWeek = 1;
    courses.forEach((c) => c.weeks.forEach((w) => { if (w > maxWeek) maxWeek = w; }));
    const config = {
      semesterTotalWeeks: Math.min(60, Math.max(maxWeek, 18)),
      defaultClassDuration: 40,
      defaultBreakDuration: 5,
      firstDayOfWeek: 1
    };
    if (VERIFIED_START[semester.value]) config.semesterStartDate = VERIFIED_START[semester.value];
    if (typeof bp.saveCourseConfig === 'function') {
      try { await bp.saveCourseConfig(JSON.stringify(config)); } catch (_) {}
    }

    if (typeof bp.savePresetTimeSlots === 'function') {
      const preset = SECTION_TIMES.map((t) => ({ number: t[0], startTime: t[1], endTime: t[2] }));
      await bp.savePresetTimeSlots(JSON.stringify(preset));
    }

    toast('已导入 ' + courses.length + ' 条课程');
    if (bd && typeof bd.notifyTaskCompletion === 'function') bd.notifyTaskCompletion();
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    if (typeof bp.showAlert === 'function') {
      try { await bp.showAlert('导入失败', msg, '知道了'); } catch (_) {}
    }
    toast('导入失败：' + msg);
  }
})();
