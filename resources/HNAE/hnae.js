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

  const DAY_MAP = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7 };

  // 课表列表为 GBK 编码
  function decodeGbk(buf) {
    try { return new TextDecoder('gbk').decode(buf); }
    catch (e) { return new TextDecoder('gb18030').decode(buf); }
  }

  function cleanCode(t) {
    return String(t || '').replace(/\s+/g, ' ').trim().replace(/^\[[^\]]*\]\s*/, '').trim();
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

  function sameWeeks(a, b) {
    return a.length === b.length && a.every(function (v, i) { return v === b[i]; });
  }

  // 解析个人课表列表：课程名/教师固定列，第 11 列为上课时间与地点
  function parseListHtml(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const raw = [];
    Array.from(doc.querySelectorAll('table tbody tr')).forEach(function (tr) {
      const tds = tr.querySelectorAll('td');
      if (tds.length < 11) return;
      const name = cleanCode(tds[2].textContent);
      const teacher = cleanCode(tds[6].textContent);
      const schedule = String(tds[10].textContent || '').replace(/\u00a0/g, ' ');
      if (!name || !schedule.trim()) return;
      schedule.split(/[；;\n]+/).forEach(function (seg) {
        seg = seg.trim();
        if (!seg) return;
        const weeks = parseWeeks(seg);
        if (!weeks.length) return;
        const dayRe = /([一二三四五六日天])\s*\[\s*(\d+)\s*(?:[-~至]\s*(\d+))?\s*\]/g;
        let m;
        while ((m = dayRe.exec(seg)) !== null) {
          let position = seg.slice(m.index + m[0].length).trim().replace(/\s+/g, ' ');
          position = position.replace(/[（(]\s*\d+\s*[)）]\s*$/, '').trim();
          raw.push({
            name: name, teacher: teacher, position: position,
            day: DAY_MAP[m[1]], startSection: parseInt(m[2], 10),
            endSection: m[3] ? parseInt(m[3], 10) : parseInt(m[2], 10), weeks: weeks
          });
        }
      });
    });
    return raw;
  }

  function normalizeCourses(raw) {
    const valid = [];
    let skipped = 0;
    raw.forEach(function (c) {
      if (!c.name || !(c.day >= 1 && c.day <= 7) ||
          !(c.startSection >= 1 && c.startSection <= 20) ||
          !(c.endSection >= c.startSection && c.endSection <= 20) ||
          !Array.isArray(c.weeks) || !c.weeks.length) { skipped++; return; }
      const weeks = Array.from(new Set(c.weeks.map(Number).filter(function (n) {
        return Number.isInteger(n) && n >= 1 && n <= 30;
      }))).sort(function (a, b) { return a - b; });
      if (!weeks.length) { skipped++; return; }
      valid.push({
        name: c.name, teacher: c.teacher || '', position: c.position || '',
        day: c.day, startSection: c.startSection, endSection: c.endSection, weeks: weeks
      });
    });
    // 阶段一：同课同周次且节次连续，合并节次
    const phase1 = [];
    valid.forEach(function (c) {
      const hit = phase1.find(function (x) {
        return x.name === c.name && x.teacher === c.teacher && x.position === c.position && x.day === c.day &&
          sameWeeks(x.weeks, c.weeks) &&
          (x.endSection + 1 === c.startSection || c.endSection + 1 === x.startSection);
      });
      if (hit) {
        hit.startSection = Math.min(hit.startSection, c.startSection);
        hit.endSection = Math.max(hit.endSection, c.endSection);
      } else phase1.push({
        name: c.name, teacher: c.teacher, position: c.position, day: c.day,
        startSection: c.startSection, endSection: c.endSection, weeks: c.weeks.slice()
      });
    });
    // 阶段二：同课同节次，周次取并集
    const phase2 = [];
    phase1.forEach(function (c) {
      const hit = phase2.find(function (x) {
        return x.name === c.name && x.teacher === c.teacher && x.position === c.position && x.day === c.day &&
          x.startSection === c.startSection && x.endSection === c.endSection;
      });
      if (hit) hit.weeks = Array.from(new Set(hit.weeks.concat(c.weeks))).sort(function (a, b) { return a - b; });
      else phase2.push(c);
    });
    return { courses: phase2, skipped: skipped };
  }

  async function fetchAcademicOptions() {
    const origin = location.origin;
    const [queryRes, termRes, dropRes] = await Promise.all([
      fetch(origin + '/student/xkjg.wdkb.jsp?menucode=S20301', { credentials: 'same-origin' }),
      fetch(origin + '/jw/common/showYearTerm.action', { method: 'POST', credentials: 'same-origin' }),
      fetch(origin + '/frame/droplist/getDropLists.action', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'comboBoxName=StMsXnxqDxDesc&paramValue=&isYXB=0&isCDDW=0&isXQ=0&isDJKSLB=0&isZY=0'
      })
    ]);
    if (!queryRes.ok || !termRes.ok || !dropRes.ok) {
      throw new Error('课表查询页或学期选项请求失败，请重新登录教务系统');
    }
    const queryHtml = await queryRes.text();
    let term, list;
    try {
      term = await termRes.json();
      list = await dropRes.json();
    } catch (e) {
      throw new Error('学期信息读取失败，请重新登录教务系统');
    }
    if (!Array.isArray(list) || !list.length) throw new Error('没有取到学期选项');
    const codes = list.map(function (i) { return String(i.code || ''); });
    const labels = list.map(function (i) { return String(i.name || '').trim(); });
    const currentCode = String(term.xn || '') + '-' + String(term.xqM || '0');
    let defaultIndex = codes.indexOf(currentCode);
    if (defaultIndex < 0) defaultIndex = 0;
    let xh = '';
    const xhMatch = queryHtml.match(/id=["']xh["'][^>]*value=["']([^"']+)["']/i);
    if (xhMatch) xh = xhMatch[1];
    if (!xh && term.userCode) xh = term.userCode;
    if (!xh) throw new Error('没有取到学号');
    return { labels: labels, codes: codes, defaultIndex: defaultIndex, xh: xh };
  }

  async function chooseSemester(meta) {
    const idx = await select('选择学期', meta.labels, meta.defaultIndex);
    if (idx === null) return null;
    const code = meta.codes[idx];
    if (!code) throw new Error('学年学期选择无效');
    const parts = code.split('-');
    if (!parts[0] || !parts[1]) throw new Error('学年学期编码异常：' + code);
    return { xn: parts[0], xq: parts[1], xh: meta.xh, label: meta.labels[idx] };
  }

  async function fetchSemesterCourses(sem) {
    const encoded = btoa('xn=' + sem.xn + '&xq=' + sem.xq + '&xh=' + sem.xh);
    const url = location.origin + '/wsxk/xkjg.ckdgxsxdkchj_data10319.jsp?params=' + encodeURIComponent(encoded);
    const res = await fetch(url, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('课表列表请求失败（HTTP ' + res.status + '）');
    const html = decodeGbk(await res.arrayBuffer());
    if (!/课程|<table/i.test(html)) throw new Error('课表列表内容异常，请重新登录教务系统');
    return parseListHtml(html);
  }

  async function runImportFlow() {
    const meta = await fetchAcademicOptions();
    const sem = await chooseSemester(meta);
    if (!sem) { toast('已取消，未导入'); return; }

    toast('正在读取课表…');
    const raw = await fetchSemesterCourses(sem);
    const result = normalizeCourses(raw);
    if (!result.courses.length) {
      throw new Error('未解析到有效课程（原始 ' + raw.length + ' 条，异常 ' + result.skipped + ' 条）');
    }

    let tip = '学期：' + sem.label + '，课程 ' + result.courses.length + ' 条';
    if (result.skipped) tip += '，跳过 ' + result.skipped + ' 条';
    tip += '，作息未获取';
    const ok = await alert('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await save('saveImportedCourses', result.courses, '课程保存失败');

    toast('已导入 ' + result.courses.length + ' 门课程' +
      (result.skipped ? '，跳过 ' + result.skipped + ' 条无效记录' : ''));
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
