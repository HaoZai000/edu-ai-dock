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

  // 只有一个选项时直接采用，不再弹出选择框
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

  const PAGE_PATH = '/kbcx/xskbcxMobile_cxXskbcxIndex.html?gnmkdm=Y253510&hasHeader=true';
  const KB_PATH = '/kbcx/xskbcxMobile_cxXsKb.html';
  const TS_PATH = '/jzgl/skxxMobile_cxRsdjc.html';

  async function postForm(path, params) {
    const res = await fetch(location.origin + path, {
      method: 'POST', credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: new URLSearchParams(params).toString()
    });
    if (!res.ok) throw new Error('接口请求失败（HTTP ' + res.status + '）');
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new Error('接口返回非 JSON（登录可能已失效）');
    }
  }

  // 兼容页面内联数组写法：x.push({value:'...', text:'...'})
  function parsePushes(html, name) {
    const decl = new RegExp('var\\s+' + name + '\\s*=\\s*\\[[\\s\\S]*?;').exec(html);
    const block = decl ? html.slice(decl.index + decl[0].length) : html;
    const re = new RegExp(name + '\\.push\\(\\s*\\{\\s*value\\s*:\\s*["\']([^"\']*)["\']\\s*,\\s*text\\s*:\\s*["\']([^"\']*)["\']', 'g');
    const out = [];
    let m;
    while ((m = re.exec(block)) !== null) out.push({ value: m[1], text: m[2] });
    return out.filter(function (o) { return !!o.value; });
  }

  // 从课表页解析校历周次与开学日期
  function parseCalendar(html) {
    const re = /value\s*:\s*["'](\d+)["']\s*,\s*text\s*:\s*zcmc\[[\s\S]{0,90}?(\d{4}-\d{2}-\d{2})\s*\/\s*(\d{4}-\d{2}-\d{2})/g;
    const weeks = [];
    let m;
    while ((m = re.exec(html)) !== null) weeks.push({ value: +m[1], start: m[2], end: m[3] });
    weeks.sort(function (a, b) { return a.value - b.value; });
    return weeks;
  }

  function optionList(sel) {
    if (!sel) return [];
    return Array.from(sel.options).map(function (o) {
      return { value: String(o.value || '').trim(), text: String(o.text || '').trim() };
    }).filter(function (o) {
      return !!o.value && !!o.text && !/^-{2,}/.test(o.text);
    });
  }

  async function fetchAcademicOptions() {
    const res = await fetch(location.origin + PAGE_PATH, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('课表查询页读取失败（HTTP ' + res.status + '），请重新登录教务系统');
    const html = await res.text();
    if (!html || html.length < 200) throw new Error('课表查询页读取失败，请重新登录教务系统');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    function hiddenVal(id) {
      const el = doc.getElementById(id);
      return el ? String(el.getAttribute('value') || el.value || '').trim() : '';
    }
    function selectedVal(sel) {
      const o = sel && sel.options && sel.selectedIndex >= 0 ? sel.options[sel.selectedIndex] : null;
      return o ? String(o.value || '').trim() : '';
    }

    const ySel = doc.querySelector('select#xnm, select[name="xnm"]');
    const tSel = doc.querySelector('select#xqm, select[name="xqm"]');
    let years = optionList(ySel);
    let terms = optionList(tSel);
    if (!years.length) years = parsePushes(html, 'x');
    if (!terms.length) terms = parsePushes(html, 'y');

    const currentXnm = hiddenVal('xnm_hide') || selectedVal(ySel) || '';
    const currentXqm = hiddenVal('xqm_hide') || selectedVal(tSel) || '';
    if (!years.length && currentXnm) years = [{ value: currentXnm, text: currentXnm }];
    if (!terms.length && currentXqm) terms = [{ value: currentXqm, text: currentXqm }];

    const cal = parseCalendar(html);
    return {
      years: years, terms: terms,
      currentXnm: currentXnm, currentXqm: currentXqm,
      startDate: cal.length ? cal[0].start : '',
      totalWeeks: cal.length
    };
  }

  async function chooseSemester(opts) {
    if (!opts.years.length || !opts.terms.length) throw new Error('未找到学年学期选项');
    const pairs = [];
    const labels = [];
    opts.years.forEach(function (y) {
      opts.terms.forEach(function (t) {
        pairs.push({ xnm: y.value, xqm: t.value });
        const termLabel = /学期/.test(t.text) ? t.text : '第' + t.text + '学期';
        labels.push(y.text + ' · ' + termLabel);
      });
    });
    let def = 0;
    for (let i = 0; i < pairs.length; i++) {
      if (pairs[i].xnm === opts.currentXnm && pairs[i].xqm === opts.currentXqm) { def = i; break; }
    }
    const picked = await select('选择学年学期', labels, def);
    if (picked === null) return null;
    const p = pairs[picked];
    if (!p) throw new Error('学年学期选择无效');
    return {
      xnm: p.xnm, xqm: p.xqm, label: labels[picked],
      startDate: opts.startDate, totalWeeks: opts.totalWeeks
    };
  }

  // 解析周次，支持 1-16、1,3,5、单双周，限制 1-30
  function parseWeeks(text) {
    const set = {};
    const re = /(\d{1,2}(?:\s*[,\-~至]\s*\d{1,2})*)\s*周\s*[（(]?\s*([单双])?/g;
    let m;
    while ((m = re.exec(String(text || ''))) !== null) {
      const odd = m[2] === '单';
      const even = m[2] === '双';
      m[1].split(/[,，]/).forEach(function (part) {
        part = part.trim();
        const range = part.match(/^(\d{1,2})\s*[-~至]\s*(\d{1,2})$/);
        let a, b;
        if (range) { a = parseInt(range[1], 10); b = parseInt(range[2], 10); }
        else if (/^\d{1,2}$/.test(part)) { a = b = parseInt(part, 10); }
        else return;
        if (b < a) { const t = a; a = b; b = t; }
        for (let w = Math.max(1, a); w <= b && w <= 30; w++) {
          if (odd && w % 2 === 0) continue;
          if (even && w % 2 === 1) continue;
          set[w] = true;
        }
      });
    }
    return Object.keys(set).map(Number).sort(function (a, b) { return a - b; });
  }

  function parseSections(text) {
    const s = String(text || '').replace(/节/g, '').trim();
    if (!s) return null;
    const range = s.match(/^(\d{1,2})\s*[-~至]\s*(\d{1,2})$/);
    if (range) {
      const a = +range[1], b = +range[2];
      return (a >= 1 && b >= a && b <= 20) ? { start: a, end: b } : null;
    }
    const one = s.match(/^(\d{1,2})$/);
    if (one) {
      const a = +one[1];
      return (a >= 1 && a <= 20) ? { start: a, end: a } : null;
    }
    return null;
  }

  function cleanPosition(p) {
    const s = String(p || '').trim();
    return (!s || /未排|无楼/.test(s)) ? '' : s;
  }

  function sameWeeks(a, b) {
    return a.length === b.length && a.every(function (v, i) { return v === b[i]; });
  }

  // sjkList 为无星期节次的线上/实践课，无法排入课表，计入跳过
  function normalizeCourses(kbList, extraSkipped) {
    const courses = [];
    let skipped = 0;
    (Array.isArray(kbList) ? kbList : []).forEach(function (r) {
      const name = String(r.kcmc || '').trim();
      const day = parseInt(r.xqj, 10);
      const sec = parseSections(r.jcs || r.jcor || r.jc);
      const weeks = parseWeeks(r.zcd || r.qsjsz);
      if (!name || !(day >= 1 && day <= 7) || !sec || !weeks.length) { skipped++; return; }
      courses.push({
        name: name, position: cleanPosition(r.cdmc), teacher: String(r.xm || '').trim(),
        day: day, startSection: sec.start, endSection: sec.end, weeks: weeks
      });
    });

    // 阶段一：同课同周次且节次连续，合并节次
    const stage1 = [];
    courses.forEach(function (c) {
      const hit = stage1.find(function (x) {
        return x.name === c.name && x.teacher === c.teacher && x.position === c.position && x.day === c.day &&
          sameWeeks(x.weeks, c.weeks) &&
          (x.endSection + 1 === c.startSection || c.endSection + 1 === x.startSection);
      });
      if (hit) {
        hit.startSection = Math.min(hit.startSection, c.startSection);
        hit.endSection = Math.max(hit.endSection, c.endSection);
      } else {
        stage1.push({
          name: c.name, teacher: c.teacher, position: c.position, day: c.day,
          startSection: c.startSection, endSection: c.endSection, weeks: c.weeks.slice()
        });
      }
    });

    // 阶段二：同课同节次，周次取并集
    const stage2 = [];
    stage1.forEach(function (c) {
      const hit = stage2.find(function (x) {
        return x.name === c.name && x.teacher === c.teacher && x.position === c.position && x.day === c.day &&
          x.startSection === c.startSection && x.endSection === c.endSection;
      });
      if (hit) hit.weeks = Array.from(new Set(hit.weeks.concat(c.weeks))).sort(function (a, b) { return a - b; });
      else stage2.push(c);
    });

    return { courses: stage2, skipped: skipped + (extraSkipped || 0) };
  }

  function parseTimeSlots(data) {
    const slots = [];
    (Array.isArray(data) ? data : []).forEach(function (r) {
      const n = parseInt(r.jcmc, 10);
      const s = String(r.qssj || '').slice(0, 5);
      const e = String(r.jssj || '').slice(0, 5);
      if (n >= 1 && n <= 20 && /^\d{1,2}:\d{2}$/.test(s) && /^\d{1,2}:\d{2}$/.test(e)) {
        slots.push({ number: n, startTime: s, endTime: e });
      }
    });
    slots.sort(function (a, b) { return a.number - b.number; });
    return slots;
  }

  async function runImportFlow() {
    const opts = await fetchAcademicOptions();
    const sem = await chooseSemester(opts);
    if (!sem) { toast('已取消，未导入'); return; }

    toast('正在读取课表…');
    const results = await Promise.allSettled([
      postForm(KB_PATH, { xnm: sem.xnm, xqm: sem.xqm, kblx: '2', doType: 'app' }),
      postForm(TS_PATH, { xnm: sem.xnm, xqm: sem.xqm })
    ]);
    if (results[0].status !== 'fulfilled') {
      throw new Error('课表接口失败：' + (results[0].reason && results[0].reason.message));
    }
    const kb = results[0].value || {};
    const slots = results[1].status === 'fulfilled' ? parseTimeSlots(results[1].value) : [];
    const extraSkipped = Array.isArray(kb.sjkList) ? kb.sjkList.length : 0;
    const normalized = normalizeCourses(kb.kbList, extraSkipped);
    if (!normalized.courses.length) throw new Error('该学期未解析到有效课程');

    let tip = '学期：' + sem.label + '，课程 ' + normalized.courses.length + ' 条';
    if (normalized.skipped) tip += '，跳过 ' + normalized.skipped + ' 条';
    tip += slots.length ? '，作息 ' + slots.length + ' 节' : '，作息未获取';
    const ok = await alert('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await save('saveImportedCourses', normalized.courses, '课程保存失败');

    const config = {};
    if (sem.startDate) config.semesterStartDate = sem.startDate;
    if (sem.totalWeeks > 0) config.semesterTotalWeeks = sem.totalWeeks;
    if (Object.keys(config).length) await save('saveCourseConfig', config, '课表配置保存失败');

    if (slots.length) await save('savePresetTimeSlots', slots, '作息保存失败');

    toast('已导入 ' + normalized.courses.length + ' 门课程' +
      (normalized.skipped ? '，跳过 ' + normalized.skipped + ' 条无效记录' : ''));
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
