// 运城职业技术大学（正方教务 V9）课表适配脚本
// 读取个人课表页当前选中的学年学期；校区作息来自教务节次接口，非基准作息自动转为自定义时间。
(async () => {
  const bp = window.shiguangBridgePromise;
  const bd = window.shiguangBridge;
  if (!bp || typeof bp.saveImportedCourses !== 'function') throw new Error('拾光桥未就绪，请重试');
  const toast = (msg) => {
    try { if (bd && typeof bd.showToast === 'function') bd.showToast(msg); } catch (_) {}
  };

  const query = async (name, params) => {
    const response = await fetch('/jwglxt/kbcx/xskbcx_cx' + name + '.html?gnmkdm=N253508', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      body: new URLSearchParams(params)
    });
    if (!response.ok) throw new Error('教务查询失败：HTTP ' + response.status);
    try { return await response.json(); } catch (_) { throw new Error('教务未返回课表数据，请确认已登录'); }
  };

  const parseWeeks = (raw) => {
    const text = String(raw == null ? '' : raw).replace(/\s/g, '').replace(/（/g, '(').replace(/）/g, ')');
    const weeks = new Set();
    for (const part of text.split(/[,，、]/)) {
      const match = /^(?:第)?(\d+)(?:[-–—至](\d+))?周?(?:\(([单双])周?\))?$/.exec(part);
      if (!match) throw new Error('无法识别教务周次：' + text);
      const first = Number(match[1]);
      const last = Number(match[2] == null ? match[1] : match[2]);
      if (first < 1 || last < first || last > 60) throw new Error('教务周次超出范围：' + text);
      for (let week = first; week <= last; week++) {
        if (!match[3] || week % 2 === (match[3] === '单' ? 1 : 0)) weeks.add(week);
      }
    }
    if (!weeks.size) throw new Error('教务返回空周次');
    return weeks;
  };

  try {
    const xnm = document.querySelector('#xnm')?.value;
    const xqm = document.querySelector('#xqm')?.value;
    if (!/^\d{4}$/.test(xnm || '') || !/^\d+$/.test(xqm || '')) throw new Error('请在个人课表页选择学年、学期后重试');
    const term = { xnm, xqm };

    const data = await query('Xsgrkb', { ...term, kzlx: 'ck', xsdm: document.querySelector('#xsdm')?.value || '' });
    if (String(data?.xnxqsfkz) === 'true' || String(data?.xkkg) === 'false' || String(data?.jfckbkg) === 'false') {
      throw new Error('教务尚未开放所选学期课表');
    }
    if (String(data?.xsxx?.XNM) !== xnm || String(data?.xsxx?.XQM) !== xqm || !Array.isArray(data.kbList)) {
      throw new Error('教务未返回对应学期的课表');
    }
    if (!data.kbList.length) throw new Error('所选学期没有固定节次的课程');

    const counts = new Map();
    for (const row of data.kbList) {
      if (!row.xqh_id) throw new Error('教务记录缺少校区标识');
      counts.set(row.xqh_id, (counts.get(row.xqh_id) || 0) + 1);
    }

    const byCampus = new Map();
    const variants = new Map();
    const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    for (const [campus, count] of counts) {
      const rows = await query('Rjc', { ...term, xqh_id: campus });
      if (!Array.isArray(rows) || !rows.length) throw new Error('教务未提供校区节次时间');
      const slots = new Map();
      for (const row of rows) {
        const number = Number(row.jcmc);
        const startTime = row.qssj;
        const endTime = row.jssj;
        if (!Number.isInteger(number) || number < 1 || slots.has(number) || !clock.test(startTime) || !clock.test(endTime) || startTime >= endTime) {
          throw new Error('教务作息数据有误');
        }
        slots.set(number, { number, startTime, endTime });
      }
      const list = Array.from(slots.values()).sort((a, b) => a.number - b.number);
      const key = JSON.stringify(list);
      byCampus.set(campus, slots);
      if (!variants.has(key)) variants.set(key, { slots, list, count: 0 });
      variants.get(key).count += count;
    }
    const primary = Array.from(variants.values()).sort((a, b) => b.count - a.count)[0];

    const merged = new Map();
    for (const row of data.kbList) {
      const name = String(row.kcmc || '').trim();
      const teacher = String(row.xm || '').trim();
      const position = String(row.cdmc || '').trim();
      const day = Number(row.xqj);
      const range = /^(\d+)(?:-(\d+))?$/.exec(String(row.jcs || '').trim());
      if (!name || !Number.isInteger(day) || day < 1 || day > 7 || !range) {
        throw new Error('缺少明确的课程名、星期或节次：' + name);
      }
      const startSection = +range[1];
      const endSection = +(range[2] == null ? range[1] : range[2]);
      const slots = byCampus.get(row.xqh_id);
      if (startSection < 1 || endSection < startSection || endSection > slots.size) {
        throw new Error('课程节次超出作息范围：' + name);
      }
      let preset = true;
      for (let index = startSection; index <= endSection; index++) {
        const actual = slots.get(index);
        const reference = primary.slots.get(index);
        if (!actual) throw new Error('课程缺少对应的节次时间：' + name);
        if (actual.startTime !== reference?.startTime || actual.endTime !== reference?.endTime) preset = false;
      }
      // 非基准校区的节次时间转成自定义时间，避免排到错误的作息模板
      const timing = preset
        ? { startSection, endSection }
        : { isCustomTime: true, customStartTime: slots.get(startSection).startTime, customEndTime: slots.get(endSection).endTime };
      const key = JSON.stringify([name, teacher, position, day, timing]);
      if (!merged.has(key)) merged.set(key, { name, teacher, position, day, ...timing, weeks: new Set() });
      for (const week of parseWeeks(row.zcd)) merged.get(key).weeks.add(week);
    }

    const courses = Array.from(merged.values(), (row) => ({
      ...row,
      weeks: Array.from(row.weeks).sort((a, b) => a - b)
    }));
    if (!courses.length) throw new Error('所选学期没有解析到课程');

    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');
    if (typeof bp.savePresetTimeSlots !== 'function') throw new Error('拾光桥不支持作息保存');
    const savedSlots = await bp.savePresetTimeSlots(JSON.stringify(primary.list));
    if (savedSlots === false || savedSlots === null) throw new Error('作息保存失败');

    for (const row of [...(data.sjkList || []), ...(data.jxhjkcList || [])]) {
      toast((row.kcmc || '实践或教学环节') + ' ' + (row.qsjsz || '') + ' 未排入常规课表，请以教务安排为准');
    }
    toast('已导入 ' + courses.length + ' 门课程');
    if (bd && typeof bd.notifyTaskCompletion === 'function') bd.notifyTaskCompletion();
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    toast('导入失败：' + message);
    throw error;
  }
})();
