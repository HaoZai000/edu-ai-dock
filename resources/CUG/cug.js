// 中国地质大学（武汉）本科正方教务课表适配脚本
// 统一身份认证进入教务后打开课表页；学年/学期与课程均取自整学期接口，不用单周网格。
(async () => {
  const bp = window.shiguangBridgePromise;
  const bd = window.shiguangBridge;
  if (!bp || typeof bp.saveImportedCourses !== 'function') throw new Error('拾光桥未就绪，请重试');
  const toast = (msg) => {
    try { if (bd && typeof bd.showToast === 'function') bd.showToast(msg); } catch (_) {}
  };

  // 兼容 /jwglxt/ 部署在子路径的情况
  const here = new URL(location.href);
  const base = here.pathname.includes('/jwglxt/')
    ? here.pathname.split('/jwglxt/')[0] + '/jwglxt/'
    : '/jwglxt/';

  const post = async (path, body) => {
    const response = await fetch(base + path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body
    });
    if (!response.ok) throw new Error('教务请求失败（HTTP ' + response.status + '）');
    const text = await response.text();
    try { return JSON.parse(text); } catch (_) { throw new Error('教务返回内容不是 JSON，请确认已登录'); }
  };

  // 正方 zcd："1-8周,10-16周(双)"、"1,3,5周" 等，按单双周实际展开。
  const parseWeeks = (raw) => {
    const weeks = new Set();
    for (const part of String(raw || '').split(/[,，]/)) {
      const text = part.trim();
      if (!text) continue;
      const range = text.match(/第?\s*(\d+)\s*(?:-|至|到)\s*(\d+)\s*周?\s*(?:\((单|双)\))?/);
      const single = text.match(/第?\s*(\d+)\s*周/);
      if (range) {
        const parity = range[3];
        for (let week = +range[1]; week <= +range[2]; week++) {
          if (parity && (parity === '单' ? week % 2 === 0 : week % 2 === 1)) continue;
          weeks.add(week);
        }
      } else if (single) {
        weeks.add(+single[1]);
      }
    }
    return Array.from(weeks).filter((week) => week >= 1 && week <= 60).sort((a, b) => a - b);
  };

  try {
    const page = await fetch(base + 'kbcx/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151&layout=default', { credentials: 'same-origin' });
    if (!page.ok) throw new Error('无法读取课表页（HTTP ' + page.status + '）');
    const doc = new DOMParser().parseFromString(await page.text(), 'text/html');

    const options = (selector) => {
      const el = doc.querySelector(selector);
      if (!el || !el.options) return [];
      const out = [];
      for (let i = 0; i < el.options.length; i++) {
        const value = String(el.options[i].value || '').trim();
        if (value) out.push({ value, label: String(el.options[i].text || '').trim(), selected: i === el.selectedIndex });
      }
      return out;
    };
    const years = options('select[name="xnm"],#xnm');
    const terms = options('select[name="xqm"],#xqm');
    if (!years.length || !terms.length) throw new Error('课表页没有学年学期下拉，请确认已登录教务');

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

    const data = await post(
      'schedule/student-schedule.jsp?gnmkdm=N2151',
      new URLSearchParams({ xnm: term.xnm, xqm: term.xqm, kzlx: 'ck', xsdm: '', kclbdm: '', kclxdm: '' }).toString()
    );
    if (!data || !Array.isArray(data.kbList)) throw new Error('教务未返回整学期课程列表');

    const merged = new Map();
    let skipped = 0;
    for (const row of data.kbList) {
      const name = String(row.kcmc || '').trim();
      const day = Number(row.xqj);
      const sections = String(row.jcs || row.jc || '').match(/\d+/g)?.map(Number) || [];
      const weeks = parseWeeks(row.zcd);
      if (!name || day < 1 || day > 7 || !sections.length || !weeks.length) { skipped++; continue; }
      const startSection = Math.min(...sections);
      const endSection = Math.max(...sections);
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

    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');
    toast('已导入 ' + courses.length + ' 门课程');
    if (bd && typeof bd.notifyTaskCompletion === 'function') bd.notifyTaskCompletion();
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    toast('导入失败：' + message);
    throw error;
  }
})();
