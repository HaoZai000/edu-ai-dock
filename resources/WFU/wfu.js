// 潍坊学院（e.wfu.edu.cn 移动教务）课表适配脚本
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

  const query = async (rid, body = '') => {
    const r = await fetch('/api_proxy/cplus/index.php?rid=' + rid, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body
    });
    if (!r.ok) throw new Error('接口 HTTP ' + r.status);
    return await r.json();
  };

  try {
    const calendar = await query('getNowTermWeek');
    const times = await query('getSchoolCalendarByCode');
    if (calendar.code !== '0x000000' || times.code !== '0x000000') {
      throw new Error('校历或作息读取失败');
    }
    const weeks = calendar.data && calendar.data.weeks;
    if (!Array.isArray(weeks) || !weeks.length) throw new Error('教学周历为空');

    const records = [];
    for (const w of weeks) {
      const j = await query('getCurriculumScheduleByWeek', 'week=' + encodeURIComponent(w.value));
      if (j.code === 'CampusController_class_0x00000600000' && Array.isArray(j.data) && j.data.length === 0) continue;
      if (j.code !== '0x000000' || !Array.isArray(j.data)) throw new Error('第' + w.value + '周读取失败：' + j.msg);
      for (const row of j.data) records.push({ row, week: Number(w.value) });
    }
    if (!records.length) throw new Error('没有读取到课程');

    const terms = [...new Set(records.map((x) => x.row.XNXQDM))];
    if (terms.some((x) => !x)) throw new Error('缺少学期标识');

    const selected = await bp.showSingleSelection('选择导入学期', JSON.stringify(terms), 0);
    if (selected === null || selected === undefined || selected === -1) {
      toast('用户取消了导入');
      return;
    }
    const index = Number(selected);
    if (!Number.isInteger(index) || index < 0 || index >= terms.length) throw new Error('已取消学期选择');

    const map = new Map();
    for (const { row: r, week } of records) {
      if (r.XNXQDM !== terms[index]) continue;
      const c = {
        name: r.KCM,
        teacher: r.SKLS || '',
        position: r.JSMC || '',
        day: Number(r.SKXQ),
        startSection: Number(r.KSJC),
        endSection: Number(r.JSJC)
      };
      if (!c.name || !Number.isInteger(c.day) || c.day < 1 || c.day > 7 ||
          !Number.isInteger(c.startSection) || !Number.isInteger(c.endSection) ||
          c.startSection < 1 || c.endSection < c.startSection) {
        throw new Error('课程排课字段异常');
      }
      if (!/^[01]+$/.test(r.SKZC) || r.SKZC[week - 1] !== '1') {
        throw new Error('周课表与周次掩码不一致');
      }
      const key = JSON.stringify(c);
      if (!map.has(key)) map.set(key, { ...c, weeks: [] });
      map.get(key).weeks.push(week);
    }

    const courses = [...map.values()].map((c) => ({
      ...c,
      weeks: [...new Set(c.weeks)].sort((a, b) => a - b)
    }));
    if (!courses.length) throw new Error('所选学期未解析到课程');

    const slots = (Array.isArray(times.data) ? times.data : []).map((t) => ({
      number: Number(t.JCDM),
      startTime: padTime(t.KSSJ),
      endTime: padTime(t.JSSJ)
    })).filter((t) => Number.isInteger(t.number) && t.number > 0 && t.startTime && t.endTime);
    if (!slots.length) throw new Error('作息数据异常');

    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');

    const week1 = weeks.find((w) => Number(w.value) === 1);
    const totalWeeks = Math.min(60, Math.max(...weeks.map((w) => Number(w.value))));
    const config = { semesterTotalWeeks: totalWeeks };
    if (week1 && /^\d{4}-\d{2}-\d{2}/.test(String(week1.ks || ''))) {
      config.semesterStartDate = String(week1.ks).slice(0, 10);
    }
    if (typeof bp.saveCourseConfig === 'function') {
      try { await bp.saveCourseConfig(JSON.stringify(config)); } catch (_) {}
    }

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
