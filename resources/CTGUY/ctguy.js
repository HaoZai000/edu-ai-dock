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

  async function saveCourses(courses) {
    if (!BP || typeof BP.saveImportedCourses !== 'function') throw new Error('桥未就绪，请重试');
    const ok = await BP.saveImportedCourses(JSON.stringify(courses));
    if (ok === false || ok === 'false' || ok === null) throw new Error('课程保存失败');
  }

  function finish() {
    if (BD && typeof BD.notifyTaskCompletion === 'function') {
      try { BD.notifyTaskCompletion(); } catch (e) {}
    }
  }

  function makeAesKey() {
    const Crypto = window.CryptoJS;
    if (!Crypto) throw new Error('页面缺少 CryptoJS，无法解密教务接口');
    function dec(data, key) {
      return Crypto.enc.Utf8.stringify(Crypto.AES.decrypt(data, Crypto.enc.Utf8.parse(key), {
        mode: Crypto.mode.ECB, padding: Crypto.pad.Pkcs7
      })).toString();
    }
    const rev = function (s) { return s.split('').reverse().join(''); };
    const seed = rev('sopthsk!#032IJDS');
    return dec('ND7TLBY9Cx/SdS0R/7dqmg==', seed)
      + dec(rev('==AVRFTTkU6hlHQpo3Q+3FXZ'), seed)
      + dec('2dLxnqs81pKORjc2MlklrQ==', seed);
  }

  function decryptText(text, key) {
    const Crypto = window.CryptoJS;
    if (!Crypto) throw new Error('页面缺少 CryptoJS，无法解密教务接口');
    return Crypto.enc.Utf8.stringify(Crypto.AES.decrypt(String(text).trim(), Crypto.enc.Utf8.parse(key), {
      mode: Crypto.mode.ECB, padding: Crypto.pad.Pkcs7
    })).toString();
  }

  const sm = location.pathname.match(/(\/gmis5\/\(S\([^)]*\)\)\/student\/)/);
  const studentBase = sm ? sm[1] : '/gmis5/student/';
  const kbPageUrl = studentBase + 'pygl/xskbcx';
  const kbApiUrl = studentBase + 'pygl/py_kbcx_ew';
  const termApiUrl = studentBase + 'default/bindterm';

  // 优先读课表页下拉框，失败再用学期接口
  async function fetchAcademicOptions() {
    const options = [];
    try {
      const res = await fetch(kbPageUrl, { cache: 'no-store' });
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      ['#xnm', '#xqm', '#xnd', '#xqd', '#searchterm'].forEach(function (sel) {
        const el = doc.querySelector(sel);
        if (!el) return;
        Array.prototype.forEach.call(el.options || [], function (o) {
          if (o.value && o.value.trim()) options.push({ value: o.value.trim(), text: (o.text || o.value).trim() });
        });
      });
    } catch (e) {}
    if (options.length) return options;
    const res = await fetch(termApiUrl + '?_=' + Date.now(), { cache: 'no-store' });
    const arr = JSON.parse(decryptText(await res.text(), makeAesKey()));
    return arr.map(function (t) {
      return { value: String(t.termcode), text: String(t.termname), selected: !!t.selected };
    });
  }

  async function chooseSemester() {
    const options = await fetchAcademicOptions();
    if (!options.length) throw new Error('没有可用的学期，请重新登录');
    // 单学期直接使用，多学期让用户选择
    if (options.length === 1) return options[0];
    if (!BP || typeof BP.showSingleSelection !== 'function') throw new Error('桥未就绪，请重试');
    let def = 0;
    for (let i = 0; i < options.length; i++) { if (options[i].selected) { def = i; break; } }
    const picked = await BP.showSingleSelection(
      '选择学期',
      JSON.stringify(options.map(function (o) { return o.text; })),
      def
    );
    if (picked === null || picked === undefined) return null;
    const idx = Number(picked);
    if (!isFinite(idx) || idx < 0 || !options[idx]) return null;
    return options[idx];
  }

  function parseWeeks(desc) {
    let out = [], m;
    const re = /(\d+)\s*[-~—]\s*(\d+)/g;
    while ((m = re.exec(desc))) {
      const a = parseInt(m[1], 10), b = parseInt(m[2], 10);
      for (let i = a; i <= b; i++) out.push(i);
    }
    const rest = desc.replace(/(\d+)\s*[-~—]\s*(\d+)/g, ' ');
    const re2 = /(\d+)/g;
    while ((m = re2.exec(rest))) out.push(parseInt(m[1], 10));
    out = out.filter(function (w) { return w >= 1 && w <= 30; });
    out.sort(function (a, b) { return a - b; });
    return out.filter(function (w, i, arr) { return arr.indexOf(w) === i; });
  }

  function normalizeCourses(rows) {
    const list = [];
    let bad = 0;
    rows.forEach(function (row, rowIdx) {
      if (!/第\s*\d+\s*节/.test(row.mc || '')) return;
      const section = rowIdx + 1;
      for (let d = 1; d <= 7; d++) {
        const cell = row['z' + d];
        if (!cell) continue;
        String(cell).split(/<br\s*\/?>/i).forEach(function (seg) {
          seg = seg.replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
          if (!seg) return;
          const m = seg.match(/^(.+?)\[([^\]]*)\]\s*(.*?)\[([^\]]*)\]\s*$/);
          if (!m) { bad++; return; }
          const name = m[1].trim(), weeks = parseWeeks(m[2]), teacher = m[3].trim(), position = m[4].trim();
          if (!name || !weeks.length || section < 1 || section > 20 || d < 1 || d > 7) { bad++; return; }
          list.push({ name: name, position: position, teacher: teacher, day: d,
            startSection: section, endSection: section, weeks: weeks });
        });
      }
    });
    // 先合并连续节次，再合并同节次的周次
    const arr1 = [];
    list.forEach(function (c) {
      let merged = false;
      for (let i = 0; i < arr1.length; i++) {
        const a = arr1[i];
        if (a.name === c.name && a.teacher === c.teacher && a.position === c.position && a.day === c.day
          && a.weeks.join(',') === c.weeks.join(',')) {
          if (c.startSection === a.endSection + 1) { a.endSection = c.startSection; merged = true; break; }
          if (a.startSection === c.endSection + 1) { a.startSection = c.startSection; merged = true; break; }
          if (a.startSection === c.startSection && a.endSection === c.endSection) { merged = true; break; }
        }
      }
      if (!merged) arr1.push({ name: c.name, position: c.position, teacher: c.teacher, day: c.day,
        startSection: c.startSection, endSection: c.endSection, weeks: c.weeks.slice() });
    });
    const arr2 = [];
    arr1.forEach(function (c) {
      let merged = false;
      for (let i = 0; i < arr2.length; i++) {
        const a = arr2[i];
        if (a.name === c.name && a.teacher === c.teacher && a.position === c.position && a.day === c.day
          && a.startSection === c.startSection && a.endSection === c.endSection) {
          c.weeks.forEach(function (w) { if (a.weeks.indexOf(w) < 0) a.weeks.push(w); });
          a.weeks.sort(function (x, y) { return x - y; });
          merged = true; break;
        }
      }
      if (!merged) arr2.push({ name: c.name, position: c.position, teacher: c.teacher, day: c.day,
        startSection: c.startSection, endSection: c.endSection, weeks: c.weeks.slice() });
    });
    return { courses: arr2, bad: bad };
  }

  async function runImportFlow() {
    const term = await chooseSemester();
    if (!term) { toast('已取消，未导入'); return; }

    toast('正在读取课表…');
    const resp = await fetch(kbApiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
      body: 'kblx=xs&termcode=' + encodeURIComponent(term.value)
    });
    if (!resp.ok) throw new Error('课表接口请求失败（HTTP ' + resp.status + '）');
    const kb = JSON.parse(decryptText(await resp.text(), makeAesKey()));

    const result = normalizeCourses(kb.rows || []);
    if (!result.courses.length) throw new Error('没有解析出课程');

    let tip = '学期：' + term.text + '，课程 ' + result.courses.length + ' 条';
    if (result.bad) tip += '，跳过 ' + result.bad + ' 条无效记录';
    const ok = await alert('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await saveCourses(result.courses);
    toast('已导入 ' + result.courses.length + ' 门课（' + term.text + '）');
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
