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
  const KB_PATH = '/jsxsd/xskb/xskb_list.do';

  function textOf(htmlStr) {
    const d = document.createElement('div');
    d.innerHTML = htmlStr == null ? '' : String(htmlStr);
    return (d.textContent || '').replace(/\u00a0/g, ' ').trim();
  }

  function cleanName(n) {
    return String(n || '').replace(/\(\s*\)\s*$/, '').replace(/\u00a0/g, ' ').trim();
  }

  // 解析 1-16(周)、1-16(单周)、9-10(周) 等周次文本
  function parseWeekText(raw) {
    const set = new Set();
    const text = String(raw == null ? '' : raw);
    const onlyOdd = /单周/.test(text);
    const onlyEven = /双周/.test(text);
    const re = /(\d+)\s*[-~至到]\s*(\d+)/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      let a = parseInt(m[1], 10);
      let b = parseInt(m[2], 10);
      if (isNaN(a) || isNaN(b)) continue;
      if (a > b) { const t = a; a = b; b = t; }
      for (let w = Math.max(1, a); w <= b && w <= 30; w++) {
        if (onlyOdd && w % 2 === 0) continue;
        if (onlyEven && w % 2 === 1) continue;
        set.add(w);
      }
    }
    if (!set.size) {
      const one = text.match(/\d+/);
      if (one) {
        const w = parseInt(one[0], 10);
        if (w >= 1 && w <= 30) set.add(w);
      }
    }
    return Array.from(set).sort(function (a, b) { return a - b; });
  }

  function parseSectionNums(raw) {
    const parts = String(raw == null ? '' : raw).match(/\d+/g);
    if (!parts) return null;
    const nums = parts.map(Number);
    const start = Math.min.apply(null, nums);
    const end = Math.max.apply(null, nums);
    if (start < 1 || end > 20 || end < start) return null;
    return { start: start, end: end };
  }

  async function fetchAcademicOptions() {
    const res = await fetch(BASE + KB_PATH, { credentials: 'include', cache: 'no-store' });
    if (!res.ok) throw new Error('打开课表查询页失败（' + res.status + '），请重新登录教务系统');
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const sel = doc.querySelector('#xnxq01id');
    if (!sel) throw new Error('未找到学年学期下拉框 #xnxq01id');
    const opts = [];
    let def = 0;
    Array.prototype.forEach.call(sel.options, function (o) {
      const value = (o.value || '').trim();
      const text = (o.text || o.textContent || '').trim();
      if (!value) return;
      if (o.selected) def = opts.length;
      opts.push({ value: value, text: text });
    });
    if (!opts.length) throw new Error('学年学期选项为空');
    return { opts: opts, def: def };
  }

  async function fetchSemesterData(xnxqid) {
    const q = encodeURIComponent(xnxqid);
    function get(url) {
      return fetch(url, { credentials: 'include', cache: 'no-store' }).then(function (r) {
        if (!r.ok) throw new Error('请求失败（' + r.status + '）');
        return r.text();
      }).catch(function (e) { return { __error: e.message }; });
    }
    const both = await Promise.all([
      get(BASE + KB_PATH + '?xnxq01id=' + q),
      get(BASE + KB_PATH + '?wztype=1&xnxq01id=' + q)
    ]);
    return { gridHtml: both[0], listHtml: both[1] };
  }

  // 网格视图：取详细版 div.kbcontent，含教师、周次、节次、教室
  function parseGrid(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const table = doc.querySelector('#kbtable');
    if (!table) return [];
    const out = [];
    const rows = table.rows;
    for (let ri = 0; ri < rows.length; ri++) {
      const cells = rows[ri].cells;
      if (!cells || cells.length < 8) continue;
      for (let ci = 1; ci <= 7; ci++) {
        const divs = cells[ci].querySelectorAll('div.kbcontent');
        if (!divs.length) continue;
        const ih = divs[divs.length - 1].innerHTML || '';
        const name = cleanName(textOf(ih.split(/<br\s*\/?>/i)[0]));
        if (!name) continue;
        const tm = ih.match(/<font[^>]*title=['"]老师['"][^>]*>([\s\S]*?)<\/font>/i);
        const wm = ih.match(/<font[^>]*title=['"]周次\(节次\)['"][^>]*>([\s\S]*?)<\/font>/i);
        const rm = ih.match(/<font[^>]*title=['"]教室['"][^>]*>([\s\S]*?)<\/font>/i);
        const sm = ih.match(/\[([0-9-]+)\]节/);
        const sec = sm ? parseSectionNums(sm[1]) : null;
        const weeks = wm ? parseWeekText(textOf(wm[1])) : [];
        if (!sec || !weeks.length) continue;
        out.push({
          name: name,
          position: rm ? textOf(rm[1]) : '',
          teacher: tm ? textOf(tm[1]) : '',
          day: ci,
          startSection: sec.start,
          endSection: sec.end,
          weeks: weeks
        });
      }
    }
    return out;
  }

  // 列表视图：网格为空时兜底
  function parseList(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const table = doc.querySelector('#tbKxkc');
    if (!table) return [];
    const dayMap = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7 };
    const out = [];
    for (let ri = 1; ri < table.rows.length; ri++) {
      const tds = table.rows[ri].cells;
      if (!tds || tds.length < 8) continue;
      const name = cleanName(textOf(tds[2].innerHTML));
      const teacher = textOf(tds[7].innerHTML);
      const timeRaw = tds[5].innerHTML || '';
      const posRaw = tds[6].innerHTML || '';
      const timeLines = timeRaw.split(/<br\s*\/?>/i).map(textOf).filter(Boolean);
      const posLines = posRaw.split(/<br\s*\/?>/i).map(textOf);
      if (!name || !timeLines.length) continue;
      timeLines.forEach(function (line, i) {
        const m = line.match(/^(.*?)星期([一二三四五六日天])\s*([0-9]+)\s*节/);
        if (!m) return;
        const weeks = parseWeekText(m[1]);
        const secs = [];
        const digits = m[3];
        for (let k = 0; k + 2 <= digits.length; k += 2) secs.push(parseInt(digits.substr(k, 2), 10));
        if (!weeks.length || !secs.length) return;
        const start = Math.min.apply(null, secs);
        const end = Math.max.apply(null, secs);
        if (start < 1 || end > 20 || end < start) return;
        out.push({
          name: name,
          position: posLines[i] !== undefined ? posLines[i] : (posLines[0] || ''),
          teacher: teacher,
          day: dayMap[m[2]],
          startSection: start,
          endSection: end,
          weeks: weeks
        });
      });
    }
    return out;
  }

  function normalizeCourses(list) {
    let bad = 0;
    const valid = [];
    (Array.isArray(list) ? list : []).forEach(function (c) {
      if (!c) { bad++; return; }
      const name = cleanName(c.name);
      const day = parseInt(c.day, 10);
      const start = parseInt(c.startSection, 10);
      const end = parseInt(c.endSection, 10);
      const rawWeeks = Array.isArray(c.weeks) ? c.weeks : [];
      const weeks = Array.from(new Set(rawWeeks.map(Number).filter(function (w) {
        return Number.isInteger(w) && w >= 1 && w <= 30;
      }))).sort(function (a, b) { return a - b; });
      if (!name || !(day >= 1 && day <= 7) || !(start >= 1) || !(end >= start) || end > 20 || !weeks.length) {
        bad++;
        return;
      }
      valid.push({
        name: name,
        position: (c.position || '').trim(),
        teacher: (c.teacher || '').trim(),
        day: day,
        startSection: start,
        endSection: end,
        weeks: weeks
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

    // 同课同节次 -> 周次取并集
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
    const ac = await fetchAcademicOptions();
    const idx = await select('选择学年学期', ac.opts.map(function (o) { return o.text; }), ac.def);
    if (idx === null) { toast('已取消，未导入'); return; }
    const chosen = ac.opts[idx];
    if (!chosen) throw new Error('学年学期选择无效');

    toast('正在读取课表…');
    const data = await fetchSemesterData(chosen.value);
    let raw = [];
    if (typeof data.gridHtml === 'string') raw = parseGrid(data.gridHtml);
    if (!raw.length && typeof data.listHtml === 'string') raw = parseList(data.listHtml);
    if (!raw.length) throw new Error('未从课表页面解析到任何课程');

    const norm = normalizeCourses(raw);
    if (!norm.courses.length) throw new Error('课程校验后为空');

    let tip = '学期：' + chosen.text + '，课程 ' + norm.courses.length + ' 条';
    if (norm.bad) tip += '，跳过 ' + norm.bad + ' 条';
    const ok = await alert('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await save('saveImportedCourses', norm.courses, '课程保存失败');

    toast('已导入 ' + norm.courses.length + ' 门课程' + (norm.bad ? '，跳过 ' + norm.bad + ' 条异常' : ''));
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
