// 重庆邮电大学（jwzx.cqupt.edu.cn 教务在线）课表适配脚本
(async () => {
  const BP = typeof window.shiguangBridgePromise !== 'undefined' ? window.shiguangBridgePromise : null;
  const BD = typeof window.shiguangBridge !== 'undefined' ? window.shiguangBridge : null;
  if (!BP || typeof BP.saveImportedCourses !== 'function') {
    throw new Error('拾光桥未就绪，请重试');
  }

  function toast(msg) {
    if (BD && typeof BD.showToast === 'function') {
      try { BD.showToast(msg); } catch (_) {}
    }
  }

  async function showAlert(title, content) {
    if (typeof BP.showAlert !== 'function') return true;
    try { return (await BP.showAlert(title, content, '确定')) !== false; } catch (_) { return true; }
  }

  function finish() {
    if (BD && typeof BD.notifyTaskCompletion === 'function') {
      try { BD.notifyTaskCompletion(); } catch (_) {}
    }
  }

  const TIME_SLOTS = [
    { number: 1, startTime: '08:00', endTime: '08:45' },
    { number: 2, startTime: '08:55', endTime: '09:40' },
    { number: 3, startTime: '10:15', endTime: '11:00' },
    { number: 4, startTime: '11:10', endTime: '11:55' },
    { number: 5, startTime: '14:00', endTime: '14:45' },
    { number: 6, startTime: '14:55', endTime: '15:40' },
    { number: 7, startTime: '16:15', endTime: '17:00' },
    { number: 8, startTime: '17:10', endTime: '17:55' },
    { number: 9, startTime: '19:00', endTime: '19:45' },
    { number: 10, startTime: '19:55', endTime: '20:40' },
    { number: 11, startTime: '20:50', endTime: '21:35' },
    { number: 12, startTime: '21:45', endTime: '22:30' }
  ];

  function stripTags(s) {
    return String(s || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&');
  }

  function parseWeeksFromText(text) {
    const set = new Set();
    String(text || '').split(/[,，、;；]/).forEach((seg) => {
      const onlyOdd = /单/.test(seg);
      const onlyEven = /双/.test(seg);
      const s = seg.replace(/[周()（）单双\s]/g, '');
      const re = /(\d{1,2})(?:\s*[-—~至]\s*(\d{1,2}))?/g;
      let m;
      while ((m = re.exec(s))) {
        const a = parseInt(m[1], 10);
        const b = m[2] ? parseInt(m[2], 10) : a;
        if (!isFinite(a) || !isFinite(b)) continue;
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        for (let w = Math.max(1, lo); w <= hi && w <= 60; w++) {
          if (onlyOdd && w % 2 === 0) continue;
          if (onlyEven && w % 2 === 1) continue;
          set.add(w);
        }
      }
    });
    return Array.from(set).sort((x, y) => x - y);
  }

  function weeksFromZc(zc) {
    const s = String(zc || '').trim();
    const out = [];
    for (let i = 0; i < s.length; i++) if (s.charAt(i) === '1') out.push(i + 1);
    return out;
  }

  function parseTeacher(cell) {
    const span = String(cell || '').match(/<span[^>]*>([\s\S]*?)<\/span>/i);
    let raw = span ? stripTags(span[1]) : '';
    if (!raw) {
      const m = String(cell || '').match(/([^\n<>]+?)\s*学分/);
      raw = m ? m[1] : '';
    }
    raw = raw.replace(/\s+/g, ' ').trim();
    const parts = raw.split(' ').filter(Boolean);
    const keep = [];
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (/学分|^(必修|选修|限选|任选|重修|学位课|专业课|公共课|基础课)$/.test(p)) break;
      keep.push(p);
    }
    return keep.join(' ').trim();
  }

  function parseCellDiv(div, day, startSection, endSection) {
    const html = div.innerHTML || '';
    const text = stripTags(html);
    const lines = text.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);

    let name = '';
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^[A-Za-z0-9]+[-—](.+)$/);
      if (m) { name = m[1].trim(); break; }
    }
    if (!name) return null;

    let position = '';
    const pm = text.match(/地点[:：]\s*([^\n]*)/);
    if (pm) position = pm[1].replace(/\s+/g, ' ').trim();

    const teacher = parseTeacher(html);
    let end = endSection;
    if (/3节连上|三节连上/.test(text)) end = Math.min(startSection + 2, 12);

    let weeks = weeksFromZc(div.getAttribute('zc'));
    if (!weeks.length) {
      const wm = text.match(/([0-9,，、\-—~至周单双第]+周[^\n]*)/);
      if (wm) weeks = parseWeeksFromText(wm[1]);
    }
    if (!weeks.length) return null;

    return { name, teacher, position, day, startSection, endSection: end, weeks };
  }

  function getStudentNo() {
    const inp = document.querySelector('input[name="xh"]');
    if (inp && inp.value) return inp.value.trim();
    const s = location.search.match(/[?&]xh=(\d+)/);
    if (s) return s[1];
    const m = document.documentElement.innerHTML.match(/kb_stu\.php\?xh=(\d+)/);
    return m ? m[1] : '';
  }

  async function loadDoc() {
    const local = document.documentElement;
    const hasLocal = local.querySelector('.kbTd') && /星期一/.test(local.body ? local.body.innerText || '' : '');
    if (hasLocal) return { doc: local, html: document.documentElement.outerHTML };

    const xh = getStudentNo();
    const url = location.origin + '/kebiao/kb_stu.php' + (xh ? '?xh=' + encodeURIComponent(xh) : '');
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) throw new Error('课表页请求失败（HTTP ' + res.status + '）');
    const html = await res.text();
    if (!/kbTd/.test(html)) throw new Error('未获取到课表数据，请先在教务系统中打开「按表格查询」课表页');
    return { doc: new DOMParser().parseFromString(html, 'text/html'), html };
  }

  function findTimetable(doc) {
    const tables = Array.from(doc.querySelectorAll('table'));
    for (let i = 0; i < tables.length; i++) {
      const t = tables[i];
      if (!t.rows || !t.rows.length) continue;
      const head = t.rows[0].innerText || t.rows[0].textContent || '';
      if (/星期一/.test(head) && /星期二/.test(head)) return t;
    }
    return null;
  }

  function parseTable(doc) {
    const table = findTimetable(doc);
    if (!table) throw new Error('未找到课表表格，请切换到「按表格查询」');
    const courses = [];
    let skipped = 0;
    for (let r = 0; r < table.rows.length; r++) {
      const row = table.rows[r];
      if (!row.cells || !row.cells.length) continue;
      const label = (row.cells[0].innerText || row.cells[0].textContent || '').replace(/\s+/g, '');
      if (/间歇|午休|课间/.test(label)) continue;
      const nums = label.match(/\d+/g);
      if (!nums || !nums.length) continue;
      const startSection = parseInt(nums[0], 10);
      const endSection = parseInt(nums[nums.length - 1], 10);
      if (!(startSection >= 1 && endSection >= startSection && endSection <= 20)) continue;

      for (let c = 1; c < row.cells.length && c <= 7; c++) {
        const divs = row.cells[c].querySelectorAll('.kbTd');
        for (let d = 0; d < divs.length; d++) {
          const item = parseCellDiv(divs[d], c, startSection, endSection);
          if (item) courses.push(item);
          else skipped++;
        }
      }
    }
    return { list: courses, skipped };
  }

  function mergeCourses(list) {
    const map = new Map();
    list.forEach((c) => {
      const key = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection].join('|');
      if (!map.has(key)) map.set(key, { c, weeks: new Set(c.weeks) });
      else c.weeks.forEach((w) => map.get(key).weeks.add(w));
    });
    const out = [];
    map.forEach((v) => {
      out.push({
        name: v.c.name,
        teacher: v.c.teacher,
        position: v.c.position,
        day: v.c.day,
        startSection: v.c.startSection,
        endSection: v.c.endSection,
        weeks: Array.from(v.weeks).sort((a, b) => a - b)
      });
    });
    out.sort((a, b) => a.day - b.day || a.startSection - b.startSection || a.name.localeCompare(b.name));
    return out;
  }

  try {
    const loaded = await loadDoc();
    const parsed = parseTable(loaded.doc);
    if (!parsed.list.length) throw new Error('课表解析结果为空，请确认页面当前为「全部」周次的表格视图');

    const courses = mergeCourses(parsed.list);
    const semesterMatch = loaded.html.match(/(\d{4}-\d{4}学年\s*\d\s*学期)/);

    const tip = '学期：' + (semesterMatch ? semesterMatch[1] : '当前学期') +
      '，课程 ' + courses.length + ' 条（含单双周已展开）' +
      (parsed.skipped ? '，跳过异常 ' + parsed.skipped + ' 条' : '') +
      '。作息：按学校 12 节时间写入。是否继续？';
    const ok = await showAlert('确认导入', tip);
    if (ok === false) {
      toast('用户取消了导入');
      return;
    }

    const saved = await BP.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');

    let slotsFailed = false;
    try {
      if (typeof BP.savePresetTimeSlots === 'function') {
        await BP.savePresetTimeSlots(JSON.stringify(TIME_SLOTS));
      }
    } catch (_) {
      slotsFailed = true;
    }

    toast('已导入 ' + courses.length + ' 条课程' + (slotsFailed ? '（作息未保存，请手动设置）' : '，已写入 12 节作息'));
    finish();
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    await showAlert('导入失败', msg);
    toast('导入失败：' + msg);
  }
})();
