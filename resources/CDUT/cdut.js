// 成都理工大学（jw.cdut.edu.cn 强智教务）课表适配脚本
(async () => {
  const bp = window.shiguangBridgePromise;
  const bd = window.shiguangBridge;
  if (!bp || typeof bp.saveImportedCourses !== 'function') {
    throw new Error('拾光桥未就绪，请重试');
  }

  function toast(msg) {
    if (bd && typeof bd.showToast === 'function') {
      try { bd.showToast(msg); } catch (_) {}
    }
  }

  try {
    const frame = [...document.querySelectorAll('iframe')].find((f) =>
      (f.getAttribute('src') || '').includes('/jsxsd/xskb/xskb_list.do')
    );
    if (!frame) throw new Error('未找到学期理论课表 iframe，请先打开该页面');

    let doc;
    try { doc = frame.contentDocument; } catch (_) {}
    if (!doc || !doc.querySelector('#xnxq01id')) {
      const r = await fetch(frame.src, { credentials: 'same-origin' });
      if (!r.ok) throw new Error('读取课表失败: ' + r.status);
      doc = new DOMParser().parseFromString(await r.text(), 'text/html');
    }

    const sel = doc.querySelector('#xnxq01id');
    const terms = sel ? [...sel.options].filter((o) => o.value).map((o) => ({ label: o.textContent.trim(), value: o.value })) : [];
    if (!terms.length) throw new Error('页面未提供学期选项');

    const def = Math.max(0, terms.findIndex((x) => x.value === sel.options[sel.selectedIndex]?.value));
    const picked = await bp.showSingleSelection('选择要导入的学期', JSON.stringify(terms.map((x) => x.label)), def);
    if (picked === null || picked === undefined || picked === -1) {
      toast('用户取消了导入');
      return;
    }
    const ix = typeof picked === 'number'
      ? picked
      : terms.findIndex((x) => x.label === picked || x.value === picked);
    const term = terms[ix >= 0 ? ix : def];
    if (!term) throw new Error('未选择有效学期');

    const form = doc.querySelector('#Form1');
    if (!form) throw new Error('课表页面缺少查询表单');
    const data = new FormData(form);
    data.set('xnxq01id', term.value);
    data.set('zc', '');
    if (doc.querySelector('#kbjcmsid')) data.set('kbjcmsid', doc.querySelector('#kbjcmsid').value);

    const url = new URL(frame.getAttribute('src'), location.href);
    const response = await fetch(url.pathname + url.search, {
      method: 'POST',
      body: data,
      credentials: 'same-origin'
    });
    if (!response.ok) throw new Error('读取所选学期课表失败: ' + response.status);

    const page = new DOMParser().parseFromString(await response.text(), 'text/html');
    const table = page.querySelector('#timetable');
    if (!table) throw new Error('响应中没有课表表格');

    const parseSec = (s) => {
      const m = s.match(/\[([^\]]+)节\]/);
      if (!m) return null;
      const a = m[1].match(/\d+/g)?.map(Number) || [];
      return a.length ? { start: Math.min(...a), end: Math.max(...a) } : null;
    };

    const parseWeeks = (s) => {
      const out = new Set();
      const oddOnly = /\(单\)|（单）|单周/.test(s);
      const evenOnly = /\(双\)|（双）|双周/.test(s);
      const raw = s.split('[')[0].replace(/\(周\)|（周）|\(单\)|\(双\)|（单）|（双）|周/g, '').trim();
      for (const p of raw.split(/[,，]/)) {
        const m = p.trim().match(/^(\d+)\s*(?:[-~至]\s*(\d+))?$/);
        if (m) {
          for (let w = +m[1]; w <= +(m[2] || m[1]) && w <= 60; w++) {
            if (oddOnly && w % 2 === 0) continue;
            if (evenOnly && w % 2 === 1) continue;
            out.add(w);
          }
        }
      }
      return [...out].sort((a, b) => a - b);
    };

    const merged = new Map();
    for (const row of [...table.querySelectorAll('tr')].slice(1)) {
      const cells = [...row.querySelectorAll(':scope > td')];
      if (cells.length !== 7) continue;
      for (let day = 1; day <= 7; day++) {
        for (const box of cells[day - 1].querySelectorAll('div.kbcontent')) {
          const fonts = [...box.querySelectorAll('font')];
          for (let i = 0; i < fonts.length; i++) {
            const n = fonts[i];
            if (n.hasAttribute('title') || n.closest('.item-box')) continue;
            const name = n.textContent.replace(/\s+/g, ' ').trim();
            if (!name || /^[-—]+$/.test(name)) continue;
            const tail = fonts.slice(i + 1);
            const teacher = tail.find((x) => x.getAttribute('title') === '教师');
            const wn = tail.find((x) => x.getAttribute('title') === '周次(节次)');
            const room = tail.find((x) => x.getAttribute('title') === '教室');
            if (!teacher || !wn) continue;
            const sec = parseSec(wn.textContent);
            const weeks = parseWeeks(wn.textContent);
            if (!sec || !weeks.length) continue;
            const c = {
              name,
              teacher: teacher.textContent.trim(),
              position: room?.textContent.trim() || '',
              day,
              startSection: sec.start,
              endSection: sec.end,
              weeks
            };
            const key = [name, c.teacher, c.position, day, sec.start, sec.end].join('|');
            if (merged.has(key)) {
              c.weeks = [...new Set([...merged.get(key).weeks, ...weeks])].sort((a, b) => a - b);
            }
            merged.set(key, c);
          }
        }
      }
    }

    const courses = [...merged.values()];
    if (!courses.length) throw new Error('没有解析到课程：请确认响应中含整学期周次数据');

    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');

    const pairs = [
      ['08:10', '08:55'], ['09:00', '09:45'], ['10:15', '11:00'], ['11:05', '11:50'],
      ['14:30', '15:15'], ['15:20', '16:05'], ['16:25', '17:10'], ['17:15', '18:00'],
      ['19:10', '19:55'], ['20:00', '20:45'], ['20:50', '21:35']
    ];
    if (typeof bp.savePresetTimeSlots === 'function') {
      await bp.savePresetTimeSlots(JSON.stringify(pairs.map((x, i) => ({
        number: i + 1, startTime: x[0], endTime: x[1]
      }))));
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
