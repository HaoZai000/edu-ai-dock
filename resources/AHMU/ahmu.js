// 安徽医科大学（EAMS 教务）整学期课表适配
// 入口走统一身份认证；校外可先登录 WebVPN（webvpn.ahmu.edu.cn）再进入教务系统。
// 接口地址按当前页面 /eams/ 之前的前缀拼接：直连时前缀为空，WebVPN 代理路径下自动带上代理前缀。
(async () => {
  const BP = window.shiguangBridgePromise || window.AndroidBridgePromise || null;
  const BD = window.shiguangBridge || null;

  function toast(msg) {
    try {
      if (BD && typeof BD.showToast === 'function') BD.showToast(msg);
      else if (BP && typeof BP.showToast === 'function') BP.showToast(msg);
    } catch (_) {}
  }

  async function showAlert(title, content, confirmText) {
    if (!BP || typeof BP.showAlert !== 'function') return true;
    return (await BP.showAlert(title, content, confirmText || '确定')) !== false;
  }

  async function choose(title, labels, defIdx) {
    if (!BP || typeof BP.showSingleSelection !== 'function') throw new Error('桥未就绪，请重试');
    return await BP.showSingleSelection(title, JSON.stringify(labels), defIdx);
  }

  const pathNow = location.pathname;
  const eamsAt = pathNow.indexOf('/eams/');
  const basePath = eamsAt >= 0 ? pathNow.slice(0, eamsAt) : '';
  const url = (p) => basePath + p;

  async function getText(p) {
    const res = await fetch(url(p), { credentials: 'include' });
    if (!res.ok) throw new Error('请求失败：HTTP ' + res.status);
    return await res.text();
  }

  async function postText(p, body) {
    const res = await fetch(url(p), {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: body
    });
    if (!res.ok) throw new Error('请求失败：HTTP ' + res.status);
    return await res.text();
  }

  // 1) 课表页：读取学生课表 ids 与当前学年学期
  async function fetchAcademic() {
    const page = await getText('/eams/courseTableForStd.action');
    const idsMatch = page.match(/addInput\(form,"ids","(\d+)"\)/);
    if (!idsMatch) throw new Error('未读取到学生课表 ids，请确认已登录教务系统');
    let current = '';
    const calMatch = page.match(/semesterCalendar\(\{([^{}]*)\}/);
    if (calMatch) {
      const v = calMatch[1].match(/value:"(\d+)"/);
      if (v) current = v[1];
    }
    return { ids: idsMatch[1], current: current };
  }

  // 2) 学年学期列表：只保留当前学期往前 3 个学年，默认选中当前学期
  async function fetchSemesters(currentId) {
    const html = await getText('/eams/dataQuery.action?dataType=semester');
    const doc = new DOMParser().parseFromString('<select>' + html + '</select>', 'text/html');
    const all = [];
    doc.querySelectorAll('option').forEach(function (o) {
      const v = (o.getAttribute('value') || '').trim();
      const t = (o.textContent || '').trim();
      if (v && t) all.push({ value: v, text: t });
    });
    if (!all.length) throw new Error('未获取到学年学期列表，请确认已登录教务系统');
    let list = all;
    const cur = all.filter(function (o) { return o.value === currentId; })[0];
    if (cur) {
      // 文本形如 2026-2027学年1学期
      const year = parseInt(cur.text.slice(0, 4), 10);
      if (year > 0) {
        const recent = all.filter(function (o) { return parseInt(o.text.slice(0, 4), 10) >= year - 2; });
        if (recent.length) list = recent;
      }
    }
    let defIdx = 0;
    for (let i = 0; i < list.length; i++) {
      if (list[i].value === currentId) { defIdx = i; break; }
    }
    return { list: list, defIdx: defIdx };
  }

  async function pickSemester(currentId) {
    const data = await fetchSemesters(currentId);
    let sem = null;
    if (data.list.length === 1) {
      sem = data.list[0];
    } else {
      const labels = data.list.map(function (o) { return o.text; });
      const picked = await choose('选择要导入的学期', labels, data.defIdx);
      let idx = -1;
      if (typeof picked === 'number') idx = picked;
      else if (typeof picked === 'string') {
        if (labels.indexOf(picked) >= 0) idx = labels.indexOf(picked);
        else if (/^\d+$/.test(picked)) idx = parseInt(picked, 10);
      }
      if (!(idx >= 0) || !data.list[idx]) { toast('已取消导入'); return null; }
      sem = data.list[idx];
    }
    return sem;
  }

  // 3) 整学期课表：ignoreHead=1 时一次返回整学期教学安排
  async function fetchCourseTable(semesterId, ids) {
    const body = 'ignoreHead=1&setting.kind=std&startWeek=&semester.id=' +
      encodeURIComponent(semesterId) + '&ids=' + encodeURIComponent(ids);
    return await postText('/eams/courseTableForStd!courseTable.action', body);
  }

  function literalsOf(s) {
    const Q = '"';
    const BS = '\\';
    const out = [];
    let i = 0;
    while (i < s.length) {
      if (s.charAt(i) === Q) {
        let v = '';
        i++;
        while (i < s.length && s.charAt(i) !== Q) {
          if (s.charAt(i) === BS && i + 1 < s.length) { v += s.charAt(i + 1); i += 2; }
          else { v += s.charAt(i); i++; }
        }
        i++;
        out.push(v);
      } else i++;
    }
    return out;
  }

  // 页面里每门课是一段 actTeachers + new TaskActivity(...) + 若干 index = 天*unitCount + 节
  function extractActivities(html) {
    const teacherArrays = [];
    let tp = 0;
    while (true) {
      const ti = html.indexOf('actTeachers = [', tp);
      if (ti < 0) break;
      const begin = ti + 'actTeachers = ['.length;
      const end = html.indexOf(']', begin);
      if (end < 0) break;
      const chunk = html.slice(begin, end);
      const names = [];
      const re = /name:"([^"]*)"/g;
      let nm;
      while ((nm = re.exec(chunk))) names.push(nm[1]);
      teacherArrays.push(names.join(','));
      tp = end + 1;
    }

    const events = [];
    const key = 'new TaskActivity(';
    let pos = 0;
    while (true) {
      const start = html.indexOf(key, pos);
      if (start < 0) break;
      let i = start + key.length;
      let depth = 1;
      let inS = false;
      let inD = false;
      while (i < html.length && depth > 0) {
        const ch = html.charAt(i);
        if (ch === '\\') { i += 2; continue; }
        if (ch === "'" && !inD) inS = !inS;
        else if (ch === '"' && !inS) inD = !inD;
        else if (!inS && !inD) {
          if (ch === '(') depth++;
          else if (ch === ')') depth--;
        }
        i++;
      }
      events.push({ pos: start, type: 'call', lits: literalsOf(html.slice(start + key.length, i - 1)) });
      pos = i;
    }

    const indexRe = /index\s*=\s*(\d+)\s*\*\s*unitCount\s*\+\s*(\d+)\s*;/g;
    let im;
    while ((im = indexRe.exec(html))) {
      events.push({ pos: im.index, type: 'index', day: parseInt(im[1], 10), section: parseInt(im[2], 10) });
    }
    events.sort(function (a, b) { return a.pos - b.pos; });

    const records = [];
    let cur = null;
    let tIdx = 0;
    events.forEach(function (ev) {
      if (ev.type === 'call') {
        cur = { lits: ev.lits, teacher: teacherArrays[tIdx] || '', day: null, sections: [] };
        tIdx++;
        records.push(cur);
      } else if (cur) {
        cur.day = ev.day;
        cur.sections.push(ev.section);
      }
    });
    return records;
  }

  function cleanName(raw) {
    let name = String(raw || '').trim();
    const lp = name.lastIndexOf('(');
    if (lp > 0 && name.charAt(name.length - 1) === ')') name = name.slice(0, lp).trim();
    return name;
  }

  function cleanPosition(raw) {
    const s = String(raw || '').trim();
    // 地点末尾带校区括号，如 A204(新医科中心（杏林路校区）)，去掉校区部分只留可识别的地点
    const cleaned = s.replace(/\s*\([^()]*校区[^()]*\)\s*$/, '').trim();
    return cleaned || s;
  }

  function parseCourses(html) {
    let from = 1;
    let totalWeeks = 0;
    const mt = html.match(/marshalTable\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/);
    if (mt) {
      from = parseInt(mt[1], 10);
      totalWeeks = parseInt(mt[3], 10);
    }
    const unitMatch = html.match(/var\s+unitCount\s*=\s*(\d+)/);
    const unitCount = unitMatch ? parseInt(unitMatch[1], 10) : 12;

    const records = extractActivities(html);
    const list = [];
    records.forEach(function (r) {
      if (r.day === null || !r.sections.length || r.lits.length < 5) return;
      const name = cleanName(r.lits[1]);
      if (!name) return;
      const bits = r.lits[4] || '';
      const limit = totalWeeks > 0 ? Math.min(totalWeeks, 30) : 30;
      const weeks = [];
      for (let w = 1; w <= limit; w++) {
        const bi = from + w - 2;
        if (bi >= 0 && bi < bits.length && bits.charAt(bi) === '1') weeks.push(w);
      }
      if (!weeks.length) return;
      const secs = r.sections.filter(function (s) { return s >= 0 && s < unitCount; });
      if (!secs.length) return;
      list.push({
        name: name,
        teacher: r.teacher,
        position: cleanPosition(r.lits[3]),
        day: r.day + 1,
        startSection: Math.min.apply(null, secs) + 1,
        endSection: Math.max.apply(null, secs) + 1,
        weeks: weeks
      });
    });
    return { courses: list, totalWeeks: totalWeeks };
  }

  function sameWeeks(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  // 同课同周次且节次相邻的合并成一段；同课同节次时周次取并集
  function normalizeCourses(list) {
    const valid = [];
    let skipped = 0;
    list.forEach(function (c) {
      if (!(c.day >= 1 && c.day <= 7) || !(c.startSection >= 1) || !(c.endSection >= c.startSection)
          || !Array.isArray(c.weeks) || !c.weeks.length) { skipped++; return; }
      valid.push(c);
    });

    const stage1 = [];
    valid.forEach(function (c) {
      let found = null;
      for (let i = 0; i < stage1.length; i++) {
        const x = stage1[i];
        if (x.name === c.name && x.teacher === c.teacher && x.position === c.position && x.day === c.day
            && sameWeeks(x.weeks, c.weeks)
            && (x.endSection + 1 === c.startSection || c.endSection + 1 === x.startSection)) { found = x; break; }
      }
      if (found) {
        found.startSection = Math.min(found.startSection, c.startSection);
        found.endSection = Math.max(found.endSection, c.endSection);
      } else {
        stage1.push({
          name: c.name, teacher: c.teacher, position: c.position, day: c.day,
          startSection: c.startSection, endSection: c.endSection, weeks: c.weeks.slice()
        });
      }
    });

    const result = [];
    stage1.forEach(function (c) {
      let found = null;
      for (let i = 0; i < result.length; i++) {
        const x = result[i];
        if (x.name === c.name && x.teacher === c.teacher && x.position === c.position && x.day === c.day
            && x.startSection === c.startSection && x.endSection === c.endSection) { found = x; break; }
      }
      if (found) {
        const set = {};
        found.weeks.concat(c.weeks).forEach(function (w) { set[w] = true; });
        found.weeks = Object.keys(set).map(Number).sort(function (a, b) { return a - b; });
      } else {
        result.push({
          name: c.name, teacher: c.teacher, position: c.position, day: c.day,
          startSection: c.startSection, endSection: c.endSection, weeks: c.weeks.slice()
        });
      }
    });
    return { courses: result, skipped: skipped };
  }

  const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  // 4) 校历：开学日期与总周数（拿不到就不写配置，不猜）
  async function fetchCalendar(semesterId) {
    try {
      const html = await getText('/eams/schoolCalendar!search.action?semester.id=' + encodeURIComponent(semesterId));
      const m = html.match(/开始\/结束日期：\s*<\/td>\s*<td[^>]*>([^<]+)<\/td>/);
      if (!m) return null;
      const txt = m[1].trim();
      let startDate = '';
      const em = txt.match(/([A-Z][a-z]{2})\s+(\d{1,2}),\s*(\d{4})/);
      if (em && MONTHS[em[1]]) {
        startDate = em[3] + '-' + pad2(MONTHS[em[1]]) + '-' + pad2(parseInt(em[2], 10));
      } else {
        const cm = txt.match(/(\d{4})[-\/年](\d{1,2})[-\/月](\d{1,2})/);
        if (cm) startDate = cm[1] + '-' + pad2(parseInt(cm[2], 10)) + '-' + pad2(parseInt(cm[3], 10));
      }
      const wm = txt.match(/\((\d+)\)\s*$/);
      const totalWeeks = wm ? parseInt(wm[1], 10) : 0;
      return { startDate: startDate, totalWeeks: totalWeeks };
    } catch (e) {
      return null;
    }
  }

  async function runImport() {
    const ac = await fetchAcademic();
    const sem = await pickSemester(ac.current);
    if (!sem) return;

    const html = await fetchCourseTable(sem.value, ac.ids);
    if (html.indexOf('new TaskActivity(') < 0) {
      throw new Error(sem.text + ' 没有返回课表数据，请确认该学期已排课');
    }
    const parsed = parseCourses(html);
    const norm = normalizeCourses(parsed.courses);
    if (!norm.courses.length) throw new Error('未解析到课程，请确认该学期课表已排定');

    const cal = await fetchCalendar(sem.value);
    const totalWeeks = (cal && cal.totalWeeks) || parsed.totalWeeks || 0;
    const startDate = cal && cal.startDate ? cal.startDate : '';

    let tip = '学期：' + sem.text + '\n课程：' + norm.courses.length + ' 条';
    if (norm.skipped) tip += '（跳过 ' + norm.skipped + ' 条异常）';
    if (totalWeeks > 0) tip += '\n教学周：' + totalWeeks + ' 周';
    if (startDate) tip += '\n开学日期：' + startDate;
    const ok = await showAlert('确认导入', tip + '\n是否继续？', '开始导入');
    if (!ok) { toast('已取消导入'); return; }

    if (!BP || typeof BP.saveImportedCourses !== 'function') throw new Error('桥未就绪，请重试');
    const saved = await BP.saveImportedCourses(JSON.stringify(norm.courses));
    if (saved === false || saved === 'false' || saved === null) throw new Error('课程保存失败');

    let configFailed = false;
    const cfg = {};
    if (startDate) cfg.semesterStartDate = startDate;
    if (totalWeeks > 0) cfg.semesterTotalWeeks = totalWeeks;
    if (Object.keys(cfg).length && typeof BP.saveCourseConfig === 'function') {
      try {
        const r = await BP.saveCourseConfig(JSON.stringify(cfg));
        if (r === false || r === 'false' || r === null) configFailed = true;
      } catch (e) { configFailed = true; }
    }

    if (BD && typeof BD.notifyTaskCompletion === 'function') {
      try { BD.notifyTaskCompletion(); } catch (e) {}
    } else if (BP && typeof BP.notifyTaskCompletion === 'function') {
      try { await BP.notifyTaskCompletion(); } catch (e) {}
    }
    toast('已导入 ' + norm.courses.length + ' 条课程' +
      (norm.skipped ? '，跳过 ' + norm.skipped + ' 条异常' : '') +
      (configFailed ? '（教学周/开学日期未保存）' : ''));
  }

  try {
    await runImport();
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    await showAlert('导入失败', msg, '知道了');
    toast('导入失败：' + msg);
  }
})();
