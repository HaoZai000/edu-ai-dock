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

  // 从地址栏字符串中取菜单码与会话键
  const href = String(location.href);
  const gmMatch = href.match(/[?&]gnmkdm=([^&#]+)/);
  const suMatch = href.match(/[?&]su=([^&#]+)/);
  const G = gmMatch ? decodeURIComponent(gmMatch[1]) : 'N2151';
  const SU0 = suMatch ? decodeURIComponent(suMatch[1]) : '';

  const INDEX = '/jwglxt/kbcx/xskbcx_cxXskbcxIndex.html';
  const API = INDEX.replace('xskbcx_cxXskbcxIndex.html', '');

  function buildAc(years, terms, defY, defT, gnm, skey) {
    const opts = [], codes = [];
    years.forEach(function (y) { terms.forEach(function (t) {
      opts.push(y.t + ' 学年第 ' + t.t + ' 学期');
      codes.push({ xnm: y.v, xqm: t.v, label: y.t + ' 学年第 ' + t.t + ' 学期' });
    }); });
    let def = -1;
    for (let i = 0; i < codes.length; i++) {
      if (codes[i].xnm === defY && codes[i].xqm === defT) { def = i; break; }
    }
    if (def < 0) def = 0;
    return { opts: opts, codes: codes, def: def, qs: '?gnmkdm=' + encodeURIComponent(gnm) + '&su=' + encodeURIComponent(skey) };
  }

  function optionsFromHtml(html) {
    function one(id) {
      const m = html.match(new RegExp('<select[^>]*id=["\']' + id + '["\'][^>]*>([\\s\\S]*?)<\\/select>', 'i'));
      if (!m) return [];
      const out = [];
      const re = /<option\s+value=["']([^"']*)["']([^>]*)>([\s\S]*?)<\/option>/gi;
      let x;
      while ((x = re.exec(m[1])) !== null) {
        out.push({ v: x[1], t: String(x[3]).replace(/<[^>]*>/g, '').trim(), sel: /selected/i.test(x[2]) });
      }
      return out.filter(function (o) { return o.v; });
    }
    const ys = one('xnm'), ts = one('xqm');
    if (!ys.length || !ts.length) return null;
    const dy = ys.find(function (o) { return o.sel; }) || ys[0];
    const dt = ts.find(function (o) { return o.sel; }) || ts[0];
    const gm = html.match(/id=["']gnmkdmKey["']\s+value=["']([^"']*)["']/);
    const su = html.match(/id=["']sessionUserKey["']\s+value=["']([^"']*)["']/);
    return buildAc(ys, ts, dy.v, dt.v, gm ? gm[1] : G, su ? su[1] : SU0);
  }

  async function fetchAcademicOptions() {
    const d = typeof document !== 'undefined' ? document : null;
    let gnm = G, skey = SU0;
    if (d) {
      const g = d.querySelector('#gnmkdmKey'), s = d.querySelector('#sessionUserKey');
      if (g && g.value) gnm = g.value;
      if (s && s.value) skey = s.value;
      const yn = d.querySelector('#xnm'), xn = d.querySelector('#xqm');
      if (yn && xn) {
        const ys = Array.from(yn.options || []).filter(function (o) { return o.value; })
          .map(function (o) { return { v: o.value, t: (o.textContent || '').trim(), sel: o.selected }; });
        const ts = Array.from(xn.options || []).filter(function (o) { return o.value; })
          .map(function (o) { return { v: o.value, t: (o.textContent || '').trim(), sel: o.selected }; });
        if (ys.length && ts.length) return buildAc(ys, ts, yn.value, xn.value, gnm, skey);
      }
    }
    try {
      const r = await fetch(location.origin + INDEX + '?gnmkdm=' + encodeURIComponent(gnm) + '&layout=default&su=' + encodeURIComponent(skey), { credentials: 'same-origin' });
      if (r.ok) {
        const ac = optionsFromHtml(await r.text());
        if (ac) return ac;
      }
    } catch (e) {}
    throw new Error('未能读取学年学期选项，请重新登录');
  }

  async function chooseSemester(ac) {
    if (ac.opts.length === 1) return ac.codes[0];
    if (!BP || typeof BP.showSingleSelection !== 'function') throw new Error('桥未就绪，请重试');
    const raw = await BP.showSingleSelection('选择学年学期', JSON.stringify(ac.opts), ac.def);
    if (raw === null || raw === undefined) return null;
    const idx = Number(raw);
    if (!isFinite(idx) || idx < 0 || !ac.codes[idx]) return null;
    return ac.codes[idx];
  }

  async function post(path, params) {
    const res = await fetch(location.origin + path, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: new URLSearchParams(params).toString()
    });
    if (!res.ok) throw new Error('请求失败 ' + res.status + '：' + path);
    const txt = await res.text();
    try { return JSON.parse(txt); } catch (e) { throw new Error('接口返回非 JSON（前 60 字：' + txt.slice(0, 60) + '）'); }
  }

  function parseWeeks(zcd) {
    const set = new Set();
    String(zcd || '').split(/[,，;；]/).forEach(function (seg) {
      if (!seg) return;
      const odd = /单/.test(seg), even = /双/.test(seg);
      const m = seg.match(/(\d+)\s*[-~—－至]\s*(\d+)/);
      if (m) {
        let a = +m[1], b = +m[2]; if (a > b) { const t = a; a = b; b = t; }
        for (let w = Math.max(1, a); w <= b && w <= 30; w++) {
          if (odd && w % 2 === 0) continue;
          if (even && w % 2 === 1) continue;
          set.add(w);
        }
      } else {
        const m2 = seg.match(/(\d+)/);
        if (m2) { const w = +m2[1]; if (w >= 1 && w <= 30) set.add(w); }
      }
    });
    return Array.from(set).sort(function (a, b) { return a - b; });
  }

  function parseSection(jcs) {
    const s = String(jcs || '');
    const m = s.match(/(\d+)\s*[-~—至]\s*(\d+)/);
    if (m) {
      const a = +m[1], b = +m[2];
      return (a >= 1 && b >= a && b <= 20) ? [a, b] : null;
    }
    const m2 = s.match(/(\d+)/);
    if (m2) { const a = +m2[1]; return (a >= 1 && a <= 20) ? [a, a] : null; }
    return null;
  }

  function sameWeeks(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  function buildSlots(arr) {
    if (!Array.isArray(arr)) return [];
    return arr.map(function (x, i) {
      return { number: i + 1, startTime: String(x.qssj || '').slice(0, 5), endTime: String(x.jssj || '').slice(0, 5) };
    }).filter(function (s) { return /^\d\d:\d\d$/.test(s.startTime) && /^\d\d:\d\d$/.test(s.endTime); });
  }

  function sameSlots(a, b) {
    if (!a.length || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i].startTime !== b[i].startTime || a[i].endTime !== b[i].endTime) return false;
    return true;
  }

  function normalizeCourses(list) {
    const out = [];
    let bad = 0;
    (list || []).forEach(function (it) {
      const name = String(it.kcmc || '').trim();
      const day = parseInt(it.xqj, 10);
      const sec = parseSection(it.jcs || it.jcor);
      const weeks = parseWeeks(it.zcd);
      if (!name || !(day >= 1 && day <= 7) || !sec || !weeks.length) { bad++; return; }
      out.push({
        name: name, position: String(it.cdmc || '').trim(), teacher: String(it.xm || '').trim(),
        day: day, startSection: sec[0], endSection: sec[1], weeks: weeks,
        _campus: String(it.xqh_id || '')
      });
    });
    // 合并连续节次
    let changed = true;
    while (changed) {
      changed = false;
      outer:
      for (let i = 0; i < out.length; i++) {
        for (let j = i + 1; j < out.length; j++) {
          const a = out[i], b = out[j];
          if (a.name !== b.name || a.teacher !== b.teacher || a.position !== b.position ||
              a.day !== b.day || a._campus !== b._campus || !sameWeeks(a.weeks, b.weeks)) continue;
          if (a.endSection + 1 === b.startSection) { a.endSection = b.endSection; out.splice(j, 1); changed = true; break outer; }
          if (b.endSection + 1 === a.startSection) { b.endSection = a.endSection; out.splice(i, 1); changed = true; break outer; }
        }
      }
    }
    // 同节次课程取周次并集
    const merged = [];
    out.forEach(function (c) {
      const f = merged.find(function (x) {
        return x.name === c.name && x.teacher === c.teacher && x.position === c.position &&
               x.day === c.day && x._campus === c._campus &&
               x.startSection === c.startSection && x.endSection === c.endSection;
      });
      if (f) f.weeks = Array.from(new Set(f.weeks.concat(c.weeks))).sort(function (a, b) { return a - b; });
      else merged.push(c);
    });
    return { courses: merged, bad: bad };
  }

  async function runImportFlow() {
    const ac = await fetchAcademicOptions();
    const sem = await chooseSemester(ac);
    if (!sem) { toast('已取消，未导入'); return; }

    toast('正在读取课表…');
    const kb = await post(API + 'xskbcx_cxXsKb.html' + ac.qs, { xnm: sem.xnm, xqm: sem.xqm, kzlx: 'ck' });
    if (!kb || !kb.xsxx) throw new Error('该学期无课表或登录已失效');
    if (String(kb.xnxqsfkz) === 'true') throw new Error('该学期课表当前不允许查看');
    const list = kb.kbList || [];
    if (!list.length) throw new Error('该学期没有课程数据');

    // 多校区作息：逐校拉取，按课程数选出主校区，其余校区用自定义时间
    const campuses = Array.from(new Set(list.map(function (i) { return String(i.xqh_id || ''); }).filter(Boolean)));
    const slotResults = await Promise.all(campuses.map(function (cid) {
      return post(API + 'xskbcx_cxRjc.html' + ac.qs, { xnm: sem.xnm, xqm: sem.xqm, xqh_id: cid })
        .then(function (d) { return { campus: cid, slots: buildSlots(d) }; })
        .catch(function () { return { campus: cid, slots: [] }; });
    }));
    const byCampus = {};
    slotResults.forEach(function (r) { if (r.slots.length) byCampus[r.campus] = r.slots; });
    let best = '', bestCount = -1;
    Object.keys(byCampus).forEach(function (cid) {
      const n = list.filter(function (i) { return String(i.xqh_id || '') === cid; }).length;
      if (n > bestCount) { bestCount = n; best = cid; }
    });
    const stdSlots = best ? byCampus[best] : [];

    const norm = normalizeCourses(list);
    if (!norm.courses.length) throw new Error('课程字段校验后没有可用课程');
    norm.courses.forEach(function (c) {
      if (best && c._campus && c._campus !== best && byCampus[c._campus] && !sameSlots(byCampus[c._campus], stdSlots)) {
        const s = byCampus[c._campus];
        const a = s.find(function (x) { return x.number === c.startSection; });
        const b = s.find(function (x) { return x.number === c.endSection; });
        if (a && b) { c.isCustomTime = true; c.customStartTime = a.startTime; c.customEndTime = b.endTime; }
      }
      delete c._campus;
    });

    let tip = '学期：' + sem.label + '，课程 ' + norm.courses.length + ' 条';
    if (norm.bad) tip += '，跳过 ' + norm.bad + ' 条无效记录';
    if (stdSlots.length) tip += '，作息 ' + stdSlots.length + ' 节';
    const ok = await alert('确认导入', tip + '。是否继续？', '开始导入');
    if (!ok) { toast('已取消，未导入'); return; }

    await save('saveImportedCourses', norm.courses, '课程保存失败');
    if (stdSlots.length) await save('savePresetTimeSlots', stdSlots, '作息保存失败');

    toast('已导入 ' + norm.courses.length + ' 门课程' + (norm.bad ? '，跳过 ' + norm.bad + ' 条无效记录' : ''));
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
