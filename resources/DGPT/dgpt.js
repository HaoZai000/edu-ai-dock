// 东莞职业技术学院（强智教务）学期理论课表适配脚本
// 入口为已登录的强智教务；读取学期理论课表全部周次，不使用个人课表单周展示。
(async () => {
  const bp = window.shiguangBridgePromise;
  const bd = window.shiguangBridge;
  if (!bp || typeof bp.saveImportedCourses !== 'function') throw new Error('拾光桥未就绪，请重试');
  const toast = (msg) => {
    try { if (bd && typeof bd.showToast === 'function') bd.showToast(msg); } catch (_) {}
  };

  const path = '/jsxsd/xskb/xskb_list.do';
  const parser = new DOMParser();
  const clean = (value) => (value || '').replace(/\s+/g, ' ').trim();
  const weekdays = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];
  const slotNames = '一二三四五六';

  const readPage = async (url, options = {}) => {
    const response = await fetch(url, { credentials: 'same-origin', ...options });
    if (!response.ok) throw new Error('教务查询失败（HTTP ' + response.status + '）');
    return parser.parseFromString(await response.text(), 'text/html');
  };

  const parseWeeks = (text) => {
    const parts = text.replace(/\s/g, '').replace(/[，、]/g, ',')
      .replace(/（/g, '(').replace(/）/g, ')').replace(/[—–~～－]/g, '-')
      .replace(/\(周\)/g, '').split(',');
    const weeks = new Set();
    for (const part of parts) {
      const match = part.match(/^第?(\d+)(?:-(\d+))?周?(?:\(([单双])周?\)|([单双])周)?$/);
      if (!match) throw new Error('无法解析周次 ' + text);
      const first = Number(match[1]);
      const last = Number(match[2] || match[1]);
      const parity = match[3] || match[4];
      if (first < 1 || last < first || last > 60) throw new Error('周次超出范围 ' + text);
      for (let week = first; week <= last; week++) {
        if (!parity || week % 2 === (parity === '单' ? 1 : 0)) weeks.add(week);
      }
    }
    if (!weeks.size) throw new Error('周次为空 ' + text);
    return weeks;
  };

  try {
    const initial = await readPage(path);
    const select = initial.querySelector('#xnxq01id');
    if (!select || !select.value) throw new Error('未读取到学期选项，请确认教务登录状态');
    const terms = Array.from(select.options).filter((option) => option.value);
    const defaultIndex = terms.findIndex((option) => option.value === select.value);
    const choice = await bp.showSingleSelection(
      '选择要导入的学期', JSON.stringify(terms.map((option) => clean(option.textContent))), defaultIndex
    );
    if (choice === null || choice === undefined || choice === '' || Number(choice) === -1) { toast('已取消导入'); return; }
    const term = terms[Number(choice)];
    if (!term) throw new Error('未识别所选学期');

    let page = initial;
    if (term.value !== select.value || initial.querySelector('#zc')?.value !== '') {
      const form = initial.querySelector('#Form1');
      if (!form) throw new Error('未找到学期课表查询表单');
      const params = new URLSearchParams(new FormData(form));
      params.set('xnxq01id', term.value);
      params.set('zc', '');
      page = await readPage(path, { method: 'POST', body: params });
    }
    if (page.querySelector('#xnxq01id')?.value !== term.value || page.querySelector('#zc')?.value !== '') {
      throw new Error('教务未返回所选学期的全部周次');
    }

    const table = page.querySelector('#kbtable');
    if (!table || !table.rows.length) throw new Error('未找到学期课表');
    const rows = Array.from(table.rows);
    const dayColumns = Array.from(rows.shift().cells, (cell) => weekdays.indexOf(clean(cell.textContent)) + 1);
    if (dayColumns.length !== 8 || new Set(dayColumns.filter(Boolean)).size !== 7) throw new Error('无法确认课表星期列');

    const timeSlots = [];
    const grouped = new Map();
    for (const row of rows) {
      const heading = clean(row.cells[0]?.textContent);
      const slot = heading.match(/^(第([一二三四五六])大节)\s*(\d{2}:\d{2})\s*-\s*(\d{2}:\d{2})$/);
      if (!slot) {
        if (row.querySelector('.kbcontent')) throw new Error('无法确认大节作息 ' + heading);
        continue;
      }
      const number = slotNames.indexOf(slot[2]) + 1;
      if (row.cells.length !== dayColumns.length || timeSlots.some((item) => item.number === number)) {
        throw new Error('课表大节网格结构异常');
      }
      timeSlots.push({ number, name: slot[1], startTime: slot[3], endTime: slot[4] });
      for (const [column, cell] of Array.from(row.cells).entries()) {
        const day = dayColumns[column];
        if (!day) continue;
        for (const detail of cell.querySelectorAll('div.kbcontent')) {
          for (const fragment of detail.innerHTML.split(/-{5,}\s*<br\s*\/?\s*>/i)) {
            const block = parser.parseFromString(fragment, 'text/html').body;
            if (!clean(block.textContent)) continue;
            const nameParts = [];
            for (const node of block.childNodes) {
              if (node.nodeType === 1 && node.tagName !== 'BR') break;
              nameParts.push(node.textContent);
            }
            const name = clean(nameParts.join(''));
            const teacher = clean(block.querySelector('[title="老师"]')?.textContent);
            const position = clean(block.querySelector('[title="教室"]')?.textContent);
            const time = clean(block.querySelector('[title="周次(节次)"]')?.textContent);
            const timing = time.match(/^(.+?)\s*\[\s*(\d+)\s*-\s*(\d+)\s*节\s*\]$/);
            if (!name || !timing) throw new Error('课程名、周次或节次无法解析 ' + name);
            if (Number(timing[2]) !== number * 2 - 1 || Number(timing[3]) !== number * 2) {
              throw new Error('课程节次与大节作息不匹配 ' + name + ' ' + time);
            }
            const key = JSON.stringify([name, teacher, position, day, number]);
            if (!grouped.has(key)) {
              grouped.set(key, { name, teacher, position, day, startSection: number, endSection: number, weeks: new Set() });
            }
            for (const week of parseWeeks(timing[1])) grouped.get(key).weeks.add(week);
          }
        }
      }
    }
    if (timeSlots.length !== 6) throw new Error('未取得完整的六个大节作息');
    if (!grouped.size) throw new Error('该学期没有可导入的排课');
    timeSlots.sort((a, b) => a.number - b.number);

    const courses = Array.from(grouped.values(), (course) => ({
      ...course,
      weeks: Array.from(course.weeks).sort((a, b) => a - b)
    })).sort((a, b) => a.day - b.day || a.startSection - b.startSection || a.name.localeCompare(b.name, 'zh'));

    // 当前学期时从页面（含 iframe）读取教务公布的总周数
    let totalWeeks = 0;
    if (term.value === select.value) {
      const documents = [document];
      for (const frame of document.querySelectorAll('iframe')) {
        if (frame.contentDocument) documents.push(frame.contentDocument);
      }
      for (const doc of documents) {
        const match = clean(doc.querySelector('#li_showWeek')?.textContent).match(/第\s*\d+\s*周\s*\/\s*(\d+)\s*周/);
        if (match) { totalWeeks = Number(match[1]); break; }
      }
    }
    const latestWeek = Math.max(...courses.flatMap((course) => course.weeks));

    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('拾光未接受课程数据');
    if (totalWeeks >= latestWeek && totalWeeks <= 60) {
      if (typeof bp.saveCourseConfig === 'function') {
        const savedConfig = await bp.saveCourseConfig(JSON.stringify({ semesterTotalWeeks: totalWeeks }));
        if (savedConfig === false || savedConfig === null) throw new Error('学期配置保存失败');
      }
    }
    if (typeof bp.savePresetTimeSlots === 'function') {
      const savedSlots = await bp.savePresetTimeSlots(JSON.stringify(timeSlots));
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
