(async function main() {
  const BP = typeof shiguangBridgePromise !== 'undefined' ? await shiguangBridgePromise : null;
  const BD = typeof shiguangBridge !== 'undefined' ? shiguangBridge : null;

  // 同步 toast，仅走 shiguangBridge 并判空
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

  function parseWeeks(text) {
    const set = {};
    String(text || '').split(/[,，、;；]/).forEach(function (part) {
      const onlyOdd = part.indexOf('单') >= 0;
      const onlyEven = part.indexOf('双') >= 0;
      const clean = part.replace(/[周（）()单双]/g, '');
      const re = /(\d{1,2})\s*(?:[-—~至]\s*(\d{1,2}))?/g;
      let m;
      while ((m = re.exec(clean))) {
        let a = parseInt(m[1], 10);
        let b = m[2] ? parseInt(m[2], 10) : a;
        if (isNaN(a) || isNaN(b)) continue;
        if (b < a) { const t = a; a = b; b = t; }
        for (let w = Math.max(1, a); w <= b && w <= 30; w++) {
          if (onlyOdd && w % 2 === 0) continue;
          if (onlyEven && w % 2 === 1) continue;
          set[w] = true;
        }
      }
    });
    return Object.keys(set).map(Number).sort(function (a, b) { return a - b; });
  }

  function splitCourses(html) {
    let s = String(html);
    s = s.replace(/<span[^>]*>/gi, '').replace(/<\/span>/gi, '');
    s = s.replace(/<br\s*\/?>/gi, '\n');
    s = s.replace(/…{3,}/g, '\n###\n');
    s = s.replace(/&ensp;|&nbsp;|&#160;/g, ' ')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    return s.split('###').map(function (x) { return x.trim(); }).filter(function (x) { return x.length > 0; });
  }

  function parseCourse(seg) {
    const lines = seg.split('\n').map(function (x) { return x.trim(); }).filter(function (x) { return x.length > 0; });
    if (!lines.length) return null;
    const name = lines[0];
    let bi = -1, ei = -1;
    for (let i = 0; i < lines.length; i++) {
      if (bi < 0 && lines[i].indexOf('【') >= 0) bi = i;
      if (bi >= 0 && lines[i].indexOf('】') >= 0) { ei = i; break; }
    }
    if (bi < 0 || ei < 0) return null;
    const head = lines.slice(bi, ei + 1).join('');
    const wm = head.match(/【([^】]*)】/);
    if (!wm) return null;
    const weeks = parseWeeks(wm[1]);
    if (!weeks.length) return null;
    const before = lines.slice(0, bi + 1).join('').split('【')[0].trim();
    const teacher = before.indexOf(name) === 0 ? before.slice(name.length).trim() : before;
    let position = '';
    if (ei + 1 < lines.length) {
      const p = lines[ei + 1].trim();
      if (!/[（(](必修课|思想政治课|专业基础课|限定性选修课|选修课|实践课)/.test(p)) position = p;
    }
    return { name: name, teacher: teacher, position: position, weeks: weeks };
  }

  // 解析润乾报表 report1：展开 rowSpan/colSpan，按星期列与节次行定位课程
  function parseReport(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const table = doc.getElementById('report1');
    if (!table) throw new Error('未找到课表表格 report1');
    const grid = [];
    Array.prototype.forEach.call(table.rows, function (tr, r) {
      grid[r] = grid[r] || [];
      let c = 0;
      Array.prototype.forEach.call(tr.cells, function (td) {
        while (grid[r][c] !== undefined) c++;
        const rs = td.rowSpan || 1;
        const cs = td.colSpan || 1;
        const cell = {
          text: String(td.textContent || '').replace(/\s+/g, ' ').trim(),
          html: td.innerHTML || '',
          td: td
        };
        for (let i = 0; i < rs; i++) {
          for (let j = 0; j < cs; j++) {
            (grid[r + i] = grid[r + i] || [])[c + j] = cell;
          }
        }
        c += cs;
      });
    });

    const dayName = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7 };
    const dayCols = {};
    for (let r = 0; r < grid.length; r++) {
      for (let c = 0; c < (grid[r] || []).length; c++) {
        const cell = grid[r][c];
        if (!cell) continue;
        const m = /^星期([一二三四五六日])$/.exec(cell.text);
        if (m) dayCols[dayName[m[1]]] = c;
      }
    }

    const sectionRows = {};
    const rowSection = {};
    for (let r = 0; r < grid.length; r++) {
      for (let c = 0; c < (grid[r] || []).length; c++) {
        const cell = grid[r][c];
        if (!cell) continue;
        if (/^\d{1,2}$/.test(cell.text)) {
          const n = parseInt(cell.text, 10);
          if (n >= 1 && n <= 10 && sectionRows[n] === undefined) {
            sectionRows[n] = r;
            rowSection[r] = n;
          }
        }
      }
    }

    const timeSlots = [];
    for (let s = 1; s <= 10; s++) {
      const r = sectionRows[s];
      if (r === undefined) continue;
      for (let c = 0; c < (grid[r] || []).length; c++) {
        const cell = grid[r][c];
        if (!cell) continue;
        const ts = cell.text.match(/\d{1,2}:\d{2}/g) || [];
        if (ts.length >= 2) {
          const fmt = function (x) {
            const p = x.split(':');
            return p[0].padStart(2, '0') + ':' + p[1];
          };
          timeSlots.push({ number: s, startTime: fmt(ts[0]), endTime: fmt(ts[1]) });
          break;
        }
      }
    }

    const raw = [];
    const seen = new Set();
    for (let r = 0; r < grid.length; r++) {
      for (let c = 0; c < (grid[r] || []).length; c++) {
        const cell = grid[r][c];
        if (!cell || seen.has(cell.td)) continue;
        let day = null;
        for (const d in dayCols) {
          if (dayCols[d] === c) { day = parseInt(d, 10); break; }
        }
        if (day === null) continue;
        seen.add(cell.td);
        if (cell.html.indexOf('【') < 0 || cell.html.indexOf('周') < 0) continue;
        const startS = rowSection[r];
        if (!startS) continue;
        const rs = cell.td.rowSpan || 1;
        let endS = startS;
        for (let rr = r; rr < r + rs; rr++) {
          if (rowSection[rr]) endS = rowSection[rr];
        }
        splitCourses(cell.html).forEach(function (seg) {
          const co = parseCourse(seg);
          if (co) {
            raw.push({
              name: co.name, teacher: co.teacher, position: co.position,
              day: day, startSection: startS, endSection: endS, weeks: co.weeks
            });
          }
        });
      }
    }
    return { courses: raw, timeSlots: timeSlots };
  }

  function normalizeCourses(list) {
    let bad = 0;
    const valid = [];
    list.forEach(function (c) {
      if (!c.name || !(c.day >= 1 && c.day <= 7) ||
          !(c.startSection >= 1 && c.startSection <= 20) ||
          !(c.endSection >= c.startSection && c.endSection <= 20) ||
          !c.weeks || !c.weeks.length) { bad++; return; }
      valid.push({
        name: c.name, teacher: c.teacher, position: c.position,
        day: c.day, startSection: c.startSection, endSection: c.endSection,
        weeks: c.weeks.filter(function (w) { return w >= 1 && w <= 30; })
      });
    });

    const key1 = function (c) {
      return [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection].join('|');
    };
    const merged = [];
    valid.forEach(function (c) {
      const k = key1(c);
      const f = merged.find(function (x) { return key1(x) === k; });
      if (f) f.weeks = Array.from(new Set(f.weeks.concat(c.weeks))).sort(function (a, b) { return a - b; });
      else merged.push(c);
    });

    const result = [];
    merged.forEach(function (c) {
      const wk = c.weeks.join(',');
      const f = result.find(function (x) {
        return x.name === c.name && x.teacher === c.teacher && x.position === c.position &&
          x.day === c.day && x.weeks.join(',') === wk && c.startSection === x.endSection + 1;
      });
      if (f) f.endSection = c.endSection;
      else result.push(c);
    });
    return { courses: result, bad: bad };
  }

  // 报表页无学期下拉，学期由 URL 的 v_xnxq 固定
  function readSemester() {
    const m = /[?&]v_xnxq=([^&#]*)/.exec(location.href);
    const xnxq = m ? decodeURIComponent(m[1]) : '';
    const t = /^(\d{4})-(\d{4})-(\d+)$/.exec(xnxq);
    return [{
      value: xnxq,
      label: t ? (t[1] + '-' + t[2] + '学年 第' + t[3] + '学期') : (xnxq || '当前学期')
    }];
  }

  async function chooseSemester() {
    const opts = readSemester();
    const idx = await select('选择学期', opts.map(function (o) { return o.label; }), 0);
    if (idx === null) return null;
    return opts[idx] || null;
  }

  async function runImportFlow() {
    const sem = await chooseSemester();
    if (!sem) { toast('已取消，未导入'); return; }

    toast('正在读取课表…');
    const res = await fetch(location.href, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('课表请求失败（HTTP ' + res.status + '）');
    const html = await res.text();
    const data = parseReport(html);

    const norm = normalizeCourses(data.courses || []);
    if (!norm.courses.length) {
      throw new Error('未解析到任何课程（原始 ' + (data.courses || []).length + ' 条，异常 ' + norm.bad + ' 条）');
    }

    let tip = '学期：' + sem.label + '，课程 ' + norm.courses.length + ' 条';
    if (norm.bad) tip += '，跳过 ' + norm.bad + ' 条';
    if (data.timeSlots.length) tip += '，作息 ' + data.timeSlots.length + ' 节';
    const ok = await alertBox('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await saveJson('saveImportedCourses', norm.courses, '课程');
    if (data.timeSlots.length) await saveJson('savePresetTimeSlots', data.timeSlots, '作息');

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
