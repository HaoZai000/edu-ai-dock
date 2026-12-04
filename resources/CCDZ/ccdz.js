// 长春电子科技学院（教学信息一体化服务平台）课表适配脚本
// 读取整学期课表接口与实践课表补充，合并重复课程并反推开学日期。
(async () => {
  const bp = window.shiguangBridgePromise;
  const bd = window.shiguangBridge;
  if (!bp || typeof bp.saveImportedCourses !== 'function') throw new Error('拾光桥未就绪，请重试');
  const toast = (msg) => {
    try { if (bd && typeof bd.showToast === 'function') bd.showToast(msg); } catch (_) {}
  };

  const API_INIT = '/api/LoginApi/InitPageData';
  const API_SCHED = '/api/ClientStudent/Home/StudentHomeApi/QueryStudentScheduleData';
  const API_PRAC = '/api/ClientStudent/Home/StudentHomeApi/QueryStudentPracticeData';

  const pad = (value) => (value < 10 ? '0' + value : '' + value);

  // 与页面相同的请求封装：param = base64(encodeURIComponent(JSON))
  const encodeParam = (object) => btoa(encodeURIComponent(JSON.stringify(object || {})));
  const post = async (url, object) => {
    const response = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json;charset=utf-8' },
      body: JSON.stringify({
        param: encodeParam(object),
        __permission: { MenuID: '00000000-0000-0000-0000-000000000000', Operate: 'select', Operation: 0 },
        __log: { MenuID: '00000000-0000-0000-0000-000000000000', Logtype: 6, Context: '查询' }
      })
    });
    if (!response.ok) throw new Error('教务请求失败（HTTP ' + response.status + '）');
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); } catch (_) { throw new Error('接口返回非 JSON：' + url); }
    if (!data || typeof data !== 'object') throw new Error('接口返回异常：' + url);
    if (data.state !== 0) throw new Error('接口返回错误(' + data.state + ')：' + (data.message || url));
    return data.data;
  };

  const names = (content, key) => (content || [])
    .filter((item) => item && item.Key === key)
    .map((item) => String(item.Name == null ? '' : item.Name).trim())
    .filter((item) => item !== '');

  // 去掉教室末尾的 [理论] / [实验] / [实践] 标记
  const cleanPlace = (value) => String(value || '').replace(/\s*[\[【][^\[\]【】]*[\]】]\s*$/g, '').trim();

  // 周次解析："1-5,8-13周[1-2节]"、"1-4,7-14周[5-6节][单周]"、"4,7-17周"
  const parseWeeks = (text) => {
    const raw = String(text || '');
    if (!raw) return [];
    const odd = /单周/.test(raw);
    const even = /双周/.test(raw);
    const match = raw.match(/([0-9][0-9,，、\-\s]*)\s*周/);
    if (!match) return [];
    const list = [];
    match[1].replace(/[，、]/g, ',').replace(/\s+/g, '').split(',').forEach((part) => {
      if (!part) return;
      const range = part.match(/^(\d+)-(\d+)$/);
      if (range) {
        const first = parseInt(range[1], 10);
        const last = parseInt(range[2], 10);
        for (let week = Math.min(first, last); week <= Math.max(first, last); week++) list.push(week);
      } else if (/^\d+$/.test(part)) {
        list.push(parseInt(part, 10));
      }
    });
    return Array.from(new Set(list.filter((week) => (odd ? week % 2 === 1 : true)).filter((week) => (even ? week % 2 === 0 : true))))
      .filter((week) => week >= 1 && week <= 60)
      .sort((a, b) => a - b);
  };

  const dayMap = {
    '星期一': 1, '周一': 1, '一': 1,
    '星期二': 2, '周二': 2, '二': 2,
    '星期三': 3, '周三': 3, '三': 3,
    '星期四': 4, '周四': 4, '四': 4,
    '星期五': 5, '周五': 5, '五': 5,
    '星期六': 6, '周六': 6, '六': 6,
    '星期日': 7, '星期天': 7, '周日': 7, '周天': 7, '日': 7, '七': 7
  };

  try {
    const courses = [];
    const index = new Map();
    const merge = (course) => {
      const key = [course.name, course.day, course.startSection, course.endSection, course.position, course.teacher].join('|');
      const hit = index.get(key);
      if (hit) {
        hit.weeks = Array.from(new Set(hit.weeks.concat(course.weeks))).sort((a, b) => a - b);
        return false;
      }
      index.set(key, course);
      courses.push(course);
      return true;
    };

    const slotMap = new Map(); // "1-2" -> 大节起止时间
    const schedule = await post(API_SCHED, { XQKC: '' });
    const days = schedule && schedule.AdjustDays || [];
    if (!days.length) throw new Error('未取到课表数据，请确认已登录并已打开课表页面');

    for (const day of days) {
      const dayNumber = Number(day.WIndex);
      if (!dayNumber || dayNumber < 1 || dayNumber > 7) continue;
      for (const group of Object.keys(day)) {
        const pieces = day[group];
        if (!Array.isArray(pieces)) continue;
        for (const piece of pieces) {
          const startSection = Number(piece.StartSection);
          const endSection = Number(piece.EndSection);
          if (!startSection || !endSection) continue;
          const slotKey = startSection + '-' + endSection;
          if (!slotMap.has(slotKey)) {
            slotMap.set(slotKey, { startSection, endSection, startTime: piece.StartTime || '', endTime: piece.EndTime || '' });
          }
          for (const dto of (piece.Dtos || [])) {
            const content = dto.Content || [];
            const name = names(content, 'Lesson')[0];
            if (!name) continue;
            const weeks = parseWeeks(names(content, 'Time')[0]);
            if (!weeks.length) continue;
            merge({
              name,
              teacher: Array.from(new Set(names(content, 'Teacher'))).join('/'),
              position: cleanPlace(names(content, 'Room')[0]),
              day: dayNumber,
              weeks,
              startSection,
              endSection
            });
          }
        }
      }
    }

    // 实践课表补充：带星期与节次的条目与网格去重合并
    let practiceAdded = 0;
    try {
      const practice = await post(API_PRAC, {});
      for (const entry of (practice || [])) {
        const content = entry.Content || [];
        const name = names(content, 'Lesson')[0];
        if (!name) continue;
        const dayNumber = dayMap[names(content, 'Week')[0]];
        const timeText = names(content, 'Time')[0] || '';
        const sectionMatch = timeText.match(/(\d+)\s*-\s*(\d+)\s*节/);
        const weeks = parseWeeks(timeText);
        if (!dayNumber || !sectionMatch || !weeks.length) continue;
        if (merge({
          name,
          teacher: Array.from(new Set(names(content, 'Teacher'))).join('/'),
          position: cleanPlace(names(content, 'Room')[0]),
          day: dayNumber,
          weeks,
          startSection: parseInt(sectionMatch[1], 10),
          endSection: parseInt(sectionMatch[2], 10)
        })) practiceAdded++;
      }
    } catch (_) { /* 实践课表缺失不影响主课表 */ }

    if (!courses.length) throw new Error('未解析到任何课程');

    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');

    // 学期配置：用当前教学周与该周周一反推开学日
    const maxWeek = courses.reduce((max, course) => Math.max(max, course.weeks[course.weeks.length - 1] || 0), 0);
    let startDate = null;
    let currentWeek = 0;
    try {
      const home = JSON.parse(localStorage.getItem('STUDENT_HOME') || '{}');
      const weekInfo = home.homeData && home.homeData.DQZC || {};
      const monday = String(weekInfo.CurWeekMonday || '').match(/(\d{4})-(\d{2})-(\d{2})/);
      const week = Number(weekInfo.CurWeek || 0);
      if (monday && week > 0) {
        const date = new Date(Number(monday[1]), Number(monday[2]) - 1, Number(monday[3]));
        date.setDate(date.getDate() - (week - 1) * 7);
        startDate = date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
        currentWeek = week;
      }
    } catch (_) { startDate = null; }
    if (!startDate) {
      try {
        const text = ((document.body && document.body.innerText) || '').replace(/\s+/g, '');
        const match = text.match(/第(\d+)教学周(\d{4})-(\d{1,2})-(\d{1,2})/);
        if (match) {
          const week = parseInt(match[1], 10);
          const date = new Date(parseInt(match[2], 10), parseInt(match[3], 10) - 1, parseInt(match[4], 10));
          date.setDate(date.getDate() - (week - 1) * 7);
          startDate = date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
          currentWeek = week;
        }
      } catch (_) { startDate = null; }
    }
    const totalWeeks = Math.max(maxWeek, currentWeek);
    if (startDate && typeof bp.saveCourseConfig === 'function') {
      const savedConfig = await bp.saveCourseConfig(JSON.stringify({
        semesterStartDate: startDate,
        semesterTotalWeeks: totalWeeks
      }));
      if (savedConfig === false || savedConfig === null) throw new Error('学期配置保存失败');
    }

    // 作息：接口给出每个大节的真实起止时间，按节次展开
    const blocks = Array.from(slotMap.values()).sort((a, b) => a.startSection - b.startSection);
    const slots = [];
    for (const block of blocks) {
      for (let number = block.startSection; number <= block.endSection; number++) {
        if (slots.some((slot) => slot.number === number)) continue;
        slots.push({ number, startTime: block.startTime, endTime: block.endTime });
      }
    }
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
