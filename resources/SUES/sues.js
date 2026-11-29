// 上海工程技术大学（jxfw.sues.edu.cn 树维新教务）课表适配脚本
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

  try {
    const windows = [];
    const scan = (win) => {
      try {
        if (!win || windows.includes(win)) return;
        windows.push(win);
        for (let i = 0; i < win.frames.length; i++) scan(win.frames[i]);
      } catch (_) {}
    };
    scan(window);

    let pageDoc = null;
    let semesterSelect = null;
    for (const w of windows) {
      try {
        const d = w.document;
        if (/课表/.test(d.body?.innerText || '') && /全部周次/.test(d.body?.innerText || '')) {
          pageDoc = d;
          semesterSelect = Array.from(d.querySelectorAll('select')).find((s) =>
            Array.from(s.options).some((o) => /学期/.test(o.text))
          );
          break;
        }
      } catch (_) {}
    }
    if (!pageDoc) throw new Error('未找到已打开的我的课表页面，请先进入课表并等待加载完成');

    let semesterId = null;
    if (semesterSelect && semesterSelect.options.length) {
      const options = Array.from(semesterSelect.options).filter((o) =>
        o.value && /\d{4}.*学年第.*学期/.test(o.text.trim())
      );
      if (options.length) {
        const selected = Math.max(0, options.findIndex((o) => o.selected));
        const choice = await bp.showSingleSelection(
          '选择要导入的学期',
          JSON.stringify(options.map((o) => o.text.trim())),
          selected
        );
        if (choice === null || choice === undefined || choice === -1) {
          toast('用户取消了导入');
          return;
        }
        const chosen = options[Number.isInteger(choice) ? choice : selected];
        if (!chosen) throw new Error('学期选择无效');
        semesterId = chosen.value;
      }
    }

    let observedUrl = '';
    for (const w of windows) {
      try {
        const hit = w.performance.getEntriesByType('resource')
          .map((e) => e.name)
          .reverse()
          .find((u) => /\/student\/for-std\/course-table\/get-data\?/.test(u));
        if (hit) { observedUrl = hit; break; }
      } catch (_) {}
    }
    if (!observedUrl) throw new Error('未找到课表页面已发出的 get-data 请求，无法动态读取数据参数');

    const params = new URL(observedUrl, location.href).searchParams;
    if (!semesterId) semesterId = params.get('semesterId');
    const dataId = params.get('dataId');
    if (!semesterId || !dataId) throw new Error('课表接口运行时参数不完整');

    const base = '/student/for-std/course-table';
    const [semesterRes, tableRes] = await Promise.all([
      fetch(`/student/ws/semester/get/${encodeURIComponent(semesterId)}`, { credentials: 'same-origin' }),
      fetch(`${base}/semester/${encodeURIComponent(semesterId)}/print-data?semesterId=${encodeURIComponent(semesterId)}&hasExperiment=true`, { credentials: 'same-origin' })
    ]);
    if (!semesterRes.ok || !tableRes.ok) {
      throw new Error(`教务接口请求失败：semester=${semesterRes.status}, print-data=${tableRes.status}`);
    }
    const [semester, table] = await Promise.all([semesterRes.json(), tableRes.json()]);
    const rows = (table.studentTableVms || []).flatMap((v) => v.activities || []);
    if (!rows.length) throw new Error('所选学期没有排课活动，未导入');

    const grouped = new Map();
    for (const r of rows) {
      const weeks = Array.from(new Set((r.weekIndexes || []).map(Number).filter((n) => Number.isInteger(n) && n > 0 && n <= 60))).sort((a, b) => a - b);
      const day = Number(r.weekday);
      const start = String(r.startTime || '').match(/^(\d{1,2}:\d{2})/);
      const end = String(r.endTime || '').match(/^(\d{1,2}:\d{2})/);
      if (!r.courseName || day < 1 || day > 7 || !weeks.length || !start || !end) continue;
      const teacher = Array.isArray(r.teachers) ? r.teachers.filter(Boolean).join('/') : '';
      const position = [r.campus, r.room].filter(Boolean).join(' ');
      const startSec = Number(r.startUnit);
      const endSec = Number(r.endUnit);
      const hasSecs = Number.isInteger(startSec) && startSec > 0 && Number.isInteger(endSec) && endSec >= startSec;
      const key = JSON.stringify([r.courseName, day, position, teacher, start[1], end[1], hasSecs ? startSec : null, hasSecs ? endSec : null]);
      if (!grouped.has(key)) {
        const entry = {
          name: r.courseName,
          teacher,
          position,
          day,
          weeks: [],
          isCustomTime: true,
          customStartTime: start[1].padStart(5, '0'),
          customEndTime: end[1].padStart(5, '0')
        };
        if (hasSecs) {
          entry.startSection = startSec;
          entry.endSection = endSec;
        }
        grouped.set(key, entry);
      }
      const target = grouped.get(key);
      target.weeks = Array.from(new Set(target.weeks.concat(weeks))).sort((a, b) => a - b);
    }

    const courses = Array.from(grouped.values());
    if (!courses.length) throw new Error('接口活动中未找到带真实时间的有效排课');

    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');

    const startDate = String(semester.startDate || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(startDate) && typeof bp.saveCourseConfig === 'function') {
      try { await bp.saveCourseConfig(JSON.stringify({ semesterStartDate: startDate })); } catch (_) {}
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
