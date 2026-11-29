// 徽商职业学院（jwgl.hsxy.edu.cn 正方教务）课表适配脚本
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

  try {
    const table = document.querySelector('#kbgrid_table_0');
    if (!table) throw new Error('未找到个人课表网格，请停留在已加载课表的页面');

    const parseWeeks = (text) => {
      const weeks = new Set();
      const s = String(text || '').replace(/第/g, '').replace(/周/g, '').replace(/[，、]/g, ',');
      for (const segment of s.split(',')) {
        const m = segment.match(/(\d+)\s*(?:-|~|至)\s*(\d+)\s*(?:\((单|双)\))?/);
        const one = segment.match(/(\d+)\s*(?:\((单|双)\))?/);
        if (!m && !one) continue;
        const start = Number((m || one)[1]);
        const end = Number(m ? m[2] : one[1]);
        const parity = (m || one)[3];
        for (let w = start; w <= end && w <= 60; w++) {
          if (!parity || (parity === '单' && w % 2 === 1) || (parity === '双' && w % 2 === 0)) weeks.add(w);
        }
      }
      return Array.from(weeks).sort((a, b) => a - b);
    };

    const merged = new Map();
    for (const td of table.querySelectorAll('td')) {
      if (!td.classList.contains('td_wrap') || !td.textContent.trim()) continue;
      const day = Number((td.id || '').split('-')[0]);
      if (!Number.isInteger(day) || day < 1 || day > 7) continue;
      for (const card of td.querySelectorAll('.timetable_con')) {
        const name = [...card.querySelectorAll('.title')].map((e) => e.textContent).join('').replace(/[●★○■]/g, '').trim();
        const info = [...card.querySelectorAll('p')].map((p) => p.textContent).join(' ');
        const sectionMatch = info.match(/\((\d+)\s*-\s*(\d+)\s*节\)/) || card.textContent.match(/\((\d+)\s*-\s*(\d+)\s*节\)/);
        if (!name || !sectionMatch) continue;
        const weeks = parseWeeks(info.replace(sectionMatch[0], ''));
        if (!weeks.length) continue;
        const ps = card.querySelectorAll('p');
        const position = ps[1] ? [...ps[1].querySelectorAll('font[color]')].map((e) => e.textContent).join('').trim().split(/\s+/).pop() || '' : '';
        const teacherRaw = ps[2] ? [...ps[2].querySelectorAll('font[color]')].map((e) => e.textContent).join('').trim() : '';
        const teacher = teacherRaw.replace(/[（(][^）)]*[）)]/g, '').trim();
        const startSection = Number(sectionMatch[1]);
        const endSection = Number(sectionMatch[2]);
        const key = JSON.stringify([name, teacher, position, day, startSection, endSection]);
        if (!merged.has(key)) merged.set(key, { name, teacher, position, day, startSection, endSection, weeks: new Set() });
        for (const week of weeks) merged.get(key).weeks.add(week);
      }
    }

    const courses = Array.from(merged.values()).map((c) => ({
      ...c,
      weeks: Array.from(c.weeks).sort((a, b) => a - b)
    }));
    if (!courses.length) throw new Error('当前课表网格中未解析出带完整周次的课程');

    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');

    const slots = [
      { number: 1, startTime: '08:30', endTime: '09:10' },
      { number: 2, startTime: '09:20', endTime: '10:00' },
      { number: 3, startTime: '10:10', endTime: '10:50' },
      { number: 4, startTime: '11:00', endTime: '11:40' },
      { number: 5, startTime: '14:10', endTime: '14:50' },
      { number: 6, startTime: '15:00', endTime: '15:40' },
      { number: 7, startTime: '15:50', endTime: '16:30' },
      { number: 8, startTime: '16:40', endTime: '17:20' },
      { number: 9, startTime: '19:10', endTime: '19:50' },
      { number: 10, startTime: '20:00', endTime: '20:40' }
    ];
    if (typeof bp.savePresetTimeSlots === 'function') {
      await bp.savePresetTimeSlots(JSON.stringify(slots));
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
