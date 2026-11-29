// 新疆农业职业技术大学（jxgl.xjavtu.edu.cn 正方 V9 教务）课表适配脚本
(async () => {
  const BP = typeof window.shiguangBridgePromise !== 'undefined' ? window.shiguangBridgePromise : null;
  const BD = typeof window.shiguangBridge !== 'undefined' ? window.shiguangBridge : null;
  if (!BP || typeof BP.saveImportedCourses !== 'function') {
    throw new Error('拾光桥未就绪，请重试');
  }

  function toast(msg) {
    if (BD && typeof BD.showToast === 'function') {
      try { BD.showToast(msg); } catch (_) {}
    }
  }

  function padTime(t) {
    const m = String(t || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    return m ? m[1].padStart(2, '0') + ':' + m[2] : '';
  }

  const ORIGIN = location.origin;
  const BASE = ORIGIN + '/jwglxt';
  const KB_PAGE = BASE + '/kbcx/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151&layout=default';
  const API_KB = BASE + '/kbcx/xskbcx_cxXsgrkb.html?gnmkdm=N2151';
  const API_JC = BASE + '/kbcx/xskbcx_cxRjc.html?gnmkdm=N2151';

  function form(obj) {
    return Object.keys(obj).map((k) =>
      encodeURIComponent(k) + '=' + encodeURIComponent(obj[k] == null ? '' : obj[k])
    ).join('&');
  }

  async function post(path, data) {
    const res = await fetch(path, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest'
      },
      body: form(data)
    });
    const text = await res.text();
    if (!res.ok) throw new Error('请求失败(' + res.status + ')，请确认已登录教务系统');
    return text;
  }

  function parseJson(text, what) {
    try {
      return JSON.parse(text);
    } catch (_) {
      throw new Error(what + '返回非 JSON，可能登录已失效：' + String(text).slice(0, 100));
    }
  }

  function readSelectFromHtml(html, id) {
    const re = new RegExp('<select[^>]*id=["\']' + id + '["\'][^>]*>([\\s\\S]*?)</select>', 'i');
    const m = html.match(re);
    if (!m) return [];
    const body = m[1];
    const out = [];
    const optRe = /<option([^>]*)>([\s\S]*?)<\/option>/gi;
    let mm;
    while ((mm = optRe.exec(body))) {
      const attrs = mm[1] || '';
      const vm = attrs.match(/value\s*=\s*["']([^"']*)["']/i);
      const value = vm ? vm[1].trim() : '';
      if (!value) continue;
      out.push({
        value,
        text: mm[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
        selected: /selected/i.test(attrs)
      });
    }
    return out;
  }

  function fallbackYears() {
    const now = new Date();
    const y = now.getFullYear();
    const start = now.getMonth() + 1 >= 8 ? y : y - 1;
    const list = [];
    for (let i = start + 5; i >= start - 15; i--) {
      list.push({ value: String(i), text: i + '-' + (i + 1), selected: i === start });
    }
    return list;
  }

  const FALLBACK_TERMS = [
    { value: '3', text: '1', selected: true },
    { value: '12', text: '2', selected: false },
    { value: '16', text: '3', selected: false }
  ];

  async function readAcademicOptions() {
    let html = '';
    try {
      const res = await fetch(KB_PAGE, { credentials: 'include' });
      if (res.ok) html = await res.text();
    } catch (_) { html = ''; }
    let years = readSelectFromHtml(html, 'xnm');
    let terms = readSelectFromHtml(html, 'xqm');
    if (!years.length) years = fallbackYears();
    if (!terms.length) terms = FALLBACK_TERMS;
    return { years, terms };
  }

  function buildSemesterChoice(opts) {
    const labels = [];
    const values = [];
    let def = 0;
    opts.years.forEach((y) => {
      opts.terms.forEach((t) => {
        labels.push(y.text + ' 学年 第' + t.text + '学期');
        values.push({ xnm: y.value, xqm: t.value, xnmc: y.text, xqmc: t.text });
        if (y.selected && t.selected) def = labels.length - 1;
      });
    });
    return { labels, values, def };
  }

  function parseWeeks(raw) {
    const out = new Set();
    const text = String(raw == null ? '' : raw).trim();
    if (!text) return [];
    text.split(/[,，、;；]/).forEach((seg) => {
      let s = seg.replace(/[（）()\s]/g, '').replace(/第/g, '').replace(/周次/g, '').replace(/周/g, '');
      if (!s) return;
      const odd = s.indexOf('单') >= 0;
      const even = s.indexOf('双') >= 0;
      s = s.replace(/[单双]/g, '');
      const range = s.match(/^(\d+)[-~—至到](\d+)$/);
      const one = s.match(/^(\d+)$/);
      if (range) {
        let a = parseInt(range[1], 10);
        let b = parseInt(range[2], 10);
        if (a > b) { const t = a; a = b; b = t; }
        for (let w = a; w <= b; w++) {
          if (w < 1 || w > 60) continue;
          if (odd && w % 2 === 0) continue;
          if (even && w % 2 !== 0) continue;
          out.add(w);
        }
      } else if (one) {
        const w = parseInt(one[1], 10);
        if (w >= 1 && w <= 60) out.add(w);
      }
    });
    return Array.from(out).sort((a, b) => a - b);
  }

  function parseSections(item) {
    const raw = String(item.jcor || item.jcs || item.jc || '').replace(/节/g, '');
    const range = raw.match(/(\d+)\s*[-~—至到]\s*(\d+)/);
    if (range) {
      let a = parseInt(range[1], 10);
      let b = parseInt(range[2], 10);
      if (a > b) { const t = a; a = b; b = t; }
      return { startSection: a, endSection: b };
    }
    const one = raw.match(/(\d+)/);
    if (one) {
      const n = parseInt(one[1], 10);
      return { startSection: n, endSection: n };
    }
    return null;
  }

  function cleanPlace(item) {
    const raw = String(item.cdmc || '').trim();
    if (!raw || /^(未排地点|未安排|未排|无|无地点|无楼号)$/.test(raw)) return '';
    if (item.pkbj === '0' && !item.cd_id) return '';
    return raw;
  }

  function parsePeriodProfile(arr) {
    const map = new Map();
    if (!Array.isArray(arr)) return map;
    arr.forEach((it) => {
      const n = parseInt(String(it.xsdj || it.jcmc || '').replace(/\D/g, ''), 10);
      const st = padTime(it.qssj);
      const et = padTime(it.jssj);
      if (n >= 1 && n <= 40 && st && et && !map.has(n)) {
        map.set(n, { number: n, startTime: st, endTime: et });
      }
    });
    return map;
  }

  function samePeriod(a, b) {
    return !!a && !!b && a.startTime === b.startTime && a.endTime === b.endTime;
  }

  function toMinutes(t) {
    const p = String(t).split(':');
    return parseInt(p[0], 10) * 60 + parseInt(p[1], 10);
  }

  try {
    const opts = await readAcademicOptions();
    const choice = buildSemesterChoice(opts);
    let idx = choice.def;
    if (typeof BP.showSingleSelection === 'function') {
      const r = await BP.showSingleSelection('选择要导入的学期', JSON.stringify(choice.labels), choice.def);
      if (r === null || r === undefined || r === -1) {
        toast('用户取消了导入');
        return;
      }
      const n = Number(r);
      if (Number.isInteger(n) && n >= 0 && n < choice.labels.length) idx = n;
    }
    const sem = choice.values[idx] || choice.values[choice.def];

    toast('正在读取 ' + sem.xnmc + ' 学年课表…');
    let data = parseJson(await post(API_KB, {
      xnm: sem.xnm, xqm: sem.xqm, kzlx: 'ck', xsdm: '', kclbdm: '', kclxdm: ''
    }), '学期课表接口');

    const xsxx = (data && data.xsxx) || {};
    if (Array.isArray(data.kbList) && !data.kbList.length && xsxx.XNM && xsxx.XQM &&
        (String(xsxx.XNM) !== sem.xnm || String(xsxx.XQM) !== sem.xqm)) {
      sem.xnm = String(xsxx.XNM);
      sem.xqm = String(xsxx.XQM);
      data = parseJson(await post(API_KB, {
        xnm: sem.xnm, xqm: sem.xqm, kzlx: 'ck', xsdm: '', kclbdm: '', kclxdm: ''
      }), '学期课表接口');
    }

    const kbList = Array.isArray(data.kbList) ? data.kbList : [];
    if (!kbList.length) throw new Error('该学期接口未返回排课记录，请确认学期是否已排课或登录是否有效');

    const candidates = [];
    kbList.forEach((it) => {
      const name = String(it.kcmc || '').trim();
      const day = parseInt(it.xqj, 10);
      const sec = parseSections(it);
      const weeks = parseWeeks(it.zcd);
      if (!name || !(day >= 1 && day <= 7) || !sec || sec.startSection < 1 || sec.endSection < sec.startSection || !weeks.length) return;
      candidates.push({
        name,
        teacher: String(it.xm || '').trim(),
        position: cleanPlace(it),
        day,
        startSection: sec.startSection,
        endSection: sec.endSection,
        weeks,
        campus: String(it.xqh_id || '').trim()
      });
    });
    if (!candidates.length) throw new Error('解析后没有有效课程（原始 ' + kbList.length + ' 条）');

    const campusCounts = new Map();
    candidates.forEach((c) => {
      if (c.campus) campusCounts.set(c.campus, (campusCounts.get(c.campus) || 0) + 1);
    });
    const campuses = Array.from(campusCounts.keys()).sort((a, b) => campusCounts.get(b) - campusCounts.get(a));
    if (!campuses.length) campuses.push('1');

    const profiles = new Map();
    for (const campus of campuses) {
      try {
        const arr = parseJson(await post(API_JC, { xnm: sem.xnm, xqm: sem.xqm, xqh_id: campus }), '节次作息接口');
        const profile = parsePeriodProfile(arr);
        if (profile.size) profiles.set(campus, profile);
      } catch (_) {}
    }

    const baseCampus = campuses.find((c) => profiles.has(c)) || campuses[0];
    const baseProfile = profiles.get(baseCampus);
    const timeSlots = baseProfile ? Array.from(baseProfile.values()).sort((a, b) => a.number - b.number) : [];

    // 同课名/教师/教室/星期：连续节次且周次一致合并为大节，再对同一时段合并周次
    const byKey = new Map();
    candidates.forEach((item) => {
      const profile = profiles.get(item.campus) || baseProfile;
      const first = profile && profile.get(item.startSection);
      const last = profile && profile.get(item.endSection);
      const baseFirst = baseProfile && baseProfile.get(item.startSection);
      const baseLast = baseProfile && baseProfile.get(item.endSection);
      const custom = !!(first && last && baseFirst && baseLast && (!samePeriod(first, baseFirst) || !samePeriod(last, baseLast)));
      const course = {
        name: item.name,
        teacher: item.teacher,
        position: item.position,
        day: item.day,
        startSection: item.startSection,
        endSection: item.endSection,
        weeks: item.weeks
      };
      if (custom) {
        course.isCustomTime = true;
        course.customStartTime = first.startTime;
        course.customEndTime = last.endTime;
      }
      const key = [course.name, course.teacher, course.position, course.day, course.customStartTime || '', course.customEndTime || ''].join('|');
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(course);
    });

    const stage1 = [];
    byKey.forEach((arr) => {
      arr.sort((a, b) => a.startSection - b.startSection || a.endSection - b.endSection);
      const kept = [];
      arr.forEach((c) => {
        const wk = c.weeks.join(',');
        const hit = !c.isCustomTime ? kept.find((k) =>
          !k.isCustomTime && k.weeks.join(',') === wk &&
          c.startSection >= k.startSection && c.startSection <= k.endSection + 1 &&
          c.endSection >= k.startSection
        ) : null;
        if (hit) {
          hit.startSection = Math.min(hit.startSection, c.startSection);
          hit.endSection = Math.max(hit.endSection, c.endSection);
        } else {
          kept.push({ ...c, weeks: c.weeks.slice() });
        }
      });
      kept.forEach((k) => stage1.push(k));
    });

    const finalMap = new Map();
    stage1.forEach((c) => {
      const key = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection, c.customStartTime || '', c.customEndTime || ''].join('|');
      if (!finalMap.has(key)) {
        finalMap.set(key, c);
      } else {
        const t = finalMap.get(key);
        t.weeks = Array.from(new Set(t.weeks.concat(c.weeks))).sort((a, b) => a - b);
      }
    });
    const courses = Array.from(finalMap.values()).sort((a, b) =>
      a.day - b.day || a.startSection - b.startSection || a.name.localeCompare(b.name)
    );

    const saved = await BP.saveImportedCourses(JSON.stringify(courses));
    if (saved === false || saved === null) throw new Error('课程保存失败');

    let maxWeek = 0;
    courses.forEach((c) => c.weeks.forEach((w) => { if (w > maxWeek) maxWeek = w; }));
    const config = { firstDayOfWeek: 1 };
    if (maxWeek > 0) config.semesterTotalWeeks = Math.min(60, maxWeek);
    if (timeSlots.length) {
      const durs = timeSlots.map((t) => toMinutes(t.endTime) - toMinutes(t.startTime)).filter((d) => d > 0);
      if (durs.length) {
        const cnt = {};
        durs.forEach((d) => { cnt[d] = (cnt[d] || 0) + 1; });
        config.defaultClassDuration = parseInt(Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0], 10);
      }
      const gaps = [];
      for (let i = 1; i < timeSlots.length; i++) {
        const g = toMinutes(timeSlots[i].startTime) - toMinutes(timeSlots[i - 1].endTime);
        if (g >= 0 && g <= 30) gaps.push(g);
      }
      if (gaps.length) {
        const cnt = {};
        gaps.forEach((d) => { cnt[d] = (cnt[d] || 0) + 1; });
        config.defaultBreakDuration = parseInt(Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0], 10);
      }
    }
    if (typeof BP.saveCourseConfig === 'function') {
      try { await BP.saveCourseConfig(JSON.stringify(config)); } catch (_) {}
    }

    if (timeSlots.length && typeof BP.savePresetTimeSlots === 'function') {
      try { await BP.savePresetTimeSlots(JSON.stringify(timeSlots)); } catch (_) {}
    }

    toast('已导入 ' + courses.length + ' 条课程');
    if (BD && typeof BD.notifyTaskCompletion === 'function') BD.notifyTaskCompletion();
  } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    if (typeof BP.showAlert === 'function') {
      try { await BP.showAlert('课表导入失败', msg, '知道了'); } catch (_) {}
    }
    toast('导入失败：' + msg);
  }
})();
