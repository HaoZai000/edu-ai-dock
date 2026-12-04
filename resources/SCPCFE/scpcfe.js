// 四川财经职业学院（正方教务 V9）课表适配脚本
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

  const parseWeeks = (raw) => {
    const text = String(raw || '').replace(/（/g, '(').replace(/）/g, ')');
    const weeks = new Set();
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

  const parseSection = (value) => {
    const match = String(value || '').match(/(\d+)\s*(?:-\s*(\d+))?/);
    if (!match) return null;
    const start = parseInt(match[1], 10);
    const end = match[2] ? parseInt(match[2], 10) : start;
    if (!start) return null;
    return { start: Math.min(start, end), end: Math.max(start, end) };
  };

  try {
    const yearSelect = document.querySelector('#xnm');
    const termSelect = document.querySelector('#xqm');
    if (!yearSelect || !termSelect) throw new Error('未找到学年/学期选择框，请先打开「个人课表查询」页面');

    const options = (el) => {
      const out = [];
      for (let i = 0; i < el.options.length; i++) {
        const value = String(el.options[i].value || '').trim();
        if (value) out.push({ value, label: String(el.options[i].text || '').trim(), selected: i === el.selectedIndex });
      }
      return out;
    };
    const years = options(yearSelect);
    const terms = options(termSelect);
    if (!years.length || !terms.length) throw new Error('页面学年或学期下拉为空，无法选择学期');

    const combos = [];
    for (const year of years) {
      for (const term of terms) {
        combos.push({
          xn: year.value,
          xq: term.value,
          label: year.label + '学年第' + term.label + '学期',
          selected: year.selected && term.selected
        });
      }
    }
    const defaultIndex = Math.max(0, combos.findIndex((item) => item.selected));
    const picked = await bp.showSingleSelection('选择要导入课表的学期', JSON.stringify(combos.map((item) => item.label)), defaultIndex);
    if (picked === null || picked === undefined || picked === -1) { toast('已取消导入'); return; }
    const index = Number.isInteger(picked) ? picked : combos.findIndex((item) => item.label === String(picked));
    if (index < 0 || index >= combos.length) throw new Error('没有选择有效学期');
    const term = combos[index];

    const data = await post('/jwglxt/kbcx/xskbcx_cxXsgrkb.html?gnmkdm=N253508', {
      xnm: term.xn, xqm: term.xq, kzlx: 'ck', xsdm: '', kclbdm: '', kclxdm: ''
    });
    const rows = data && Array.isArray(data.kbList) ? data.kbList : [];
    if (!rows.length) throw new Error(term.label + ' 未返回课程，请确认该学期是否已排课');

    const merged = new Map();
    let skipped = 0;
    for (const row of rows) {
      const day = parseInt(row.xqj, 10);
      const section = parseSection(row.jcs || row.jc);
      const weeks = parseWeeks(row.zcd);
      const name = String(row.kcmc || '').trim();
      if (!day || day < 1 || day > 7 || !section || !weeks.length || !name) { skipped++; continue; }

      const teacher = String(row.xm || '').trim();
      const campus = String(row.xqmc || '').trim();
      const room = String(row.cdmc || '').trim();
      let building = String(row.lh || '').trim();
      if (building === '无楼号') building = '';
      let position = room || building;
      if (position && campus && position.indexOf(campus) === -1) position = campus + position;

      const key = [name, teacher, position, day, section.start, section.end].join('|');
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
    if (!courses.length) throw new Error(term.label + ' 解析后没有可用课程（共 ' + rows.length + ' 条记录）');

    // 校区优先取页面下拉/隐藏域，读不到再用课表里出现最多的校区
    const campusFromPage = document.querySelector('#xqh_id')?.value || '';
    const counts = new Map();
    for (const row of rows) {
      if (row.xqh_id) counts.set(row.xqh_id, (counts.get(row.xqh_id) || 0) + 1);
    }
    const campus = campusFromPage || Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '';

    const slots = [];
    try {
      const slotRows = await post('/jwglxt/kbcx/xskbcx_cxRjc.html?gnmkdm=N253508', {
        xnm: term.xn, xqm: term.xq, xqh_id: campus
      });
      const seen = new Set();
      for (const row of Array.isArray(slotRows) ? slotRows : []) {
        const number = parseInt(row.jcmc, 10);
        const startTime = String(row.qssj || '').trim();
        const endTime = String(row.jssj || '').trim();
        if (!number || seen.has(number) || !/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(endTime)) continue;
        seen.add(number);
        slots.push({ number, startTime, endTime });
      }
    } catch (_) { /* 作息拿不到时只导入课程 */ }
    slots.sort((a, b) => a.number - b.number);

    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');
    if (slots.length) {
      if (typeof bp.savePresetTimeSlots !== 'function') throw new Error('拾光桥不支持作息保存');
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
