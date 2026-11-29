// 韩山师范学院（树维 EAMS 教务，经 WebVPN 或校内直接访问）课表适配脚本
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

  const pathNow = location.pathname;
  const eamsIdx = pathNow.indexOf('/eams/');
  const basePath = eamsIdx >= 0 ? pathNow.substring(0, eamsIdx) : '';
  const mkUrl = (p) => basePath + p;

  const postText = async (p, body) => {
    const res = await fetch(mkUrl(p), {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
      body
    });
    if (!res.ok) throw new Error('请求 ' + p + ' 失败，状态 ' + res.status);
    return await res.text();
  };

  const getText = async (p) => {
    const res = await fetch(mkUrl(p), { credentials: 'include' });
    if (!res.ok) throw new Error('打开 ' + p + ' 失败，状态 ' + res.status);
    return await res.text();
  };

  try {
    // 1) 课表页：动态读取学生课表 ids 与当前学期 id
    const pageHtml = await getText('/eams/courseTableForStd.action');
    const idsMatch = pageHtml.match(/addInput\(form,"ids","(\d+)"\)/);
    if (!idsMatch) throw new Error('未能从课表页读取学生课表 ids，请先进入教务系统后再试');
    const ids = idsMatch[1];
    let curSem = '';
    const calMatch = pageHtml.match(/semesterCalendar\(\{([^{}]*)\}/);
    if (calMatch) {
      const v = calMatch[1].match(/value:\s*"(\d+)"/);
      if (v) curSem = v[1];
    }

    // 2) 学期列表
    const semText = await postText(
      '/eams/dataQuery.action',
      'tagId=semesterBar&dataType=semesterCalendar&value=' + encodeURIComponent(curSem) + '&empty=false'
    );
    const semBody = semText.match(/semesters:\{([\s\S]*?)\},yearIndex/);
    const semList = [];
    if (semBody) {
      const itemRe = /\{id:(\d+),schoolYear:"([^"]*)",name:"([^"]*)"\}/g;
      let im;
      while ((im = itemRe.exec(semBody[1]))) {
        semList.push({ id: im[1], schoolYear: im[2], name: im[3], order: parseInt(im[1], 10) });
      }
    }
    semList.sort((a, b) => a.order - b.order);
    const cur = semList.filter((s) => s.id === curSem)[0] || semList[semList.length - 1] || null;
    const curYearNum = cur ? parseInt(cur.schoolYear, 10) : new Date().getFullYear();
    let shown = semList.filter((s) => parseInt(s.schoolYear, 10) >= curYearNum - 2);
    if (!shown.length && cur) shown = [cur];
    if (!shown.length) throw new Error('未能读取学期列表');

    const cnTerm = (n) => (n === '1' ? '一' : (n === '2' ? '二' : n));
    const labelOf = (s) => s.schoolYear + '学年 第' + cnTerm(s.name) + '学期';
    const options = shown.map(labelOf);
    let defIdx = 0;
    shown.forEach((s, i) => { if (cur && s.id === cur.id) defIdx = i; });

    let picked = options[defIdx];
    const ans = await bridge.showSingleSelection('选择要导入课表的学期', JSON.stringify(options), defIdx);
    if (ans === null || ans === undefined || ans === -1) {
      toast('用户取消了导入');
      return;
    }
    if (typeof ans === 'string' && options.indexOf(ans) >= 0) picked = ans;
    else if (typeof ans === 'number' && options[ans]) picked = options[ans];

    const target = shown[options.indexOf(picked)] || cur || shown[defIdx];
    const semesterId = target.id;
    const semName = labelOf(target);

    // 3) 整学期课表
    const html = await postText(
      '/eams/courseTableForStd!courseTable.action',
      'ignoreHead=1&setting.kind=std&startWeek=&semester.id=' + encodeURIComponent(semesterId) + '&ids=' + encodeURIComponent(ids)
    );
    if (html.indexOf('new TaskActivity(') < 0) throw new Error(semName + ' 未返回任何排课数据');
    const unitMatch = html.match(/var\s+unitCount\s*=\s*(\d+)/);
    const unitCount = unitMatch ? parseInt(unitMatch[1], 10) : 12;

    const splitArgs = (text) => {
      const out = [];
      let curT = '';
      let q = false;
      for (let i = 0; i < text.length; i++) {
        const c = text.charAt(i);
        if (c === '"') { q = !q; curT += c; continue; }
        if (c === ',' && !q) { out.push(curT.trim()); curT = ''; continue; }
        curT += c;
      }
      if (curT.trim() !== '') out.push(curT.trim());
      return out;
    };
    const unq = (s) => {
      if (s == null) return '';
      let t = String(s).trim();
      if (t.length >= 2 && t.charAt(0) === '"' && t.charAt(t.length - 1) === '"') t = t.substring(1, t.length - 1);
      return t.replace(/\\"/g, '"');
    };
    const cleanName = (s) => s.replace(/\s*[（(][^（）()]*[）)]\s*$/, '').trim() || s;

    const raw = [];
    const parts = html.split('var actTeachers = [');
    for (let bi = 1; bi < parts.length; bi++) {
      const blk = parts[bi];
      const aStart = blk.indexOf('activity = new TaskActivity(');
      if (aStart < 0) continue;
      const arrEnd = blk.indexOf('];');
      const arrText = arrEnd >= 0 ? blk.substring(0, arrEnd) : '';
      const tnames = [];
      const nameRe = /name:"([^"]*)"/g;
      let nm;
      while ((nm = nameRe.exec(arrText))) tnames.push(nm[1]);

      const after = blk.substring(aStart + 'activity = new TaskActivity('.length);
      const aEnd = after.indexOf(');');
      if (aEnd < 0) continue;
      const args = splitArgs(after.substring(0, aEnd));
      if (args.length < 7) continue;
      const name = cleanName(unq(args[3]));
      const room = unq(args[5]);
      const weekStr = unq(args[6]);
      const weeks = [];
      for (let wi = 0; wi < weekStr.length; wi++) if (weekStr.charAt(wi) === '1') weeks.push(wi + 1);
      if (!weeks.length) continue;

      const byDay = {};
      const idxRe = /index\s*=\s*(\d+)\s*\*\s*unitCount\s*\+\s*(\d+)\s*;/g;
      let im2;
      while ((im2 = idxRe.exec(blk))) {
        const d = parseInt(im2[1], 10);
        const s = parseInt(im2[2], 10);
        if (!(d >= 0 && d < 7) || !(s >= 0 && s < unitCount)) continue;
        if (!byDay[d]) byDay[d] = [];
        if (byDay[d].indexOf(s) < 0) byDay[d].push(s);
      }
      Object.keys(byDay).forEach((dk) => {
        const secs = byDay[dk].sort((a, b) => a - b);
        const runs = [];
        let runStart = secs[0];
        let prev = secs[0];
        for (let k = 1; k < secs.length; k++) {
          if (secs[k] === prev + 1) { prev = secs[k]; }
          else { runs.push([runStart, prev]); runStart = prev = secs[k]; }
        }
        runs.push([runStart, prev]);
        runs.forEach((run) => {
          raw.push({
            name,
            teacher: tnames.join('、'),
            position: room,
            day: parseInt(dk, 10) + 1,
            weeks: weeks.slice(),
            startSection: run[0] + 1,
            endSection: run[1] + 1
          });
        });
      });
    }

    const map = new Map();
    raw.forEach((c) => {
      const key = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection].join('|');
      if (!map.has(key)) {
        map.set(key, {
          name: c.name, teacher: c.teacher, position: c.position,
          day: c.day, startSection: c.startSection, endSection: c.endSection, weeks: []
        });
      }
      const targetItem = map.get(key);
      c.weeks.forEach((w) => {
        if (targetItem.weeks.indexOf(w) < 0) targetItem.weeks.push(w);
      });
    });
    const courses = Array.from(map.values()).map((c) => {
      c.weeks.sort((a, b) => a - b);
      return c;
    });
    if (!courses.length) throw new Error(semName + ' 解析出的课程为空');
    courses.sort((a, b) => a.day - b.day || a.startSection - b.startSection);

    const saved = await bridge.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');

    const maxWeek = courses.reduce((m, c) => Math.max(m, ...c.weeks), 0);
    if (maxWeek >= 1 && typeof bridge.saveCourseConfig === 'function') {
      try {
        await bridge.saveCourseConfig(JSON.stringify({
          semesterTotalWeeks: Math.min(60, maxWeek),
          defaultClassDuration: 45,
          defaultBreakDuration: 10,
          firstDayOfWeek: 1
        }));
      } catch (_) {}
    }

    const slotData = [
      ['07:50', '08:35'], ['08:45', '09:30'], ['09:50', '10:35'], ['10:45', '11:30'], ['11:30', '12:15'],
      ['14:00', '14:45'], ['14:55', '15:40'], ['16:00', '16:45'], ['16:55', '17:40'],
      ['19:15', '20:00'], ['20:10', '20:55'], ['21:05', '21:50']
    ];
    if (typeof bridge.savePresetTimeSlots === 'function') {
      await bridge.savePresetTimeSlots(JSON.stringify(slotData.map((s, i) => ({
        number: i + 1, startTime: s[0], endTime: s[1]
      }))));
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
