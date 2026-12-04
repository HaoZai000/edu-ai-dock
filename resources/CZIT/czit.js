// 常州工学院（正方教务）课表适配脚本
// 导入教务页当前选中的学年学期；校区优先取页面隐藏域，读不到再用课表中的校区。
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
    const yearSelect = document.querySelector('#xnm');
    const termSelect = document.querySelector('#xqm');
    if (!yearSelect || !termSelect || !yearSelect.value || !termSelect.value) {
      throw new Error('请先在教务页选择学年和学期');
    }
    const xnm = yearSelect.value;
    const xqm = termSelect.value;

    const data = await post('/jwglxt/kbcx/xskbcx_cxXsgrkb.html?gnmkdm=N2151', {
      xnm, xqm, kzlx: 'ck', xsdm: '', kclbdm: '', kclxdm: ''
    });
    const rows = data && Array.isArray(data.kbList) ? data.kbList : [];
    if (!rows.length) throw new Error('所选学期没有返回课表数据');

    const merged = new Map();
    for (const row of rows) {
      const name = String(row.kcmc || '').trim();
      const day = Number(row.xqj);
      const section = String(row.jcor || row.jcs || '').match(/(\d+)\s*-\s*(\d+)/);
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
    if (!courses.length) throw new Error('所选学期没有解析到课程');

    const campusFromPage = document.querySelector('#xqh_id')?.value || '';
    const counts = new Map();
    for (const row of rows) {
      if (row.xqh_id) counts.set(row.xqh_id, (counts.get(row.xqh_id) || 0) + 1);
    }
    const campus = campusFromPage || Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    if (!campus) throw new Error('未能确定校区，无法读取节次作息');

    const slotRows = await post('/jwglxt/kbcx/xskbcx_cxRjc.html?gnmkdm=N2151', { xnm, xqm, xqh_id: campus });
    const slots = [];
    const seen = new Set();
    for (const row of Array.isArray(slotRows) ? slotRows : []) {
      const number = Number(row.jcmc);
      const startTime = padTime(row.qssj);
      const endTime = padTime(row.jssj);
      if (!Number.isInteger(number) || number < 1 || seen.has(number) || !startTime || !endTime) continue;
      seen.add(number);
      slots.push({ number, startTime, endTime });
    }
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
