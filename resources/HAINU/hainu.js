// 海南大学（金智 gsapp/wdkbapp）整学期课表适配器
(async function main() {
  const bridge = typeof shiguangBridgePromise !== 'undefined' ? await shiguangBridgePromise : null;
  const syncBridge = typeof shiguangBridge !== 'undefined' ? shiguangBridge : null;

  function toast(msg) {
    if (syncBridge && typeof syncBridge.showToast === 'function') {
      try { syncBridge.showToast(msg); return; } catch (e) { return; }
    }
    if (bridge && typeof bridge.showToast === 'function') {
      try {
        const r = bridge.showToast(msg);
        if (r && typeof r.catch === 'function') r.catch(function () {});
      } catch (e) {}
    }
  }

  async function alert(title, content, confirmText) {
    if (!bridge || typeof bridge.showAlert !== 'function') return true;
    return (await bridge.showAlert(title, content, confirmText || '确定')) !== false;
  }

  function finish() {
    if (syncBridge && typeof syncBridge.notifyTaskCompletion === 'function') {
      try { syncBridge.notifyTaskCompletion(); } catch (e) {}
    }
  }

  // 单选：只有一个选项时直接用，取消返回 null
  async function select(title, labels, def) {
    if (!labels.length) throw new Error('未找到可选项：' + title);
    if (labels.length === 1) return 0;
    if (!bridge || typeof bridge.showSingleSelection !== 'function') throw new Error('桥未就绪，请重试');
    const picked = await bridge.showSingleSelection(title, JSON.stringify(labels), def);
    if (picked === null || picked === undefined) return null;
    const n = Number(picked);
    if (!isFinite(n) || n < 0) return null;
    return n < labels.length ? n : null;
  }

  async function saveCourses(courses) {
    if (!bridge || typeof bridge.saveImportedCourses !== 'function') throw new Error('桥未就绪，请重试');
    const ok = await bridge.saveImportedCourses(JSON.stringify(courses));
    if (ok === false || ok === 'false' || ok === null) throw new Error('课程保存失败');
  }

  const BASE = location.origin;
  const P = {
    user: '/gsapp/sys/yjsemaphome/modules/pubWork/getUserInfo.do',
    terms: '/gsapp/sys/wdkbapp/modules/xskcb/kfdxnxqcx.do',
    courses: '/gsapp/sys/wdkbapp/modules/xskcb/xspkjgcx.do',
    slots: '/gsapp/sys/wdkbapp/modules/xskcb/xsskjccx.do'
  };

  async function post(path, body) {
    const r = await fetch(BASE + path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: body || ''
    });
    if (!r.ok) throw new Error('接口请求失败 ' + path + '（HTTP ' + r.status + '）');
    return await r.json();
  }

  async function fetchAcademicOptions() {
    const j = await post(P.terms, '');
    const rows = (j && j.datas && j.datas.kfdxnxqcx && j.datas.kfdxnxqcx.rows) || [];
    return rows.map(function (r) {
      return {
        label: String(r.XNXQDM_DISPLAY || r.WID || ''),
        value: String(r.XNXQDM || r.WID || ''),
        current: Number(r.SFDQXQ) === 1
      };
    }).filter(function (o) { return o.label && o.value; });
  }

  async function chooseSemester(options, currentCode) {
    let def = options.findIndex(function (o) { return o.value === currentCode; });
    if (def < 0) def = options.findIndex(function (o) { return o.current; });
    if (def < 0) def = 0;
    const idx = await select('选择学年学期', options.map(function (o) { return o.label; }), def);
    if (idx === null) return null;
    return options[idx] || null;
  }

  // 周次位图或「1-8,10周」文本，统一展开并限制在 1-30
  function parseWeeks(zcbh, zcmc) {
    const weeks = [];
    if (typeof zcbh === 'string' && zcbh.indexOf('1') >= 0) {
      for (let i = 0; i < zcbh.length; i++) if (zcbh.charAt(i) === '1') weeks.push(i + 1);
    }
    if (!weeks.length && zcmc) {
      String(zcmc).replace(/周/g, '').split(/[,，]/).forEach(function (seg) {
        seg = seg.trim();
        const m = seg.match(/^(\d+)\s*[-~—]\s*(\d+)$/);
        if (m) {
          const a = Number(m[1]);
          const b = Number(m[2]);
          for (let w = a; w <= b; w++) weeks.push(w);
        } else if (/^\d+$/.test(seg)) {
          weeks.push(Number(seg));
        }
      });
    }
    return Array.from(new Set(weeks))
      .filter(function (w) { return w >= 1 && w <= 30; })
      .sort(function (a, b) { return a - b; });
  }

  function fmtTime(v) {
    const n = Number(v);
    if (!isFinite(n) || n < 0) return null;
    const s = String(n).padStart(4, '0');
    const h = Number(s.slice(0, -2));
    const m = Number(s.slice(-2));
    if (h > 23 || m > 59) return null;
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
  }

  function sameSlot(a, b) {
    return a.name === b.name && a.teacher === b.teacher && a.position === b.position && a.day === b.day;
  }
  function sameWeeks(a, b) {
    return a.weeks.length === b.weeks.length && a.weeks.every(function (w, i) { return w === b.weeks[i]; });
  }

  function normalizeCourses(rows) {
    let bad = 0;
    const items = [];
    for (const r of rows) {
      const name = String(r.KCMC || '').trim();
      const day = Number(r.XQ);
      const startSection = Number(r.KSJCDM);
      const endSection = Number(r.JSJCDM);
      const weeks = parseWeeks(r.ZCBH, r.ZCMC);
      if (!name || !(day >= 1 && day <= 7) || !(startSection >= 1) ||
          !(endSection >= startSection) || endSection > 20 || !weeks.length) {
        bad++;
        continue;
      }
      items.push({
        name: name,
        position: String(r.JASMC || '').trim(),
        teacher: String(r.JSXM || '').trim(),
        day: day,
        startSection: startSection,
        endSection: endSection,
        weeks: weeks
      });
    }

    // 阶段一：同课同周次且节次连续，合并为连堂
    const continuous = [];
    for (const c of items) {
      let merged = false;
      for (const t of continuous) {
        if (sameSlot(t, c) && sameWeeks(t, c) && t.endSection + 1 === c.startSection) {
          t.endSection = c.endSection;
          merged = true;
          break;
        }
      }
      if (!merged) {
        continuous.push({
          name: c.name, position: c.position, teacher: c.teacher, day: c.day,
          startSection: c.startSection, endSection: c.endSection, weeks: c.weeks.slice()
        });
      }
    }

    // 阶段二：同课同节次，周次取并集
    const result = [];
    for (const c of continuous) {
      let found = null;
      for (const t of result) {
        if (sameSlot(t, c) && t.startSection === c.startSection && t.endSection === c.endSection) {
          found = t;
          break;
        }
      }
      if (found) {
        found.weeks = Array.from(new Set(found.weeks.concat(c.weeks)))
          .sort(function (a, b) { return a - b; });
      } else {
        result.push({
          name: c.name, position: c.position, teacher: c.teacher, day: c.day,
          startSection: c.startSection, endSection: c.endSection, weeks: c.weeks.slice()
        });
      }
    }
    return { courses: result, bad: bad };
  }

  function parseSlots(json) {
    const rows = (json && json.datas && json.datas.xsskjccx && json.datas.xsskjccx.rows) || [];
    const slots = [];
    for (const r of rows) {
      const number = Number(r.DM);
      const startTime = fmtTime(r.KSSJ);
      const endTime = fmtTime(r.JSSJ);
      if (number >= 1 && number <= 20 && startTime && endTime) {
        slots.push({ number: number, startTime: startTime, endTime: endTime });
      }
    }
    return slots.sort(function (a, b) { return a.number - b.number; });
  }

  async function runImportFlow() {
    const go = await alert('教务课表导入', '将从学校教务系统读取所选学期的完整课表并导入，是否继续？', '继续');
    if (!go) { toast('已取消，未导入'); return; }

    const userJson = await post(P.user, '');
    const user = (userJson && userJson.data) || {};
    const xh = String(user.userId || '').trim();
    const currentTerm = String(user.xnxqdm || '').trim();

    const options = await fetchAcademicOptions();
    if (!options.length) throw new Error('没有取到学期选项');
    const sem = await chooseSemester(options, currentTerm);
    if (!sem) { toast('已取消，未导入'); return; }

    const pair = await Promise.all([
      post(P.courses, 'XNXQDM=' + encodeURIComponent(sem.value) + '&*order=-ZCBH'),
      xh ? post(P.slots, 'XNXQDM=' + encodeURIComponent(sem.value) + '&XH=' + encodeURIComponent(xh)) : Promise.resolve(null)
    ]);

    const rows = (pair[0] && pair[0].datas && pair[0].datas.xspkjgcx && pair[0].datas.xspkjgcx.rows) || [];
    const normalized = normalizeCourses(rows);
    if (!normalized.courses.length) throw new Error('未解析到有效课程');
    const slots = parseSlots(pair[1]);

    let tip = '学期：' + sem.label + '\n课程：' + normalized.courses.length + ' 条';
    if (normalized.bad) tip += '（跳过 ' + normalized.bad + ' 条无效记录）';
    if (slots.length) tip += '\n作息：' + slots.length + ' 节';
    tip += '\n\n导入会覆盖当前课表。';
    const confirmed = await alert('确认导入', tip, '开始导入');
    if (!confirmed) { toast('已取消，未导入'); return; }

    await saveCourses(normalized.courses);

    let slotsFailed = false;
    if (slots.length && bridge && typeof bridge.savePresetTimeSlots === 'function') {
      try {
        await bridge.savePresetTimeSlots(JSON.stringify(slots));
      } catch (e) {
        slotsFailed = true;
      }
    }

    finish();
    toast('已导入 ' + normalized.courses.length + ' 门课程' +
      (normalized.bad ? '，跳过 ' + normalized.bad + ' 条无效记录' : '') +
      (slotsFailed ? '（作息未保存）' : ''));
  }

  try {
    await runImportFlow();
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    await alert('导入失败', msg, '知道了');
    toast('导入失败：' + msg);
  }
})();
