// 广西物流职业技术学院（jw.gxlvtc.edu.cn 金智移动课表）课表适配脚本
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

  const padTime = (t) => {
    const m = String(t || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    return m ? m[1].padStart(2, '0') + ':' + m[2] : '';
  };

  const base = '/jwapp/sys/wdkbMobile/modules/wdkb/';
  const get = async (path) => {
    const r = await fetch(path, { credentials: 'include' });
    if (!r.ok) throw new Error('接口请求失败 ' + r.status + ' ' + path);
    return r.json();
  };
  const unwrap = (x) => (x && x.datas ? x.datas : {});

  try {
    const termsData = unwrap(await get(base + 'xnxqcx.do?SFSY=1&*order=-DM&sf_request_type=ajax'));
    const terms = ((termsData.xnxqcx || {}).rows || []).map((x) => ({ label: x.MC, value: x.DM }));
    if (!terms.length) throw new Error('未读取到学期列表');

    const currData = unwrap(await get(base + 'cxdqxnxq.do?sf_request_type=ajax'));
    const curr = ((currData.cxdqxnxq || {}).rows || [])[0];
    const idx = Math.max(0, terms.findIndex((x) => x.value === (curr && curr.DM)));
    const selected = await bp.showSingleSelection('选择导入学期', JSON.stringify(terms.map((x) => x.label)), idx);
    if (selected === null || selected === undefined || selected === -1) {
      toast('用户取消了导入');
      return;
    }
    const selectedIndex = Number.isInteger(selected) ? selected : terms.findIndex((x) => x.label === selected);
    const term = terms[selectedIndex >= 0 ? selectedIndex : idx];
    if (!term) throw new Error('未选择有效学期');

    const clean = (s) => String(s || '').replace(/^\*/, '').trim();
    const days = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7 };
    const expandWeeks = (s) => {
      const out = [];
      for (const m of String(s || '').matchAll(/(\d+)(?:\s*[-~至]\s*(\d+))?\s*周(?:\s*\(\s*(单|双)\s*\))?/g)) {
        const a = +m[1];
        const b = +(m[2] || m[1]);
        const par = m[3];
        for (let w = a; w <= b && w <= 60; w++) {
          if (!par || (par === '单' ? w % 2 === 1 : w % 2 === 0)) out.push(w);
        }
      }
      return out;
    };

    const parsed = [];
    for (let week = 1; week <= 20; week++) {
      const data = unwrap(await get(base + 'xscxkb.do?XNXQDM=' + encodeURIComponent(term.value) + '&SKZC=' + week + '&sf_request_type=ajax'));
      const rows = (data.xscxkb || {}).rows || [];
      for (const row of rows) {
        const name = clean(row.KCM);
        if (!name) continue;
        const text = String(row.YPSJDD || '');
        const re = /((?:\d+\s*[-~至]\s*\d+\s*周|\d+\s*周)(?:\s*\(\s*(?:单|双)\s*\))?(?:\s*,\s*(?:\d+\s*[-~至]\s*\d+\s*周|\d+\s*周)(?:\s*\(\s*(?:单|双)\s*\))?)*)\s*星期([一二三四五六日天])\s*第\s*(\d+)\s*节\s*[-~至]\s*第\s*(\d+)\s*节([^,]*)/g;
        let m;
        let found = false;
        while ((m = re.exec(text))) {
          found = true;
          const weeks = [...new Set(expandWeeks(m[1]))].sort((a, b) => a - b);
          if (!weeks.length) continue;
          const position = String(m[5] || row.JASMC || '').trim();
          parsed.push({
            name,
            teacher: String(row.SKJS || '').trim(),
            position,
            day: days[m[2]],
            startSection: +m[3],
            endSection: +m[4],
            weeks
          });
        }
        if (!found) {
          const weeks = expandWeeks(row.ZCMC || '');
          const day = +row.SKXQ;
          const start = +row.KSJC;
          const end = +row.JSJC;
          if (weeks.length && day >= 1 && day <= 7 && start > 0 && end >= start) {
            parsed.push({
              name,
              teacher: String(row.SKJS || '').trim(),
              position: String(row.JASMC || '').trim(),
              day,
              startSection: start,
              endSection: end,
              weeks
            });
          }
        }
      }
    }

    const map = new Map();
    for (const c of parsed) {
      if (!c.name || !c.day || !c.startSection || !c.endSection) continue;
      const key = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection].join('|');
      if (!map.has(key)) map.set(key, { ...c, weeks: [...c.weeks] });
      else map.get(key).weeks = [...new Set([...map.get(key).weeks, ...c.weeks])].sort((a, b) => a - b);
    }
    const courses = [...map.values()]
      .filter((c) => c.weeks.length)
      .sort((a, b) => a.day - b.day || a.startSection - b.startSection || a.name.localeCompare(b.name));
    if (!courses.length) throw new Error('整学期逐周查询未解析出课程');

    const slotsData = unwrap(await get(base + 'cxjcsj.do?sf_request_type=ajax'));
    const slotRows = ((slotsData.cxjcsj || {}).rows || [])
      .filter((x) => x.KSSJ && x.JSSJ)
      .sort((a, b) => +a.DM - +b.DM);
    const slots = slotRows
      .map((x) => ({ number: +x.DM, startTime: padTime(x.KSSJ), endTime: padTime(x.JSSJ) }))
      .filter((x) => Number.isInteger(x.number) && x.number > 0 && x.startTime && x.endTime);

    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');

    if (typeof bp.saveCourseConfig === 'function') {
      try {
        await bp.saveCourseConfig(JSON.stringify({
          semesterTotalWeeks: 20,
          defaultClassDuration: 40,
          firstDayOfWeek: 1
        }));
      } catch (_) {}
    }

    if (slots.length && typeof bp.savePresetTimeSlots === 'function') {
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
