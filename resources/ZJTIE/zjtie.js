// 浙江经济职业技术学院（正方移动教务）课表适配脚本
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
    const m = String(t || '').trim().match(/^(\d{1,2}):(\d{2})/);
    return m ? m[1].padStart(2, '0') + ':' + m[2] : '';
  };

  try {
    const base = '/jwglxt';
    const pageText = Array.from(document.scripts).map((s) => s.textContent || '').join('\n');
    const hidden = (id) => document.getElementById(id)?.value || '';
    const xnmCurrent = hidden('xnm_hide');
    const xqmCurrent = hidden('xqm_hide');
    const campus = hidden('xqh_id') || '1';
    const years = Array.from(pageText.matchAll(/x\.push\(\{value:\s*"(\d+)",\s*text:\s*"([^"]+)"\}\)/g), (m) => ({ value: m[1], label: m[2] }));
    const terms = Array.from(pageText.matchAll(/y\.push\(\{value:\s*"(\d+)",\s*text:\s*"([^"]+)"\}\)/g), (m) => ({ value: m[1], label: m[2] }));
    if (!years.length || !terms.length || !xnmCurrent || !xqmCurrent) {
      throw new Error('无法从当前教务页面解析学年学期选项，请打开个人课表页后重试');
    }

    const choices = [];
    for (const year of years) {
      for (const term of terms) {
        choices.push({ value: year.value + '|' + term.value, label: year.label + ' 学年第' + term.label + '学期' });
      }
    }
    const defaultIndex = Math.max(0, choices.findIndex((x) => x.value === xnmCurrent + '|' + xqmCurrent));
    const selected = await bp.showSingleSelection('选择目标学期', JSON.stringify(choices.map((x) => x.label)), defaultIndex);
    if (selected === null || selected === undefined || selected === -1) {
      toast('用户取消了导入');
      return;
    }
    let selectedIndex = Number.isInteger(selected) ? selected : choices.findIndex((x) => x.label === selected);
    if (selectedIndex < 0 || selectedIndex >= choices.length) selectedIndex = defaultIndex;
    const [xnm, xqm] = choices[selectedIndex].value.split('|');

    const post = async (path, data) => {
      const response = await fetch(base + path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: new URLSearchParams(data).toString()
      });
      if (!response.ok) throw new Error('请求失败 ' + path + ': HTTP ' + response.status);
      return response.json();
    };

    const calendar = await post('/kbcx/xskbcxMobile_cxZc.html', { xnm, xqm });
    if (!Array.isArray(calendar) || !calendar.length) throw new Error('所选学期教学周历为空');
    const weeks = Array.from(new Set(calendar.map((x) => Number(x.zs)).filter((x) => Number.isInteger(x) && x > 0 && x <= 60))).sort((a, b) => a - b);
    if (!weeks.length) throw new Error('教学周历没有有效周次');

    const [scheduleSlots, ...weeklyData] = await Promise.all([
      post('/jzgl/skxxMobile_cxRsdjc.html', { xnm, xqm, xqh_id: campus }),
      ...weeks.map((zs) => post('/kbcx/xskbcxMobile_cxXsgrkb.html', { xnm, xqm, zs, kblx: '1', doType: 'app' }))
    ]);

    const merged = new Map();
    weeklyData.forEach((data, index) => {
      for (const row of (data.kbList || [])) {
        const name = String(row.kcmc || '').trim();
        const day = Number(row.xqj);
        const sections = String(row.jcs || row.jcor || row.jc || '').match(/\d+/g)?.map(Number) || [];
        if (!name || day < 1 || day > 7 || !sections.length) continue;
        const startSection = Math.min(...sections);
        const endSection = Math.max(...sections);
        const teacher = String(row.xm || row.jsxm || '').trim();
        const position = String(row.cdmc || row.cdbh || '').trim();
        const key = [name, day, startSection, endSection, teacher, position].join('\u001f');
        if (!merged.has(key)) merged.set(key, { name, teacher, position, day, startSection, endSection, weeks: [] });
        const entry = merged.get(key);
        const week = weeks[index];
        if (!entry.weeks.includes(week)) entry.weeks.push(week);
      }
    });

    const courses = Array.from(merged.values()).map((c) => ({ ...c, weeks: c.weeks.sort((a, b) => a - b) }));
    if (!courses.length) throw new Error('目标学期接口未返回可导入的定时课程');
    if (!Array.isArray(scheduleSlots) || !scheduleSlots.length) throw new Error('教务接口未返回作息时间');

    const slots = scheduleSlots
      .map((x) => ({ number: Number(x.jcmc), startTime: padTime(x.qssj), endTime: padTime(x.jssj) }))
      .filter((x) => Number.isInteger(x.number) && x.number > 0 && x.startTime && x.endTime);

    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');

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
