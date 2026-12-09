(async function main() {
  const BP = typeof shiguangBridgePromise !== 'undefined' ? await shiguangBridgePromise : null;
  const BD = typeof shiguangBridge !== 'undefined' ? shiguangBridge : null;

  function toast(msg) {
    if (BD && typeof BD.showToast === 'function') {
      try { BD.showToast(msg); return; } catch (e) { return; }
    }
    try {
      const r = BP && typeof BP.showToast === 'function' ? BP.showToast(msg) : null;
      if (r && typeof r.catch === 'function') r.catch(function () {});
    } catch (e) {}
  }

  async function alert(title, content, confirmText) {
    if (!BP || typeof BP.showAlert !== 'function') return true;
    return (await BP.showAlert(title, content, confirmText || '确定')) !== false;
  }

  // 只有一个选项时直接采用，不弹选择框
  async function select(title, labels, def) {
    if (!labels.length) throw new Error('未找到可选项：' + title);
    if (labels.length === 1) return 0;
    if (!BP || typeof BP.showSingleSelection !== 'function') throw new Error('桥未就绪，请重试');
    const picked = await BP.showSingleSelection(title, JSON.stringify(labels), def);
    if (picked === null || picked === undefined) return null;
    const n = Number(picked);
    if (!isFinite(n) || n < 0) return null;
    return n < labels.length ? n : def;
  }

  async function save(name, payload, failMsg) {
    if (!BP || typeof BP[name] !== 'function') throw new Error('桥未就绪，请重试');
    const ok = await BP[name](JSON.stringify(payload));
    if (ok === false || ok === 'false' || ok === null) throw new Error(failMsg);
  }

  function finish() {
    if (BD && typeof BD.notifyTaskCompletion === 'function') {
      try { BD.notifyTaskCompletion(); } catch (e) {}
    }
  }

  const PAGE = '/xsgl/xs/index/kcb2.aspx';

  // 读取 WebForms 隐藏域并解析当前页的学期、周数、课程
  function parsePage(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const val = function (n) {
      const el = doc.querySelector('input[name="' + n + '"]');
      return el ? el.value : '';
    };
    const fields = {
      __LASTFOCUS: val('__LASTFOCUS'),
      __VIEWSTATE: val('__VIEWSTATE'),
      __VIEWSTATEGENERATOR: val('__VIEWSTATEGENERATOR'),
      __EVENTVALIDATION: val('__EVENTVALIDATION')
    };
    const semSel = doc.querySelector('#ddl_学年学期');
    const weekSel = doc.querySelector('#ddl_周数');
    if (!semSel || !weekSel) return null;

    const semOptions = [];
    let def = 0;
    Array.prototype.forEach.call(semSel.options, function (o) {
      const value = (o.value || '').trim();
      const text = (o.textContent || '').trim();
      if (!value) return;
      if (o.selected) def = semOptions.length;
      semOptions.push({ text: text, value: value });
    });

    const weeks = Array.prototype.slice.call(weekSel.options)
      .map(function (o) { return o.value; })
      .filter(function (v) { return /^\d+$/.test(v); })
      .map(Number);
    const totalWeeks = weeks.reduce(function (m, v) { return Math.max(m, v); }, 0);

    const courses = [];
    const table = doc.querySelector('#simple-table');
    if (table) {
      const rows = table.querySelectorAll('tbody tr');
      for (let r = 0; r < rows.length; r++) {
        const tds = rows[r].querySelectorAll('td');
        for (let c = 1; c < tds.length && c <= 7; c++) {
          const rawHtml = tds[c].innerHTML;
          if (!rawHtml || !rawHtml.trim()) continue;
          const parts = rawHtml.split(/<br\s*\/?>/i).map(function (s) {
            return s.replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();
          });
          let name = '';
          let teacher = '';
          let position = '';
          let ss = 0;
          let es = 0;
          let m;
          for (let k = 0; k < parts.length; k++) {
            const p = parts[k];
            if ((m = p.match(/课程[:：]\s*(.+)$/))) name = m[1].trim();
            else if ((m = p.match(/任课教师[:：]\s*([^,，]+)/))) teacher = m[1].trim();
            else if ((m = p.match(/课室[:：]\s*(.+)$/))) position = m[1].trim();
            else if ((m = p.match(/时段[:：]\s*第\s*(\d+)\s*[-—~至到]\s*(\d+)\s*节/))) {
              ss = parseInt(m[1], 10); es = parseInt(m[2], 10);
            } else if ((m = p.match(/时段[:：]\s*第\s*(\d+)\s*节/))) {
              ss = es = parseInt(m[1], 10);
            }
          }
          if (name && ss > 0) {
            courses.push({
              name: name, teacher: teacher, position: position,
              day: c, startSection: ss, endSection: es
            });
          }
        }
      }
    }

    return {
      fields: fields,
      semValue: semOptions[def] ? semOptions[def].value : '',
      semOptions: semOptions,
      semDefaultIndex: def,
      weekValue: weekSel.value,
      totalWeeks: totalWeeks,
      courses: courses
    };
  }

  // 携带最新 ViewState 回传，保持 WebForms 状态链路
  async function postBack(fields, semValue, weekValue, eventTarget) {
    const body = new URLSearchParams();
    body.set('__EVENTTARGET', eventTarget);
    body.set('__EVENTARGUMENT', '');
    body.set('__LASTFOCUS', fields.__LASTFOCUS || '');
    body.set('__VIEWSTATE', fields.__VIEWSTATE || '');
    body.set('__VIEWSTATEGENERATOR', fields.__VIEWSTATEGENERATOR || '');
    body.set('__EVENTVALIDATION', fields.__EVENTVALIDATION || '');
    body.set('ddl_学年学期', semValue);
    body.set('ddl_周数', String(weekValue));
    const resp = await fetch(PAGE, {
      method: 'POST',
      body: body,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' }
    });
    if (!resp.ok) throw new Error('课表页回传失败（HTTP ' + resp.status + '）');
    return parsePage(await resp.text());
  }

  function normalizeCourses(list) {
    const valid = [];
    let skipped = 0;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c || !c.name || !(c.day >= 1 && c.day <= 7) ||
          !Number.isInteger(c.startSection) || !Number.isInteger(c.endSection) ||
          c.startSection < 1 || c.endSection < c.startSection || c.endSection > 20 ||
          !c.weeks || !c.weeks.length) {
        skipped++;
        continue;
      }
      const weeks = c.weeks.filter(function (w) {
        return Number.isInteger(w) && w >= 1 && w <= 30;
      });
      if (!weeks.length) { skipped++; continue; }
      valid.push({
        name: c.name,
        teacher: c.teacher || '',
        position: c.position || '',
        day: c.day,
        startSection: c.startSection,
        endSection: c.endSection,
        weeks: weeks.slice()
      });
    }

    // 同课同周次且节次连续 -> 合并节次
    const stage1 = [];
    for (let i = 0; i < valid.length; i++) {
      const c = valid[i];
      let merged = false;
      for (let j = 0; j < stage1.length; j++) {
        const e = stage1[j];
        if (e.name === c.name && e.teacher === c.teacher && e.position === c.position &&
            e.day === c.day && e.weeks.join(',') === c.weeks.join(',') && e.endSection + 1 === c.startSection) {
          e.endSection = c.endSection;
          merged = true;
          break;
        }
      }
      if (!merged) {
        stage1.push({
          name: c.name, teacher: c.teacher, position: c.position, day: c.day,
          startSection: c.startSection, endSection: c.endSection, weeks: c.weeks.slice()
        });
      }
    }

    // 同课同节次 -> 周次取并集
    const dict = {};
    const keys = [];
    for (let i = 0; i < stage1.length; i++) {
      const c = stage1[i];
      const k = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection].join('||');
      if (!dict[k]) {
        dict[k] = {
          name: c.name, teacher: c.teacher, position: c.position, day: c.day,
          startSection: c.startSection, endSection: c.endSection, weeks: []
        };
        keys.push(k);
      }
      const e = dict[k];
      for (let j = 0; j < c.weeks.length; j++) {
        if (e.weeks.indexOf(c.weeks[j]) < 0) e.weeks.push(c.weeks[j]);
      }
    }
    const courses = keys.map(function (k) {
      const e = dict[k];
      e.weeks.sort(function (a, b) { return a - b; });
      return e;
    });
    return { courses: courses, skipped: skipped };
  }

  const SLOTS = [
    { number: 1, startTime: '08:30', endTime: '09:15' },
    { number: 2, startTime: '09:20', endTime: '10:05' },
    { number: 3, startTime: '10:25', endTime: '11:10' },
    { number: 4, startTime: '11:15', endTime: '12:00' },
    { number: 5, startTime: '14:00', endTime: '14:45' },
    { number: 6, startTime: '14:50', endTime: '15:35' },
    { number: 7, startTime: '15:45', endTime: '16:30' },
    { number: 8, startTime: '16:35', endTime: '17:20' },
    { number: 9, startTime: '19:00', endTime: '19:45' },
    { number: 10, startTime: '19:50', endTime: '20:35' }
  ];

  async function runImportFlow() {
    const init = parsePage(await (await fetch(PAGE, { credentials: 'same-origin', cache: 'no-store' })).text());
    if (!init) throw new Error('未打开课表页或登录已失效');
    if (!init.semOptions.length) throw new Error('未找到学年学期选项，请重新登录教务系统');

    const idx = await select('选择学年学期', init.semOptions.map(function (o) { return o.text; }), init.semDefaultIndex);
    if (idx === null) { toast('已取消，未导入'); return; }
    const sem = init.semOptions[idx];
    if (!sem) throw new Error('学年学期选择无效');

    let page = init;
    if (sem.value !== init.semValue) {
      const sw = await postBack(init.fields, sem.value, init.weekValue, 'ddl_学年学期');
      if (!sw || sw.semValue !== sem.value) throw new Error('切换学期失败');
      page = sw;
    }

    toast('正在读取整学期课表…');
    const total = page.totalWeeks || 20;
    const raw = [];
    for (let w = 1; w <= total; w++) {
      const p = await postBack(page.fields, sem.value, w, 'ddl_周数');
      if (!p) continue;
      p.courses.forEach(function (c) {
        raw.push({
          name: c.name, teacher: c.teacher, position: c.position,
          day: c.day, startSection: c.startSection, endSection: c.endSection, weeks: [w]
        });
      });
      page = p;
    }
    if (!raw.length) throw new Error('整学期未解析到课程');

    const result = normalizeCourses(raw);
    if (!result.courses.length) throw new Error('课程合并后为空');

    let tip = '学期：' + sem.text + '，课程 ' + result.courses.length + ' 条';
    if (result.skipped) tip += '，跳过 ' + result.skipped + ' 条';
    if (SLOTS.length) tip += '，作息 ' + SLOTS.length + ' 节';
    const ok = await alert('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await save('saveImportedCourses', result.courses, '课程保存失败');
    await save('saveCourseConfig', { semesterTotalWeeks: total }, '课程配置保存失败');
    await save('savePresetTimeSlots', SLOTS, '作息保存失败');

    toast('已导入 ' + result.courses.length + ' 门课程' + (result.skipped ? '，跳过 ' + result.skipped + ' 条异常' : ''));
    finish();
  }

  try {
    await runImportFlow();
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    await alert('导入失败', msg, '知道了');
    toast('导入失败：' + msg);
  }
})();
