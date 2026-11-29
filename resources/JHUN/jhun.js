// 江汉大学（jwxt.jhun.edu.cn 门户课表）课表适配脚本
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
    const opts = ['2026-2027学年第一学期'];
    const picked = await bp.showSingleSelection('选择学期', JSON.stringify(opts), 0);
    if (picked === null || picked === undefined || picked === -1) {
      toast('用户取消了导入');
      return;
    }

    const res = await fetch('/frame/desk/showLessonScheduleInfosV14.action?xn=2026&xq=0', {
      method: 'POST',
      credentials: 'same-origin'
    });
    if (!res.ok) throw new Error('课表请求失败：' + res.status);
    const html = await res.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const out = new Map();

    for (const box of doc.querySelectorAll('div[id^="weekly"]')) {
      const m = box.id.match(/^weekly0?(\d+)_(\d+)$/);
      if (!m) continue;
      const day = Number(m[1]);
      if (day < 1 || day > 7) continue;
      const lis = [...box.querySelectorAll('li')].map((x) => x.textContent.trim());
      for (let i = 0; i + 3 < lis.length; i += 5) {
        const val = (k) => (lis[i + k] ? lis[i + k].replace(/^[^：:]*[：:]\s*/, '').trim() : '');
        const name = val(0);
        const teacher = val(1);
        const when = val(2);
        const position = val(3);
        if (!name || !when) continue;

        const wm = when.match(/\[([^\]]+)周\]/);
        if (!wm) continue;
        const oddOnly = /\(单\)|（单）|单/.test(wm[1]);
        const evenOnly = /\(双\)|（双）|双/.test(wm[1]);
        const weeks = [];
        for (const part of wm[1].replace(/[^0-9,\-]/g, '').split(',')) {
          const mm = part.match(/^(\d+)(?:-(\d+))?$/);
          if (mm) {
            for (let w = +mm[1]; w <= +(mm[2] || mm[1]) && w <= 60; w++) {
              if (oddOnly && w % 2 === 0) continue;
              if (evenOnly && w % 2 === 1) continue;
              weeks.push(w);
            }
          }
        }
        const sm = when.match(/\[(\d+)(?:-(\d+))?节\]/);
        if (!sm || !weeks.length) continue;
        const start = +sm[1];
        const end = +(sm[2] || sm[1]);
        const key = [name, teacher, position, day, start, end].join('|');
        if (!out.has(key)) out.set(key, { name, teacher, position, day, weeks: new Set(), startSection: start, endSection: end });
        for (const w of weeks) out.get(key).weeks.add(w);
      }
    }

    const courses = [...out.values()].map((c) => ({ ...c, weeks: [...c.weeks].sort((a, b) => a - b) }));
    if (!courses.length) throw new Error('未从完整学期响应解析到课程，已停止导入');

    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');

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
