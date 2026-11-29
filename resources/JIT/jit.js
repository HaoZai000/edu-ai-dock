// 金陵科技学院（jwxt.jit.edu.cn 正方教务）课表适配脚本
(async () => {
  const bridge = window.shiguangBridgePromise;
  const ui = window.shiguangBridge;
  if (!bridge || typeof bridge.saveImportedCourses !== 'function') {
    throw new Error('拾光桥未就绪，请重试');
  }

  const toast = (msg) => {
    if (ui && typeof ui.showToast === 'function') {
      try { ui.showToast(msg); } catch (_) {}
    }
  };

  try {
    const link = [...document.querySelectorAll('a[href]')].find((a) => /xskbcx\.aspx/i.test(a.href));
    const route = link ? link.href : (/xskbcx\.aspx/i.test(location.href) ? location.href : null);
    if (!route) throw new Error('找不到当前课表查询页面链接，请先进入学生个人课表页面');

    const response = await fetch(route, { credentials: 'include' });
    if (!response.ok) throw new Error(`课表页面请求失败：${response.status}`);
    const initialHtml = await response.text();
    const parse = (html) => new DOMParser().parseFromString(html, 'text/html');
    let page = parse(initialHtml);

    const yearSelect = page.querySelector('select[name="xnd"]');
    const termSelect = page.querySelector('select[name="xqd"]');
    if (!yearSelect || !termSelect) throw new Error('页面未提供学年/学期选择框');

    const terms = [];
    for (const year of [...yearSelect.options]) {
      for (const term of [...termSelect.options]) {
        terms.push({ year: year.value, term: term.value, label: `${year.value} 学年第 ${term.value} 学期` });
      }
    }
    const currentYear = yearSelect.value;
    const currentTerm = termSelect.value;
    const defaultIndex = Math.max(0, terms.findIndex((x) => x.year === currentYear && x.term === currentTerm));

    const selectedIndex = await bridge.showSingleSelection(
      '选择要导入的学期',
      JSON.stringify(terms.map((x) => x.label)),
      defaultIndex
    );
    if (selectedIndex === null || selectedIndex === undefined || selectedIndex === -1) {
      toast('用户取消了导入');
      return;
    }
    const target = terms[Number(selectedIndex)];
    if (!target) throw new Error('未选择有效学期');

    const form = page.querySelector('form');
    if (!form) throw new Error('课表页面表单缺失');
    const action = new URL(form.getAttribute('action') || route, route).href;
    const postback = async (html, selectName, value) => {
      const doc = parse(html);
      const f = doc.querySelector('form');
      const data = new URLSearchParams();
      for (const el of [...f.elements]) {
        if (el.name && !['submit', 'button', 'file'].includes(el.type)) data.append(el.name, el.value || '');
      }
      data.set(selectName, value);
      data.set('__EVENTTARGET', selectName);
      data.set('__EVENTARGUMENT', '');
      const r = await fetch(action, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: data.toString()
      });
      if (!r.ok) throw new Error(`学期查询失败：${r.status}`);
      return await r.text();
    };

    let html = initialHtml;
    if (target.year !== currentYear) html = await postback(html, 'xnd', target.year);
    const termOptions = parse(html).querySelector('select[name="xqd"]');
    if (!termOptions || ![...termOptions.options].some((o) => o.value === target.term)) {
      throw new Error('所选学期不在教务系统可选范围内');
    }
    if (target.year !== currentYear || target.term !== currentTerm) {
      html = await postback(html, 'xqd', target.term);
    }

    page = parse(html);
    const table = page.querySelector('#Table1');
    if (!table) throw new Error('所选学期页面中未找到课表网格');

    const occupied = [];
    const cells = [];
    [...table.rows].forEach((row, r) => {
      occupied[r] ||= [];
      let col = 0;
      [...row.cells].forEach((cell) => {
        while (occupied[r][col]) col++;
        const rs = Number(cell.rowSpan || 1);
        const cs = Number(cell.colSpan || 1);
        cells.push({ cell, col });
        for (let y = r; y < r + rs; y++) {
          occupied[y] ||= [];
          for (let x = col; x < col + cs; x++) occupied[y][x] = true;
        }
        col += cs;
      });
    });

    const slots = [
      ['08:30', '09:15'], ['09:20', '10:05'], ['10:25', '11:10'], ['11:15', '12:00'],
      ['13:50', '14:35'], ['14:40', '15:25'], ['15:45', '16:30'], ['16:35', '17:20'],
      ['18:30', '19:15'], ['19:20', '20:05'], ['20:10', '20:55']
    ].map(([startTime, endTime], i) => ({ number: i + 1, startTime, endTime }));

    const weekday = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7 };
    const merged = new Map();
    for (const { cell } of cells) {
      const text = cell.innerText.replace(/\r/g, '').split('\n').map((s) => s.trim()).filter(Boolean);
      const sched = text.find((s) => /周[一二三四五六日]第[\d,，、]+节\{第\d+-\d+周/.test(s));
      const m = sched && sched.match(/周([一二三四五六日])第([\d,，、]+)节\{第(\d+)-(\d+)周(?:\|([单双])周)?\}/);
      if (!m) continue;
      const sections = m[2].split(/[,，、]/).map(Number).filter(Number.isInteger);
      if (!sections.length) continue;
      const name = text[0];
      const teacher = text[2] || '';
      const position = text[3] || '';
      const day = weekday[m[1]];
      const parity = m[5];
      const weeks = [];
      for (let w = Number(m[3]); w <= Number(m[4]) && w <= 60; w++) {
        if (parity === '单' && w % 2 === 0) continue;
        if (parity === '双' && w % 2 === 1) continue;
        weeks.push(w);
      }
      if (!name || !day || !weeks.length) continue;
      const startSection = Math.min(...sections);
      const endSection = Math.max(...sections);
      const key = [name, day, startSection, endSection, position, teacher].join('|');
      if (!merged.has(key)) merged.set(key, { name, teacher, position, day, weeks: [], startSection, endSection });
      const c = merged.get(key);
      c.weeks = [...new Set([...c.weeks, ...weeks])].sort((a, b) => a - b);
    }

    const courses = [...merged.values()];
    if (!courses.length) throw new Error('未能从所选学期解析到有周次的课程，请核对课表页面格式');

    const saved = await bridge.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');

    if (typeof bridge.saveCourseConfig === 'function') {
      const cfg = { semesterTotalWeeks: 20 };
      if (target.year === '2026-2027' && target.term === '1') cfg.semesterStartDate = '2026-08-31';
      try { await bridge.saveCourseConfig(JSON.stringify(cfg)); } catch (_) {}
    }

    if (typeof bridge.savePresetTimeSlots === 'function') {
      await bridge.savePresetTimeSlots(JSON.stringify(slots));
    }

    toast('已导入 ' + courses.length + ' 条课程');
    if (ui && typeof ui.notifyTaskCompletion === 'function') ui.notifyTaskCompletion();
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    if (typeof bridge.showAlert === 'function') {
      try { await bridge.showAlert('导入失败', msg, '知道了'); } catch (_) {}
    }
    toast('导入失败：' + msg);
  }
})();
