// 内蒙古机电职业技术学院（jwxt.imtcme.edu.cn 金智教务班级课表）课表适配脚本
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

  const base = '/jwapp/sys/kcbcx/';
  const post = async (path, body = '') => {
    const r = await fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body,
      credentials: 'same-origin'
    });
    if (!r.ok) throw new Error('接口请求失败 ' + path + ' ' + r.status);
    return r.json();
  };
  const unwrap = (j, key) => {
    const x = j && j.datas && j.datas[key];
    if (!x) throw new Error('接口缺少数据 ' + key);
    return x.rows || [];
  };

  try {
    const pageText = document.body ? document.body.innerText : '';
    let m = pageText.match(/班级\s*[：:]\s*[^\n(]*\((\d{6,})\)/);
    if (!m) m = pageText.match(/\((\d{8})\)/);
    if (!m) throw new Error('当前页面未能识别班级代码，请先打开班级课表页面');
    const classId = m[1];

    const terms = unwrap(await post('modules/bjkcb/dqxnxq.do'), 'dqxnxq').filter((x) => x.DM);
    if (!terms.length) throw new Error('未读取到可用学期');
    const labels = terms.map((x) => x.MC || x.DM);

    let chosen = 0;
    if (terms.length > 1) {
      const picked = await bp.showSingleSelection('选择导入学期', JSON.stringify(labels), 0);
      if (picked === null || picked === undefined || picked === -1) {
        toast('用户取消了导入');
        return;
      }
      if (typeof picked === 'number') chosen = picked;
      else if (typeof picked === 'string') {
        const idx = labels.indexOf(picked);
        if (idx >= 0) chosen = idx;
        else {
          const n = Number(picked);
          if (Number.isInteger(n) && n >= 0 && n < terms.length) chosen = n;
        }
      }
    }
    const term = terms[chosen] || terms[0];

    const scheduleBody = 'requestParamStr=' + encodeURIComponent(JSON.stringify({ XNXQDM: term.DM, BJDM: classId }));
    const result = await post('KbcxController/querybjkb.do', scheduleBody);
    const rows = unwrap(result, 'querybjkb');
    if (!rows.length) throw new Error('所选学期班级课表为空');

    const slotsRaw = unwrap(await post('modules/jshkcb/jcjc.do'), 'jcjc')
      .filter((x) => x.KSSJ && x.JSSJ)
      .sort((a, b) => Number(a.DM) - Number(b.DM));
    const preset = slotsRaw
      .map((x) => ({ number: Number(x.DM), startTime: padTime(x.KSSJ), endTime: padTime(x.JSSJ) }))
      .filter((x) => Number.isInteger(x.number) && x.number > 0 && x.startTime && x.endTime);

    const parseWeeks = (s) => {
      const out = new Set();
      String(s || '').split(/[,，]/).forEach((part) => {
        const odd = /\(单\)|（单）|单周/.test(part);
        const even = /\(双\)|（双）|双周/.test(part);
        const mm = part.match(/(\d+)\s*(?:-|—|至)\s*(\d+)\s*周/);
        if (mm) {
          for (let i = Number(mm[1]); i <= Number(mm[2]) && i <= 60; i++) {
            if (odd && i % 2 === 0) continue;
            if (even && i % 2 === 1) continue;
            out.add(i);
          }
          return;
        }
        const one = part.match(/(\d+)\s*周/);
        if (one) out.add(Number(one[1]));
      });
      return [...out].filter((x) => x > 0).sort((a, b) => a - b);
    };

    const map = new Map();
    for (const r of rows) {
      const name = String(r.KCM || '').trim();
      const day = Number(r.SKXQ);
      const start = Number(r.KSJC);
      const end = Number(r.JSJC);
      const weeks = parseWeeks(r.ZCMC);
      if (!name || day < 1 || day > 7 || !Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || !weeks.length) continue;
      const teacher = String(r.SKJS || '').trim();
      const position = String(r.JASMC || '').trim();
      const key = [name, teacher, position, day, start, end].join('|');
      if (!map.has(key)) map.set(key, { name, teacher, position, day, startSection: start, endSection: end, weeks: new Set() });
      weeks.forEach((w) => map.get(key).weeks.add(w));
    }

    const courses = [...map.values()].map((c) => ({ ...c, weeks: [...c.weeks].sort((a, b) => a - b) }));
    if (!courses.length) throw new Error('未能从整学期接口解析出有固定星期和节次的课程');

    const saved = await bp.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');

    if (preset.length && typeof bp.savePresetTimeSlots === 'function') {
      await bp.savePresetTimeSlots(JSON.stringify(preset));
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
