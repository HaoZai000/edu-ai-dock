// 河南农业大学（青果园 / 金智教务）课表适配脚本
// 课表页与接口均为 GBK 编码，显式解码后再解析表格。
(async () => {
  const bp = window.shiguangBridgePromise;
  const bd = window.shiguangBridge;
  if (!bp || typeof bp.saveImportedCourses !== 'function') throw new Error('拾光桥未就绪，请重试');
  const toast = (msg) => {
    try { if (bd && typeof bd.showToast === 'function') bd.showToast(msg); } catch (_) {}
  };

  const ORIGIN = location.origin;
  const DAY_MAP = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7 };

  const clean = (value) => String(value == null ? '' : value)
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;|&ensp;|&emsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();

  const post = async (path, body) => {
    const response = await fetch(ORIGIN + path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: body || ''
    });
    if (!response.ok) throw new Error('教务请求失败（HTTP ' + response.status + '）');
    return response.text();
  };

  const decode = (buffer) => {
    try { return new TextDecoder('gbk').decode(buffer); } catch (_) { return new TextDecoder('utf-8').decode(buffer); }
  };
  const getText = async (path) => {
    const response = await fetch(ORIGIN + path, { method: 'GET', credentials: 'same-origin' });
    if (!response.ok) throw new Error('教务页面请求失败（HTTP ' + response.status + '）');
    return decode(await response.arrayBuffer());
  };

  const parseWeeks = (spec, parity) => {
    const out = [];
    for (const part of String(spec).split(',')) {
      const text = part.trim();
      if (!text) continue;
      const match = text.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
      if (!match) continue;
      let first = parseInt(match[1], 10);
      let last = match[2] ? parseInt(match[2], 10) : first;
      if (last < first) { const swap = first; first = last; last = swap; }
      for (let week = first; week <= last; week++) {
        if (parity === '单' && week % 2 === 0) continue;
        if (parity === '双' && week % 2 !== 0) continue;
        out.push(week);
      }
    }
    return out;
  };

  try {
    const termRaw = await post('/frame/droplist/getDropLists.action',
      'comboBoxName=StMsXnxqDxDesc&paramValue=&isYXB=0&isCDDW=0&isXQ=0&isDJKSLB=0&isZY=0');
    let terms = [];
    try {
      const parsed = JSON.parse(termRaw);
      if (Array.isArray(parsed)) terms = parsed.filter((item) => item && item.code && item.name);
    } catch (_) { terms = []; }
    if (!terms.length) throw new Error('未能读取学年学期列表，请确认已登录教务系统');

    let currentCode = '';
    let userCode = '';
    try {
      const current = JSON.parse(await post('/jw/common/showYearTerm.action'));
      if (current && current.xn) currentCode = current.xn + '-' + current.xqM;
      if (current && current.userCode) userCode = String(current.userCode);
    } catch (_) { /* 当前学期接口失败不影响手动选择 */ }

    // 默认选中当前学期
    const defaultIndex = Math.max(0, terms.findIndex((item) => item.code === currentCode));
    const picked = await bp.showSingleSelection('选择要导入的学期', JSON.stringify(terms.map((item) => item.name)), defaultIndex);
    if (picked === null || picked === undefined || picked === -1) { toast('已取消导入'); return; }
    const index = Number.isInteger(picked) ? picked : terms.findIndex((item) => item.name === String(picked));
    if (index < 0 || index >= terms.length) throw new Error('没有选择有效学期');
    const term = terms[index];

    const codeParts = String(term.code).split('-');
    const xn = codeParts[0];
    const xq = codeParts.length > 1 ? codeParts[1] : '0';

    // 学号从课表页隐藏域动态读取，读不到再用当前学期接口里的 userCode
    let studentId = '';
    try {
      const page = await getText('/student/xkjg.wdkb.jsp');
      const match = page.match(/id="xh"[^>]*value="(\d+)"/i) || page.match(/name="xh"[^>]*value="(\d+)"/i);
      if (match) studentId = match[1];
    } catch (_) { /* 隐藏域读取失败时回退 userCode */ }
    if (!studentId && userCode) studentId = userCode;
    if (!studentId) throw new Error('未能从课表页面读取学号（隐藏域 xh），无法查询课表');

    const params = btoa('xn=' + xn + '&xq=' + xq + '&xh=' + studentId);
    const html = await getText('/wsxk/xkjg.ckdgxsxdkchj_data10319.jsp?params=' + encodeURIComponent(params));
    if (!html || html.indexOf('<table') < 0) throw new Error('课表接口未返回表格数据（学期：' + term.name + '）');

    const rows = html.match(/<tr[\s\S]*?<\/tr>/gi) || [];
    const merged = new Map();
    const unparsed = [];
    for (const row of rows) {
      const cells = [];
      const cellRe = /<td[^>]*>([\s\S]*?)<\/td>/gi;
      let match;
      while ((match = cellRe.exec(row)) !== null) cells.push(match[1]);
      if (cells.length < 11) continue;

      const nameRaw = clean(cells[2]);
      const nameMatch = nameRaw.match(/^\[[^\]]*\]\s*(.+)$/);
      if (!nameMatch) continue;
      const name = nameMatch[1].trim();
      if (!name) continue;

      const teacher = clean(cells[6]).replace(/^\[[^\]]*\]\s*/, '').trim();
      const timeCell = clean(cells[10]);
      if (!timeCell) { unparsed.push(name + '（无上课时间地点）'); continue; }

      for (const segment of timeCell.split(/[；;]/)) {
        const text = segment.trim();
        if (!text) continue;
        const match = text.match(/^([0-9]+(?:[\-,][0-9]+)*)周(?:\((单|双)\))?\s*(?:周)?([一二三四五六日天])\s*\[\s*(\d+)\s*-\s*(\d+)\s*\]\s*(.*)$/);
        if (!match) { unparsed.push(name + '：' + text); continue; }
        const weeks = parseWeeks(match[1], match[2]);
        if (!weeks.length) { unparsed.push(name + '：' + text); continue; }
        const day = DAY_MAP[match[3]];
        const startSection = parseInt(match[4], 10);
        const endSection = parseInt(match[5], 10);
        const position = (match[6] || '').replace(/[（(]\s*\d+\s*[)）]\s*$/, '').trim();
        const key = [name, teacher, position, day, startSection, endSection].join('|');
        if (!merged.has(key)) {
          merged.set(key, { name, teacher, position, day, startSection, endSection, weeks: new Set() });
        }
        const course = merged.get(key);
        for (const week of weeks) course.weeks.add(week);
      }
    }

    const courses = Array.from(merged.values(), (course) => ({
      name: course.name,
      teacher: course.teacher,
      position: course.position,
      day: course.day,
      startSection: course.startSection,
      endSection: course.endSection,
      weeks: Array.from(course.weeks).sort((a, b) => a - b)
    })).sort((a, b) => a.day - b.day || a.startSection - b.startSection || String(a.name).localeCompare(String(b.name), 'zh'));
    if (!courses.length) {
      throw new Error('课表中未解析出带节次的课程（学期：' + term.name + '）' +
        (unparsed.length ? '；未解析示例：' + unparsed.slice(0, 3).join(' / ') : ''));
    }

    // 作息沿用学校公布的 8 节时间（用户提供）：每节 45 分钟，小节课间 10 分钟，大节间 20 分钟
    const slots = [
      { number: 1, startTime: '08:00', endTime: '08:45' },
      { number: 2, startTime: '08:55', endTime: '09:40' },
      { number: 3, startTime: '10:00', endTime: '10:45' },
      { number: 4, startTime: '10:55', endTime: '11:40' },
      { number: 5, startTime: '14:30', endTime: '15:15' },
      { number: 6, startTime: '15:25', endTime: '16:10' },
      { number: 7, startTime: '16:30', endTime: '17:15' },
      { number: 8, startTime: '17:25', endTime: '18:10' }
    ];

    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');
    if (typeof bp.savePresetTimeSlots !== 'function') throw new Error('拾光桥不支持作息保存');
    const savedSlots = await bp.savePresetTimeSlots(JSON.stringify(slots));
    if (savedSlots === false || savedSlots === null) throw new Error('作息保存失败');
    toast('已导入 ' + courses.length + ' 门课程');
    if (bd && typeof bd.notifyTaskCompletion === 'function') bd.notifyTaskCompletion();
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    toast('导入失败：' + message);
    throw error;
  }
})();
