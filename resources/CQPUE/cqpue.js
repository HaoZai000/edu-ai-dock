// 重庆工程职业技术大学（正方教务 V9）课表适配脚本
// 登录教务后打开「个人课表查询」页，学年/学期与校区信息从页面读取。
(async () => {
  const bp = window.shiguangBridgePromise;
  const bd = window.shiguangBridge;
  if (!bp || typeof bp.saveImportedCourses !== 'function') throw new Error('拾光桥未就绪，请重试');
  const toast = (msg) => {
    try { if (bd && typeof bd.showToast === 'function') bd.showToast(msg); } catch (_) {}
  };

  const P = '/jwglxt';
  const GMKDM = 'N2154';

  const options = (selector) => {
    const el = document.querySelector(selector);
    if (!el || !el.options) return [];
    const out = [];
    for (let i = 0; i < el.options.length; i++) {
      const value = String(el.options[i].value || '').trim();
      if (value) out.push({ value, label: String(el.options[i].text || '').trim(), selected: i === el.selectedIndex });
    }
    return out;
  };

  const post = async (path, params) => {
    const response = await fetch(P + path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: new URLSearchParams(params).toString()
    });
    if (!response.ok) throw new Error('教务请求失败（HTTP ' + response.status + '）');
    const text = await response.text();
    try { return JSON.parse(text); } catch (_) { throw new Error('教务返回内容不是 JSON，请确认已登录'); }
  };

  const padTime = (value) => {
    const match = String(value || '').trim().match(/^(\d{1,2}):(\d{2})/);
    return match ? match[1].padStart(2, '0') + ':' + match[2] : '';
  };

  // 正方 zcd："1-8周,10-16周(双)"、"1,3,5周" 等，按单双周实际展开。
  const parseWeeks = (raw) => {
    const text = String(raw || '')
      .replace(/[，、；;]/g, ',')
      .replace(/[（]/g, '(').replace(/[）]/g, ')')
      .replace(/\s/g, '');
    const weeks = new Set();
    for (let token of text.split(',')) {
      if (!token) continue;
      let parity = 0;
      if (token.includes('单')) parity = 1;
      else if (token.includes('双')) parity = 2;
      token = token.replace(/单|双|周|\(|\)|节/g, '');
      const match = token.match(/^(\d+)(?:-(\d+))?/);
      if (!match) continue;
      let first = parseInt(match[1], 10);
      let last = match[2] ? parseInt(match[2], 10) : first;
      if (last < first) { const swap = first; first = last; last = swap; }
      if (first < 1 || last > 60) continue;
      for (let week = first; week <= last; week++) {
        if (parity === 1 && week % 2 === 0) continue;
        if (parity === 2 && week % 2 === 1) continue;
        weeks.add(week);
      }
    }
    return Array.from(weeks).sort((a, b) => a - b);
  };

  const parseSection = (value) => {
    const match = String(value || '').replace(/\s/g, '').match(/(\d+)(?:-(\d+))?/);
    if (!match) return null;
    const start = parseInt(match[1], 10);
    const end = match[2] ? parseInt(match[2], 10) : start;
    if (!start || !end) return null;
    return { start: Math.min(start, end), end: Math.max(start, end) };
  };

  try {
    const years = options('#xnm');
    const terms = options('#xqm');
    if (!years.length || !terms.length) throw new Error('请先在教务页打开「个人课表查询」并显示学年学期下拉');

    const combos = [];
    for (const year of years) {
      for (const term of terms) {
        combos.push({
          xnm: year.value,
          xqm: term.value,
          label: year.label + ' 学年第' + term.label + '学期',
          selected: year.selected && term.selected
        });
      }
    }
    const defaultIndex = Math.max(0, combos.findIndex((item) => item.selected));
    const picked = await bp.showSingleSelection('选择要导入的学期', JSON.stringify(combos.map((item) => item.label)), defaultIndex);
    if (picked === null || picked === undefined || picked === -1) { toast('已取消导入'); return; }
    const index = Number.isInteger(picked) ? picked : combos.findIndex((item) => item.label === String(picked));
    if (index < 0 || index >= combos.length) throw new Error('没有选择有效学期');
    const term = combos[index];

    const data = await post('/kbcx/xskbcx_cxXsgrkb.html?gnmkdm=' + GMKDM, {
      xnm: term.xnm, xqm: term.xqm, kzlx: 'ck', xsdm: '', kclbdm: '', kclxdm: ''
    });
    const rows = data && Array.isArray(data.kbList) ? data.kbList : [];
    if (!rows.length) throw new Error(term.label + ' 没有返回课表数据');

    const campusCount = new Map();
    for (const row of rows) {
      if (row.xqh_id) campusCount.set(row.xqh_id, (campusCount.get(row.xqh_id) || 0) + 1);
    }
    const campus = Array.from(campusCount.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '';

    const slotRows = await post('/kbcx/xskbcx_cxRjc.html?gnmkdm=' + GMKDM, {
      xnm: term.xnm, xqm: term.xqm, xqh_id: campus
    });
    const slotMap = new Map();
    for (const row of Array.isArray(slotRows) ? slotRows : []) {
      const number = parseInt(row && row.jcmc, 10);
      const startTime = padTime(row && row.qssj);
      const endTime = padTime(row && row.jssj);
      if (!number || number < 1 || slotMap.has(number) || !startTime || !endTime || startTime >= endTime) continue;
      slotMap.set(number, { number, startTime, endTime });
    }
    const slots = Array.from(slotMap.values()).sort((a, b) => a.number - b.number);
    const maxSection = slots.length ? slots[slots.length - 1].number : 0;

    const merged = new Map();
    let skipped = 0;
    for (const row of rows) {
      const name = String(row.kcmc || '').trim();
      const day = parseInt(row.xqj, 10);
      const section = parseSection(row.jcs);
      const weeks = parseWeeks(row.zcd);
      if (!name || !day || day < 1 || day > 7 || !section || !weeks.length) { skipped++; continue; }
      if (maxSection && (section.start < 1 || section.end > maxSection)) { skipped++; continue; }
      const teacher = String(row.xm || '').trim();
      const position = String(row.cdmc || row.lh || '').trim();
      const key = [name, day, section.start, section.end, teacher, position].join('|');
      if (!merged.has(key)) {
        merged.set(key, { name, teacher, position, day, startSection: section.start, endSection: section.end, weeks: new Set() });
      }
      const course = merged.get(key);
      for (const week of weeks) course.weeks.add(week);
    }

    const courses = Array.from(merged.values(), (course) => ({
      name: course.name,
      teacher: course.teacher,
      position: course.position,
      day: course.day,
      startSection: course.startSection,
      endSection: course.endSection,
      weeks: Array.from(course.weeks).sort((a, b) => a - b)
    })).sort((a, b) => a.day - b.day || a.startSection - b.startSection || a.name.localeCompare(b.name, 'zh'));
    if (!courses.length) throw new Error('所选学期没有解析到带节次的课程');

    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');
    if (slots.length && typeof bp.savePresetTimeSlots === 'function') {
      const savedSlots = await bp.savePresetTimeSlots(JSON.stringify(slots));
      if (savedSlots === false || savedSlots === null) throw new Error('作息保存失败');
    }
    toast('已导入 ' + courses.length + ' 门课程');
    if (bd && typeof bd.notifyTaskCompletion === 'function') bd.notifyTaskCompletion();
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    toast('导入失败：' + message);
    throw error;
  }
})();
