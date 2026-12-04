// 广东碧桂园职业学院（正方移动教务）课表适配脚本
// 学年/学期来自当前课表页，教学周数取校历，课程与作息读取正方移动端接口。
(async () => {
  const bp = window.shiguangBridgePromise;
  const bd = window.shiguangBridge;
  if (!bp || typeof bp.saveImportedCourses !== 'function') throw new Error('拾光桥未就绪，请重试');
  const toast = (msg) => {
    try { if (bd && typeof bd.showToast === 'function') bd.showToast(msg); } catch (_) {}
  };

  const post = async (path, params) => {
    const response = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: new URLSearchParams(params).toString()
    });
    if (!response.ok) throw new Error('教务请求失败（HTTP ' + response.status + '）');
    const text = await response.text();
    try { return JSON.parse(text); } catch (_) { throw new Error('教务返回内容不是 JSON，请确认已登录'); }
  };

  const hidden = (id) => document.getElementById(id)?.value || '';

  const optionList = (selector) => {
    const el = document.querySelector(selector);
    if (!el || !el.options) return [];
    const out = [];
    for (let i = 0; i < el.options.length; i++) {
      const value = String(el.options[i].value || '').trim();
      if (value) out.push({ value, label: String(el.options[i].text || '').trim(), selected: i === el.selectedIndex });
    }
    return out;
  };

  // 正方移动端把学年学期选项写在页面内联脚本里：x.push({value:"2026",text:"2026-2027"})
  const inlineOptions = (name) => {
    const text = Array.from(document.scripts).map((script) => script.textContent || '').join('\n');
    const re = new RegExp(name + '\\.push\\(\\{\\s*value:\\s*"(\\d+)",\\s*text:\\s*"([^"]+)"', 'g');
    return Array.from(text.matchAll(re), (match) => ({ value: match[1], label: match[2], selected: false }));
  };

  // 正方 zcd："1-16周"、"1-16周(单)"、"1,3,5周" 等
  const parseWeeks = (raw) => {
    const weeks = new Set();
    const text = String(raw || '').replace(/（/g, '(').replace(/）/g, ')');
    const re = /(\d+)\s*(?:-\s*(\d+))?\s*周?\s*(?:\(\s*([单双])\s*\))?/g;
    let match;
    while ((match = re.exec(text)) !== null) {
      const first = parseInt(match[1], 10);
      const last = match[2] ? parseInt(match[2], 10) : first;
      const parity = match[3];
      if (!first || !last) continue;
      for (let week = first; week <= last; week++) {
        if (parity === '单' && week % 2 === 0) continue;
        if (parity === '双' && week % 2 === 1) continue;
        weeks.add(week);
      }
    }
    return Array.from(weeks).filter((week) => week >= 1 && week <= 60).sort((a, b) => a - b);
  };

  const padTime = (value) => {
    const match = String(value || '').trim().match(/^(\d{1,2}):(\d{2})/);
    return match ? match[1].padStart(2, '0') + ':' + match[2] : '';
  };

  try {
    const years = optionList('#xnm').length ? optionList('#xnm') : inlineOptions('x');
    const terms = optionList('#xqm').length ? optionList('#xqm') : inlineOptions('y');
    const currentYear = hidden('xnm_hide');
    const currentTerm = hidden('xqm_hide');
    if (!years.length || !terms.length) {
      throw new Error('无法从课表页解析学年学期，请打开正方课表查询页后重试');
    }

    const combos = [];
    for (const year of years) {
      for (const term of terms) {
        combos.push({
          xnm: year.value,
          xqm: term.value,
          label: year.label + ' 学年第' + term.label + '学期',
          selected: currentYear ? (year.value === currentYear && term.value === currentTerm) : (year.selected && term.selected)
        });
      }
    }
    const defaultIndex = Math.max(0, combos.findIndex((item) => item.selected));
    const picked = await bp.showSingleSelection('选择要导入的学期', JSON.stringify(combos.map((item) => item.label)), defaultIndex);
    if (picked === null || picked === undefined || picked === -1) { toast('已取消导入'); return; }
    const index = Number.isInteger(picked) ? picked : combos.findIndex((item) => item.label === String(picked));
    if (index < 0 || index >= combos.length) throw new Error('没有选择有效学期');
    const term = combos[index];

    // 教学周数取校历接口，取不到再看页面周次下拉
    let totalWeeks = 0;
    try {
      const calendar = await post('/kbcx/xskbcxMobile_cxZc.html', { xnm: term.xnm, xqm: term.xqm });
      if (Array.isArray(calendar)) {
        totalWeeks = calendar.reduce((max, item) => Math.max(max, Number(item.zs) || 0), 0);
      }
    } catch (_) { totalWeeks = 0; }
    if (!totalWeeks) {
      const weekOptions = optionList('#zs');
      if (weekOptions.length) totalWeeks = Math.max(...weekOptions.map((item) => Number(item.value) || 0));
    }
    if (!(totalWeeks > 0 && totalWeeks <= 60)) throw new Error('未能读取教学周数，请打开课表页确认校历');

    const schedule = await post('/kbcx/xskbcxMobile_cxXsKb.html', {
      xnm: term.xnm, xqm: term.xqm, zs: String(totalWeeks), kblx: '1', doType: 'app'
    });
    const rows = schedule && Array.isArray(schedule.kbList) ? schedule.kbList : [];
    if (!rows.length) throw new Error(term.label + ' 没有返回课表数据');

    const merged = new Map();
    for (const row of rows) {
      const name = String(row.kcmc || '').trim();
      const day = Number(row.xqj);
      const section = String(row.jcor || row.jcs || row.jc || '').match(/(\d+)\s*-\s*(\d+)/);
      const weeks = parseWeeks(row.zcd);
      if (!name || !Number.isInteger(day) || day < 1 || day > 7 || !section || !weeks.length) continue;
      const startSection = +section[1];
      const endSection = +section[2];
      const teacher = String(row.xm || '').trim();
      const position = String(row.cdmc || '').trim();
      const key = [name, day, startSection, endSection, teacher, position].join('|');
      if (!merged.has(key)) {
        merged.set(key, { name, teacher, position, day, startSection, endSection, weeks: new Set() });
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
    if (!courses.length) throw new Error('该学期没有解析到带节次的课程');

    // 校区优先取页面隐藏域，读不到再用课表里出现最多的校区
    const campusFromPage = hidden('xqh_id');
    const counts = new Map();
    for (const row of rows) {
      if (row.xqh_id) counts.set(row.xqh_id, (counts.get(row.xqh_id) || 0) + 1);
    }
    const campus = campusFromPage || Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '';

    const slots = [];
    if (campus) {
      try {
        const slotRows = await post('/jzgl/skxxMobile_cxRsdjc.html', { xnm: term.xnm, xqm: term.xqm, xqh_id: campus });
        const seen = new Set();
        for (const row of Array.isArray(slotRows) ? slotRows : []) {
          const number = Number(row.jcmc);
          const startTime = padTime(row.qssj);
          const endTime = padTime(row.jssj);
          if (!Number.isInteger(number) || number < 1 || seen.has(number) || !startTime || !endTime) continue;
          seen.add(number);
          slots.push({ number, startTime, endTime });
        }
      } catch (_) { /* 作息拿不到时只导入课程 */ }
    }
    slots.sort((a, b) => a.number - b.number);

    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');
    if (typeof bp.saveCourseConfig === 'function') {
      const savedConfig = await bp.saveCourseConfig(JSON.stringify({ semesterTotalWeeks: totalWeeks }));
      if (savedConfig === false || savedConfig === null) throw new Error('学期配置保存失败');
    }
    if (slots.length) {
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
